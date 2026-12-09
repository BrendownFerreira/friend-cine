package carga

import (
	"context"
	"friend-cine/apps/media/internal/assinatura"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func servidorDeTeste(t *testing.T) (*httptest.Server, *Manifesto) {
	return servidorCom(t, nil)
}

// servidorCom põe um filtro na frente do servidor de referência; se ele responder, o pedido não segue.
func servidorCom(t *testing.T, filtro func(w http.ResponseWriter, r *http.Request) bool) (*httptest.Server, *Manifesto) {
	t.Helper()
	dir := t.TempDir()
	m, err := Gerar(OpcoesGerar{Pasta: dir, Semente: 1, Playables: 1, Pedacos: 6, TamanhoPedaco: 20000, DuracaoPedaco: 0.05})
	if err != nil {
		t.Fatal(err)
	}
	ref := Referencia(dir)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if filtro == nil || !filtro(w, r) {
			ref.ServeHTTP(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, m
}

func TestReferenciaAceitaPrefixoDeToken(t *testing.T) {
	srv, m := servidorDeTeste(t)
	ch := assinatura.Chave{ID: "a", Segredo: []byte("chave-de-teste-com-32-bytes-ou-mais!")}
	tok, err := assinatura.Emitir(assinatura.Carga{V: 1, K: "a", E: time.Now().Add(time.Hour).Unix(), P: "1/", M: "r"}, ch)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range []string{srv.URL + "/" + m.Itens[0].Playlist, srv.URL + "/s/" + tok + "/" + m.Itens[0].Playlist} {
		r, err := http.Get(u)
		if err != nil || r.StatusCode != 200 {
			t.Fatalf("%s: %v %v", u, r, err)
		}
		r.Body.Close()
	}
}

func TestRodarSalaCompleta(t *testing.T) {
	srv, m := servidorDeTeste(t)
	rel, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, Salas: 2, Pessoas: 3})
	if err != nil {
		t.Fatal(err)
	}
	// por pessoa: playlist + init + 6 pedaços
	if want := int64(2 * 3 * 8); rel.Pedidos != want || len(rel.Erros) != 0 {
		t.Fatalf("pedidos=%d erros=%v, esperado %d sem erros", rel.Pedidos, rel.Erros, want)
	}
	if rel.Bytes == 0 || rel.TTFB.Mediana <= 0 {
		t.Fatalf("relatório vazio: %+v", rel)
	}
}

func TestRodarSaltoUsaRange(t *testing.T) {
	var parciais atomic.Int64
	srv, m := servidorCom(t, func(w http.ResponseWriter, r *http.Request) bool {
		if r.Header.Get("Range") != "" {
			parciais.Add(1)
		}
		return false
	})
	rel, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, Pessoas: 2, SaltoPct: 100, Pedacos: 4, Semente: 3})
	if err != nil || len(rel.Erros) != 0 || parciais.Load() == 0 {
		t.Fatalf("err=%v rel=%+v parciais=%d", err, rel, parciais.Load())
	}
}

func TestRodarTempoRealRespeitaDuracao(t *testing.T) {
	srv, m := servidorDeTeste(t)
	ini := time.Now()
	if _, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, TempoReal: true}); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(ini); d < 250*time.Millisecond { // 6 pedaços × 50 ms
		t.Fatalf("terminou em %v, esperado ao menos ~300ms", d)
	}
}

func TestRodarEntradaEscalonada(t *testing.T) {
	srv, m := servidorDeTeste(t)
	ini := time.Now()
	if _, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, Pessoas: 4, EntradaPessoas: 400 * time.Millisecond}); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(ini); d < 290*time.Millisecond { // a última entra em 300 ms
		t.Fatalf("terminou em %v", d)
	}
}

