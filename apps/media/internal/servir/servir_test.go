package servir

import (
	"bytes"
	"compress/gzip"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/metricas"
)

var chaveTeste = assinatura.Chave{ID: "1", Segredo: []byte("segredo-de-teste-com-mais-de-32-bytes")}

type ambiente struct {
	t     testing.TB
	dir   string
	s     *Servidor
	conf  *assinatura.Conferidor
	met   *metricas.Metricas
	agora time.Time
	log   *bytes.Buffer
}

// novoAmbiente cria MEDIA_DIR em t.TempDir() (dentro de uma pasta "fora", para os testes de fuga) e
// o servidor com o relógio do ambiente. mudar ajusta as opções antes de Novo.
func novoAmbiente(t testing.TB, mudar func(*Opcoes)) *ambiente {
	t.Helper()
	fora := t.TempDir()
	dir := filepath.Join(fora, "midia")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	raiz, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { raiz.Close() })
	a := &ambiente{t: t, dir: dir, agora: time.Now().Truncate(time.Second), log: &bytes.Buffer{}}
	a.conf = assinatura.NovoConferidor(chaveTeste, nil, 1024)
	a.met = metricas.Nova(16)
	o := Opcoes{
		Raiz: raiz, Conferidor: a.conf, Metricas: a.met,
		Log:        slog.New(slog.NewJSONHandler(a.log, &slog.HandlerOptions{Level: slog.LevelDebug})),
		CacheBytes: 64 << 20, Pequeno: PequenoPadrao, MetaTTL: 2 * time.Second,
		Agora: func() time.Time { return a.agora },
	}
	if mudar != nil {
		mudar(&o)
	}
	a.s = Novo(o)
	return a
}

func (a *ambiente) escrever(rel string, dados []byte) {
	a.t.Helper()
	p := filepath.Join(a.dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		a.t.Fatal(err)
	}
	if err := os.WriteFile(p, dados, 0o644); err != nil {
		a.t.Fatal(err)
	}
}

func (a *ambiente) emitir(p, sessao string, validade int64) string {
	a.t.Helper()
	tok, err := assinatura.Emitir(assinatura.Carga{V: 1, K: chaveTeste.ID, E: validade, P: p, S: sessao, M: "r"}, chaveTeste)
	if err != nil {
		a.t.Fatal(err)
	}
	return tok
}

func (a *ambiente) token(p string) string { return a.emitir(p, "sala-1", a.agora.Unix()+3600) }

func (a *ambiente) pedir(metodo, alvo string, cab map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(metodo, alvo, nil)
	for k, v := range cab {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	a.s.ServeHTTP(w, r)
	return w
}

// pedirCaminho entrega r.URL.Path já decodificado, como o servidor HTTP faria com %5C ou %3A.
func (a *ambiente) pedirCaminho(caminho string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "/", nil)
	r.URL.Path = caminho
	w := httptest.NewRecorder()
	a.s.ServeHTTP(w, r)
	return w
}

func playlist(n int) []byte {
	var b bytes.Buffer
	b.WriteString("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI=\"init.mp4\"\n")
	for i := 0; i < n; i++ {
		b.WriteString("#EXTINF:4.000000,\nseg-" + strconv.Itoa(10000 + i)[1:] + ".m4s\n")
	}
	b.WriteString("#EXT-X-ENDLIST\n")
	return b.Bytes()
}

func bytesSeq(n int) []byte {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte(i * 7)
	}
	return b
}

func TestPlaylistComLink(t *testing.T) {
	a := novoAmbiente(t, nil)
	pl := playlist(3)
	a.escrever("12/hls/index.m3u8", pl)
	w := a.pedir("GET", "/s/"+a.token("12/")+"/12/hls/index.m3u8", nil)
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), pl) {
		t.Fatalf("status %d, corpo %q", w.Code, w.Body.String())
	}
	h := w.Header()
	if h.Get("Content-Type") != "application/vnd.apple.mpegurl" || h.Get("Cache-Control") != "no-cache" {
		t.Fatalf("cabeçalhos %v", h)
	}
	if h.Get("Content-Length") != strconv.Itoa(len(pl)) || h.Get("Etag") == "" || h.Get("Last-Modified") == "" {
		t.Fatalf("cabeçalhos %v", h)
	}
	r := a.met.Retrato()
	if r.Pedidos["200"] != 1 || r.BytesPorSessao["sala-1"] != int64(len(pl)) {
		t.Fatalf("métricas %+v", r)
	}
}

func TestPedacoComRange(t *testing.T) {
	a := novoAmbiente(t, nil)
	grande := bytesSeq(1<<20 + 17)
	pequeno := bytesSeq(5000)
	a.escrever("12/hls/v0/seg-00001.m4s", grande)
	a.escrever("12/hls/v0/seg-00002.m4s", pequeno)
	tok := a.token("12/")
	for nome, dados := range map[string][]byte{"seg-00001.m4s": grande, "seg-00002.m4s": pequeno} {
		w := a.pedir("GET", "/s/"+tok+"/12/hls/v0/"+nome, map[string]string{"Range": "bytes=100-1123"})
		if w.Code != 206 {
			t.Fatalf("%s: status %d", nome, w.Code)
		}
		if cr := w.Header().Get("Content-Range"); cr != "bytes 100-1123/"+strconv.Itoa(len(dados)) {
			t.Fatalf("%s: Content-Range %q", nome, cr)
		}
		if !bytes.Equal(w.Body.Bytes(), dados[100:1124]) {
			t.Fatalf("%s: corpo errado (%d bytes)", nome, w.Body.Len())
		}
		if w.Header().Get("Content-Type") != "video/iso.segment" || w.Header().Get("Cache-Control") != "private, max-age=86400" {
			t.Fatalf("%s: cabeçalhos %v", nome, w.Header())
		}
	}
	if got := a.met.Retrato().Pedidos["206"]; got != 2 {
		t.Fatalf("206 contados: %d", got)
	}
}

func TestHEAD(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(1<<20))
	a.escrever("12/b.m4s", bytesSeq(300))
	tok := a.token("12/")
	for _, nome := range []string{"a.m4s", "b.m4s"} {
		w := a.pedir("HEAD", "/s/"+tok+"/12/"+nome, nil)
		quer := map[string]string{"a.m4s": strconv.Itoa(1 << 20), "b.m4s": "300"}[nome]
		if w.Code != 200 || w.Body.Len() != 0 || w.Header().Get("Content-Length") != quer {
			t.Fatalf("%s: status %d, corpo %d, Content-Length %q", nome, w.Code, w.Body.Len(), w.Header().Get("Content-Length"))
		}
	}
}

func TestIfNoneMatch(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(1<<20))
	a.escrever("12/b.m3u8", playlist(2))
	tok := a.token("12/")
	for _, nome := range []string{"a.m4s", "b.m3u8"} {
		alvo := "/s/" + tok + "/12/" + nome
		w := a.pedir("GET", alvo, nil)
		etag, lm := w.Header().Get("Etag"), w.Header().Get("Last-Modified")
		if !strings.HasPrefix(etag, `"`) || !strings.HasSuffix(etag, `"`) {
			t.Fatalf("%s: ETag %q", nome, etag)
		}
		w = a.pedir("GET", alvo, map[string]string{"If-None-Match": etag})
		if w.Code != 304 || w.Body.Len() != 0 || w.Header().Get("Etag") != etag {
			t.Fatalf("%s: If-None-Match deu %d (%d bytes)", nome, w.Code, w.Body.Len())
		}
		w = a.pedir("GET", alvo, map[string]string{"If-Modified-Since": lm})
		if w.Code != 304 {
			t.Fatalf("%s: If-Modified-Since deu %d", nome, w.Code)
		}
		w = a.pedir("GET", alvo, map[string]string{"If-None-Match": `"outro"`})
		if w.Code != 200 {
			t.Fatalf("%s: ETag diferente deu %d", nome, w.Code)
		}
	}
	if got := a.met.Retrato().Pedidos["304"]; got != 4 {
		t.Fatalf("304 contados: %d", got)
	}
}