func TestRodarLentoReduzVazao(t *testing.T) {
	srv, m := servidorDeTeste(t)
	rapido, _ := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, Pedacos: 3})
	lento, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist, Pedacos: 3, LentosPct: 100, LentoKBs: 64})
	if err != nil || lento.VazaoMBs >= rapido.VazaoMBs {
		t.Fatalf("lento=%v rápido=%v err=%v", lento.VazaoMBs, rapido.VazaoMBs, err)
	}
}

func TestRodarContaErros404(t *testing.T) {
	srv, m := servidorCom(t, func(w http.ResponseWriter, r *http.Request) bool {
		if strings.HasSuffix(r.URL.Path, ".m4s") {
			http.NotFound(w, r)
			return true
		}
		return false
	})
	rel, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: m.Itens[0].Playlist})
	if err != nil || rel.Erros["404"] != 6 {
		t.Fatalf("erros=%v err=%v", rel.Erros, err)
	}
}

func TestParsePlaylist(t *testing.T) {
	pl := parsePlaylist("#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:6.000,\nseg-00000.m4s\n#EXTINF:4.5,\nseg-00001.m4s\n#EXT-X-ENDLIST\n", "1/1/video")
	if pl.init != "1/1/video/init.mp4" || len(pl.pedacos) != 2 || pl.pedacos[1] != "1/1/video/seg-00001.m4s" || pl.durSeg[1] != 4.5 {
		t.Fatalf("%+v", pl)
	}
}

func TestSemToken(t *testing.T) {
	if got := semToken("http://127.0.0.1:1/s/abc.def"); got != "http://127.0.0.1:1/s/<oculto>" {
		t.Fatal(got)
	}
	if got := semToken("http://127.0.0.1:1"); got != "http://127.0.0.1:1" {
		t.Fatal(got)
	}
}

func TestRodarRecusaBaseForaDe127(t *testing.T) {
	for _, b := range []string{"http://127.0.0.1:4100@evil.com", "http://evil.com:80", "127.0.0.1:4100", "https://127.0.0.1:1", "http://user@127.0.0.1:1"} {
		if _, err := Rodar(context.Background(), Config{Base: b, Playlist: "x.m3u8"}); err == nil {
			t.Errorf("base %q aceita", b)
		}
	}
}

func TestRodarErroNaoMostraToken(t *testing.T) {
	_, err := Rodar(context.Background(), Config{Base: "http://127.0.0.1:1/s/SEGREDO.ASSINATURA", Playlist: "1/1/video/index.m3u8"})
	if err == nil || strings.Contains(err.Error(), "SEGREDO") {
		t.Fatalf("erro: %v", err)
	}
}

func TestRodarNaoSegueRedirecionamentoParaOutroHost(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://localhost:1/x", http.StatusFound)
	}))
	defer srv.Close()
	if _, err := Rodar(context.Background(), Config{Base: srv.URL, Playlist: "x.m3u8"}); err == nil {
		t.Fatal("seguiu o redirecionamento")
	}
}

func TestBasePessoaUmTokenPorPessoa(t *testing.T) {
	var mu sync.Mutex
	vistos := map[string]bool{}
	srv, m := servidorCom(t, func(w http.ResponseWriter, r *http.Request) bool {
		if partes := strings.SplitN(r.URL.Path, "/", 4); len(partes) == 4 && partes[1] == "s" {
			mu.Lock()
			vistos[partes[2]] = true
			mu.Unlock()
		}
		return false
	})
	cfg := Config{Base: srv.URL + "/s/comum", Playlist: m.Itens[0].Playlist, Salas: 2, Pessoas: 2, Pedacos: 1,
		BasePessoa: func(i int) string { return srv.URL + "/s/p" + strconv.Itoa(i) }}
	if _, err := Rodar(context.Background(), cfg); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	for _, k := range []string{"comum", "p0", "p1", "p2", "p3"} {
		if !vistos[k] {
			t.Errorf("token %q não foi usado; vistos: %v", k, vistos)
		}
	}
}