func TestGzipPequeno(t *testing.T) {
	a := novoAmbiente(t, nil)
	pl := playlist(200)
	a.escrever("12/index.m3u8", pl)
	alvo := "/s/" + a.token("12/") + "/12/index.m3u8"

	w := a.pedir("GET", alvo, map[string]string{"Accept-Encoding": "gzip, deflate, br"})
	if w.Header().Get("Content-Encoding") != "gzip" || !strings.HasSuffix(w.Header().Get("Etag"), `-gz"`) {
		t.Fatalf("sem gzip: %v", w.Header())
	}
	if w.Header().Get("Vary") != "Accept-Encoding" || w.Header().Get("Content-Length") != strconv.Itoa(w.Body.Len()) {
		t.Fatalf("cabeçalhos %v", w.Header())
	}
	zr, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := io.ReadAll(zr); !bytes.Equal(got, pl) {
		t.Fatal("gzip não devolve a playlist")
	}

	w = a.pedir("GET", alvo, nil)
	if w.Header().Get("Content-Encoding") != "" || !bytes.Equal(w.Body.Bytes(), pl) || w.Header().Get("Vary") != "Accept-Encoding" {
		t.Fatalf("sem Accept-Encoding: %v", w.Header())
	}

	a.escrever("12/a.m4s", bytesSeq(4000))
	w = a.pedir("GET", "/s/"+a.token("12/")+"/12/a.m4s", map[string]string{"Accept-Encoding": "gzip"})
	if w.Header().Get("Content-Encoding") != "" {
		t.Fatal("pedaço não leva gzip")
	}
}

func TestRecusasMesmoCorpo(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(100))
	ok := a.token("12/")
	adulterado := []byte(ok)
	adulterado[3] ^= 1
	a.conf.Revogar("sala-revogada", a.agora.Unix()+3600)
	casos := map[string]string{
		"vencido":    a.emitir("12/", "sala-1", a.agora.Unix()-1),
		"prefixo":    a.token("13/"),
		"adulterado": string(adulterado),
		"revogado":   a.emitir("12/", "sala-revogada", a.agora.Unix()+3600),
	}
	for motivo, tok := range casos {
		w := a.pedir("GET", "/s/"+tok+"/12/a.m4s", nil)
		if w.Code != 403 || w.Body.String() != "proibido\n" {
			t.Fatalf("%s: status %d, corpo %q", motivo, w.Code, w.Body.String())
		}
		if w.Header().Get("Access-Control-Allow-Origin") != "*" {
			t.Fatalf("%s: 403 sem CORS", motivo)
		}
	}
	r := a.met.Retrato()
	for _, m := range []string{"vencido", "prefixo", "revogado"} {
		if r.Recusas[m] != 1 {
			t.Fatalf("recusa %s: %d", m, r.Recusas[m])
		}
	}
	if r.Recusas["assinatura"]+r.Recusas["formato"] != 1 || r.Pedidos["403"] != 4 {
		t.Fatalf("métricas %+v", r)
	}
	if w := a.pedir("GET", "/s/"+ok+"/12/a.m4s", nil); w.Code != 200 {
		t.Fatalf("token bom deu %d", w.Code)
	}
}

func TestFugaDaPasta(t *testing.T) {
	a := novoAmbiente(t, nil)
	segredo := []byte("conteudo-de-fora-da-pasta")
	fora := filepath.Dir(a.dir)
	if err := os.WriteFile(filepath.Join(fora, "fora.m4s"), segredo, 0o644); err != nil {
		t.Fatal(err)
	}
	a.escrever("12/a.m4s", bytesSeq(10))
	tok := a.token("12/")
	brutos := []string{
		"/s/" + tok + "/12/../fora.m4s",
		"/s/" + tok + "/12/%2e%2e/%2e%2e/fora.m4s",
		"/s/" + tok + "/12/%2F../fora.m4s",
		"/s/" + tok + "/12/.%2e/fora.m4s",
		"/s/" + tok + "/12/./a.m4s",
		"/s/" + tok + "/12//a.m4s",
		"/s/" + tok + "/12/.oculto.m4s",
	}
	for _, alvo := range brutos {
		if w := a.pedir("GET", alvo, nil); w.Code != 404 || bytes.Contains(w.Body.Bytes(), segredo) {
			t.Fatalf("%s: status %d", alvo, w.Code)
		}
	}
	decodificados := []string{
		"/s/" + tok + `/12/..\..\fora.m4s`,
		"/s/" + tok + `/12\a.m4s`,
		"/s/" + tok + "/12/C:/fora.m4s",
		"/s/" + tok + "/12/a.m4s\x00",
		"/s/" + tok + "/12/../../fora.m4s",
	}
	for _, c := range decodificados {
		if w := a.pedirCaminho(c); w.Code != 404 || bytes.Contains(w.Body.Bytes(), segredo) {
			t.Fatalf("%q: status %d", c, w.Code)
		}
	}

	t.Run("link simbólico", func(t *testing.T) {
		if err := os.Symlink(filepath.Join(fora, "fora.m4s"), filepath.Join(a.dir, "12", "link.m4s")); err != nil {
			t.Skipf("sem permissão para criar link: %v", err)
		}
		if w := a.pedir("GET", "/s/"+tok+"/12/link.m4s", nil); w.Code != 404 || bytes.Contains(w.Body.Bytes(), segredo) {
			t.Fatalf("link para fora: status %d", w.Code)
		}
	})
}

func TestPrefixoNaoSeContornaComPontos(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(10))
	a.escrever("13/a.m4s", bytesSeq(10))
	tok := a.token("12/")
	for _, alvo := range []string{"/s/" + tok + "/12/../13/a.m4s", "/s/" + tok + "/12/%2e%2e/13/a.m4s"} {
		if w := a.pedir("GET", alvo, nil); w.Code == 200 {
			t.Fatalf("%s passou", alvo)
		}
	}
	if w := a.pedirCaminho("/s/" + tok + "/12/../13/a.m4s"); w.Code == 200 {
		t.Fatal("caminho decodificado passou")
	}
	if w := a.pedir("GET", "/s/"+tok+"/12/a.m4s", nil); w.Code != 200 {
		t.Fatalf("par positivo deu %d", w.Code)
	}
}

func TestExtensaoDesconhecida(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.txt", []byte("x"))
	a.escrever("12/a.M4S", []byte("x"))
	tok := a.token("12/")
	for _, nome := range []string{"a.txt", "a.M4S", "semext"} {
		if w := a.pedir("GET", "/s/"+tok+"/12/"+nome, nil); w.Code != 404 {
			t.Fatalf("%s: status %d", nome, w.Code)
		}
	}
	// a assinatura vem antes da extensão: sem token válido é 403, não 404
	if w := a.pedir("GET", "/s/"+a.token("13/")+"/12/a.txt", nil); w.Code != 403 {
		t.Fatalf("ordem da conferência: %d", w.Code)
	}
}

func TestSemListagem(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/hls/a.m4s", bytesSeq(10))
	a.escrever("12/pasta.m4s/b.m4s", bytesSeq(10))
	tok := a.token("12/")
	for _, rel := range []string{"12/hls", "12/hls/", "12/pasta.m4s", "12/nao-existe.m4s"} {
		if w := a.pedir("GET", "/s/"+tok+"/"+rel, nil); w.Code != 404 {
			t.Fatalf("%s: status %d", rel, w.Code)
		}
	}
	for _, alvo := range []string{"/", "/s/", "/s/" + tok, "/s/" + tok + "/", "/x/" + tok + "/12/hls/a.m4s"} {
		if w := a.pedir("GET", alvo, nil); w.Code != 404 {
			t.Fatalf("%s: status %d", alvo, w.Code)
		}
	}
}

func TestPlaylistReescrita(t *testing.T) {
	a := novoAmbiente(t, nil)
	velha, nova := playlist(2), playlist(3)
	a.escrever("12/index.m3u8", velha)
	alvo := "/s/" + a.token("12/") + "/12/index.m3u8"
	if w := a.pedir("GET", alvo, nil); !bytes.Equal(w.Body.Bytes(), velha) {
		t.Fatal("primeira leitura")
	}
	a.escrever("12/index.m3u8", nova)
	if w := a.pedir("GET", alvo, nil); !bytes.Equal(w.Body.Bytes(), velha) {
		t.Fatal("dentro do TTL devia vir do cache")
	}
	a.agora = a.agora.Add(2 * time.Second)
	if w := a.pedir("GET", alvo, nil); !bytes.Equal(w.Body.Bytes(), nova) {
		t.Fatalf("depois do TTL veio a velha: %q", w.Body.String())
	}
}

func TestLogSemToken(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(10))
	tok := a.token("12/")
	a.pedir("GET", "/s/"+tok+"/12/a.m4s", nil)
	a.pedir("GET", "/s/"+tok+"/12/b.m4s", nil)
	a.pedir("GET", "/s/"+tok+"/12/../a.m4s", nil)
	a.pedir("GET", "/s/"+a.token("13/")+"/12/a.m4s", nil)
	log := a.log.String()
	if !strings.Contains(log, `"caminho":"12/a.m4s"`) || !strings.Contains(log, `"sessao":"sala-1"`) {
		t.Fatalf("log sem os campos esperados: %s", log)
	}
	ponto := strings.IndexByte(tok, '.')
	for _, proibido := range []string{tok, tok[:ponto], tok[ponto+1:], "/s/"} {
		if strings.Contains(log, proibido) {
			t.Fatalf("log contém %q: %s", proibido, log)
		}
	}
}

func TestCORS(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(10))
	tok := a.token("12/")
	w := a.pedir("OPTIONS", "/s/"+tok+"/12/a.m4s", nil)
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Methods") != "GET, HEAD, OPTIONS" ||
		w.Header().Get("Access-Control-Allow-Headers") != "Range" || w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("OPTIONS: %d %v", w.Code, w.Header())
	}
	w = a.pedir("GET", "/s/"+tok+"/12/a.m4s", nil)
	if w.Header().Get("Access-Control-Allow-Origin") != "*" ||
		w.Header().Get("Access-Control-Expose-Headers") != "Content-Length, Content-Range, Accept-Ranges, ETag" {
		t.Fatalf("GET: %v", w.Header())
	}
	for _, m := range []string{"POST", "PUT", "DELETE"} {
		w = a.pedir(m, "/s/"+tok+"/12/a.m4s", nil)
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD, OPTIONS" || w.Header().Get("Access-Control-Allow-Origin") != "*" {
			t.Fatalf("%s: %d %v", m, w.Code, w.Header())
		}
	}
	if w = a.pedir("GET", "/s/x/12/nada.m4s", nil); w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("404 sem CORS")
	}
}

func TestPedidosSimultaneosCompartilhamLeitura(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/index.m3u8", playlist(5))
	alvo := "/s/" + a.token("12/") + "/12/index.m3u8"
	feito := make(chan int, 50)
	for i := 0; i < 50; i++ {
		go func() { feito <- a.pedir("GET", alvo, nil).Code }()
	}
	for i := 0; i < 50; i++ {
		if c := <-feito; c != 200 {
			t.Fatalf("status %d", c)
		}
	}
	c := a.met.Retrato().Caches["pequeno"]
	if c.Falhas != 1 || c.Acertos != 49 {
		t.Fatalf("leituras do disco: %+v (devia ser 1 falha e 49 acertos)", c)
	}
}

func TestProximoPedaco(t *testing.T) {
	casos := map[string]string{
		"12/hls/v0/seg-00012.m4s": "12/hls/v0/seg-00013.m4s",
		"seg-00099.m4s":           "seg-00100.m4s",
		"seg-99999.m4s":           "seg-100000.m4s",
		"seg-00001.ts":            "",
		"init.mp4":                "",
		"seg-.m4s":                "",
		"seg00001.m4s":            "",
	}
	for de, quer := range casos {
		got, ok := proximoPedaco(de)
		if ok != (quer != "") || got != quer {
			t.Fatalf("%s: %q %v, queria %q", de, got, ok, quer)
		}
	}
}

func TestTetoDoCache(t *testing.T) {
	pl := bytesSeq(4000) // custo de cada um: 4000 + gzip + 256, dois não cabem em 6000
	a := novoAmbiente(t, func(o *Opcoes) { o.CacheBytes = 6000 })
	a.escrever("12/a.vtt", pl)
	a.escrever("12/b.vtt", pl)
	tok := a.token("12/")
	for _, nome := range []string{"a.vtt", "a.vtt", "b.vtt", "a.vtt"} {
		if w := a.pedir("GET", "/s/"+tok+"/12/"+nome, nil); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), pl) {
			t.Fatalf("%s: status %d", nome, w.Code)
		}
	}
	// a, a (acerto), b (esvazia o cache e entra), a (foi esvaziado: volta ao disco)
	if c := a.met.Retrato().Caches["pequeno"]; c.Falhas != 3 || c.Acertos != 1 {
		t.Fatalf("cache com teto: %+v", c)
	}
	if m := a.s.cache.itens["12/a.vtt"]; len(a.s.cache.itens) != 1 || m == nil || a.s.cache.usados != m.custo() {
		t.Fatalf("contabilidade: usados %d, itens %d", a.s.cache.usados, len(a.s.cache.itens))
	}
}

// condicionais: um pedaço grande (caminho do ServeContent com o arquivo) e um pequeno (memória).
func (a *ambiente) condicionais() (alvos map[string]string, lastMod map[string]string) {
	a.t.Helper()
	a.escrever("12/a.m4s", bytesSeq(1<<20))
	a.escrever("12/b.m4s", bytesSeq(5000))
	tok := a.token("12/")
	alvos, lastMod = map[string]string{}, map[string]string{}
	for nome, rel := range map[string]string{"grande": "12/a.m4s", "pequeno": "12/b.m4s"} {
		fi, err := os.Stat(filepath.Join(a.dir, filepath.FromSlash(rel)))
		if err != nil {
			a.t.Fatal(err)
		}
		alvos[nome] = "/s/" + tok + "/" + rel
		lastMod[nome] = fi.ModTime().UTC().Format(http.TimeFormat)
	}
	return alvos, lastMod
}

func TestLastModifiedPresente(t *testing.T) {
	a := novoAmbiente(t, nil)
	alvos, lastMod := a.condicionais()
	for nome, alvo := range alvos {
		for _, cab := range []map[string]string{nil, {"Range": "bytes=0-9"}, {"If-Modified-Since": lastMod[nome]}} {
			w := a.pedir("GET", alvo, cab)
			if got := w.Header().Get("Last-Modified"); got != lastMod[nome] || len(w.Header()["Last-Modified"]) != 1 {
				t.Fatalf("%s %v: status %d, Last-Modified %q, quer %q", nome, cab, w.Code, got, lastMod[nome])
			}
		}
	}
}

func TestIfModifiedSince(t *testing.T) {
	a := novoAmbiente(t, nil)
	alvos, lastMod := a.condicionais()
	for nome, alvo := range alvos {
		t0, _ := http.ParseTime(lastMod[nome])
		antes := t0.Add(-time.Hour).Format(http.TimeFormat)
		depois := t0.Add(time.Hour).Format(http.TimeFormat)
		casos := []struct {
			cab    map[string]string
			status int
		}{
			{map[string]string{"If-Modified-Since": lastMod[nome]}, 304},
			{map[string]string{"If-Modified-Since": depois}, 304},
			{map[string]string{"If-Modified-Since": antes}, 200},
			{map[string]string{"If-Modified-Since": "data inválida"}, 200},
			// If-None-Match presente decide sozinho (RFC 9110): ETag diferente vence a data exata.
			{map[string]string{"If-None-Match": `"outro"`, "If-Modified-Since": lastMod[nome]}, 200},
		}
		for _, c := range casos {
			w := a.pedir("GET", alvo, c.cab)
			if w.Code != c.status {
				t.Fatalf("%s %v: status %d, quer %d", nome, c.cab, w.Code, c.status)
			}
			if c.status == 304 && w.Body.Len() != 0 {
				t.Fatalf("%s %v: 304 com corpo", nome, c.cab)
			}
		}
	}
}

// If-Range com data vale só se for exatamente o Last-Modified (RFC 9110, 13.1.5).
func TestIfRangePorData(t *testing.T) {
	a := novoAmbiente(t, nil)
	alvos, lastMod := a.condicionais()
	for nome, alvo := range alvos {
		t0, _ := http.ParseTime(lastMod[nome])
		w := a.pedir("GET", alvo, map[string]string{"Range": "bytes=10-19", "If-Range": lastMod[nome]})
		if w.Code != 206 || w.Body.Len() != 10 {
			t.Fatalf("%s: If-Range com a data exata deu %d (%d bytes)", nome, w.Code, w.Body.Len())
		}
		antes := t0.Add(-time.Hour).Format(http.TimeFormat)
		w = a.pedir("GET", alvo, map[string]string{"Range": "bytes=10-19", "If-Range": antes})
		if w.Code != 200 || w.Body.Len() <= 10 {
			t.Fatalf("%s: If-Range com data antiga deu %d (%d bytes)", nome, w.Code, w.Body.Len())
		}
		etag := a.pedir("GET", alvo, nil).Header().Get("Etag")
		w = a.pedir("GET", alvo, map[string]string{"Range": "bytes=10-19", "If-Range": etag})
		if w.Code != 206 {
			t.Fatalf("%s: If-Range com ETag deu %d", nome, w.Code)
		}
	}
}

// O 304 por If-Modified-Since sai sem alocar, no pequeno e no grande.
func TestIfModifiedSinceNaoAloca(t *testing.T) {
	a := novoAmbiente(t, func(o *Opcoes) { o.Log = nil })
	alvos, lastMod := a.condicionais()
	for nome, alvo := range alvos {
		r := httptest.NewRequest("GET", alvo, nil)
		r.Header.Set("If-Modified-Since", lastMod[nome])
		w := &descarte{h: http.Header{}}
		a.s.ServeHTTP(w, r) // aquece os caches
		n := testing.AllocsPerRun(200, func() {
			clear(w.h)
			w.status = 0
			a.s.ServeHTTP(w, r)
			if w.status != 304 {
				t.Fatalf("%s: status %d", nome, w.status)
			}
		})
		if n != 0 {
			t.Fatalf("%s: %v alocações no 304", nome, n)
		}
	}
}

func TestMetricaCacheToken(t *testing.T) {
	a := novoAmbiente(t, nil)
	a.escrever("12/a.m4s", bytesSeq(100))
	alvo := "/s/" + a.token("12/") + "/12/a.m4s"
	for i := 0; i < 2; i++ {
		if w := a.pedir("GET", alvo, nil); w.Code != 200 {
			t.Fatalf("status %d", w.Code)
		}
	}
	if got := a.met.Retrato().Caches["token"]; got.Acertos != 1 || got.Falhas != 1 {
		t.Fatalf("cache de token %+v, quer 1 acerto e 1 falha", got)
	}
}
