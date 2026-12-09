package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"friend-cine/apps/media/internal/assinatura"
)

const (
	segredoTeste = "segredo-de-teste-com-mais-de-32-bytes!!"
	tokenCtl     = "token-de-controle-com-mais-de-32-bytes"
)

// bufSeguro é um bytes.Buffer que o teste lê enquanto rodar ainda escreve.
type bufSeguro struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (b *bufSeguro) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.Write(p)
}

func (b *bufSeguro) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.String()
}

type instancia struct {
	publico, controle string
	saida             *bufSeguro
	fim               chan int
}

func ambiente(dir string) func(string) string {
	m := map[string]string{
		"MEDIA_DIR": dir, "MEDIA_LISTEN": "127.0.0.1:0", "MEDIA_CONTROL_LISTEN": "127.0.0.1:0",
		"MEDIA_SIGNING_KEY": segredoTeste, "MEDIA_CONTROL_TOKEN": tokenCtl, "MEDIA_SHUTDOWN_TIMEOUT": "5s",
	}
	return func(k string) string { return m[k] }
}

// subir roda `rodar` em segundo plano e espera o log de subida, de onde tira os endereços reais.
func subir(t *testing.T, args []string, stdin io.Reader, getenv func(string) string) *instancia {
	t.Helper()
	ctx, cancela := context.WithCancel(t.Context())
	t.Cleanup(cancela)
	in := &instancia{saida: &bufSeguro{}, fim: make(chan int, 1)}
	go func() { in.fim <- rodar(ctx, args, getenv, stdin, in.saida, io.Discard) }()
	limite := time.Now().Add(5 * time.Second)
	for time.Now().Before(limite) {
		for _, linha := range strings.Split(in.saida.String(), "\n") {
			var l struct{ Msg, Publico, Controle string }
			if json.Unmarshal([]byte(linha), &l) == nil && l.Msg == "servidor no ar" {
				in.publico, in.controle = l.Publico, l.Controle
				return in
			}
		}
		select {
		case c := <-in.fim:
			t.Fatalf("rodar voltou com %d antes de subir: %s", c, in.saida.String())
		case <-time.After(10 * time.Millisecond):
		}
	}
	t.Fatalf("não subiu em 5s: %s", in.saida.String())
	return nil
}

func (in *instancia) esperarFim(t *testing.T) {
	t.Helper()
	select {
	case c := <-in.fim:
		if c != 0 {
			t.Fatalf("rodar voltou com %d, quer 0: %s", c, in.saida.String())
		}
	case <-time.After(5 * time.Second):
		t.Fatal("rodar não terminou em 5s")
	}
}

func pedir(t *testing.T, metodo, url string, cabecalhos map[string]string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(metodo, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range cabecalhos {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	corpo, _ := io.ReadAll(resp.Body)
	return resp, string(corpo)
}

func TestPontaAPonta(t *testing.T) {
	dir := t.TempDir()
	pedaco := make([]byte, 300<<10)
	for i := range pedaco {
		pedaco[i] = byte(i*7 + 3)
	}
	playlist := "#EXTM3U\n#EXT-X-VERSION:7\nseg-00000.m4s\nseg-00001.m4s\n"
	arq := map[string][]byte{
		"12/1/video/index.m3u8":    []byte(playlist),
		"12/1/video/seg-00000.m4s": pedaco,
		"12/1/video/seg-00001.m4s": pedaco,
		"13/1/video/seg-00000.m4s": pedaco,
	}
	for rel, b := range arq {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	in := subir(t, nil, strings.NewReader(""), ambiente(dir))
	chave := assinatura.Chave{ID: "1", Segredo: []byte(segredoTeste)}
	agora := time.Now().Unix()
	emitir := func(c assinatura.Carga) string {
		tok, err := assinatura.Emitir(c, chave)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	valida := assinatura.Carga{V: 1, K: "1", E: agora + 3600, P: "12/", S: "sessao-a", M: "r"}
	url := func(tok, rel string) string { return "http://" + in.publico + "/s/" + tok + "/" + rel }
	ctl := func(metodo, rota, corpo string) (*http.Response, string) {
		req, _ := http.NewRequest(metodo, "http://"+in.controle+rota, strings.NewReader(corpo))
		req.Header.Set("Authorization", "Bearer "+tokenCtl)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp, string(b)
	}

	// Playlist: 200, sem cache de navegador, aberta para outras origens.
	tok := emitir(valida)
	resp, corpo := pedir(t, "GET", url(tok, "12/1/video/index.m3u8"), nil)
	if resp.StatusCode != 200 || corpo != playlist {
		t.Fatalf("playlist: %d %q", resp.StatusCode, corpo)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-cache") {
		t.Errorf("Cache-Control da playlist = %q, quer no-cache", cc)
	}
	if o := resp.Header.Get("Access-Control-Allow-Origin"); o != "*" {
		t.Errorf("Access-Control-Allow-Origin = %q, quer *", o)
	}

	// Pedaço com Range: 206 e os bytes exatos.
	resp, corpo = pedir(t, "GET", url(tok, "12/1/video/seg-00000.m4s"), map[string]string{"Range": "bytes=100-199"})
	if resp.StatusCode != 206 || corpo != string(pedaco[100:200]) {
		t.Fatalf("range: %d, %d bytes (iguais=%v)", resp.StatusCode, len(corpo), corpo == string(pedaco[100:200]))
	}
	if cr := resp.Header.Get("Content-Range"); cr != "bytes 100-199/307200" {
		t.Errorf("Content-Range = %q", cr)
	}

	// Recusas: mesmo status e mesmo corpo, qualquer que seja o motivo.
	vencida := valida
	vencida.E = agora - 10
	outra := valida
	outra.P = "13/"
	adulterado := []byte(tok)
	adulterado[len(adulterado)-3] ^= 1 // troca um caractere da assinatura (continua base64url)
	revogada := valida
	revogada.S = "sessao-revogada"
	tokRev := emitir(revogada)
	if resp, _ = pedir(t, "GET", url(tokRev, "12/1/video/seg-00001.m4s"), nil); resp.StatusCode != 200 {
		t.Fatalf("sessão ainda não revogada: %d", resp.StatusCode) // põe o token no cache antes de revogar
	}
	if resp, _ = ctl("POST", "/controle/revogar", `{"sessao":"sessao-revogada","ate":`+itoa(agora+3600)+`}`); resp.StatusCode != 204 {
		t.Fatalf("revogar: %d", resp.StatusCode)
	}
	for nome, tk := range map[string]string{
		"vencido": emitir(vencida), "outro prefixo": emitir(outra), "adulterado": string(adulterado), "revogado": tokRev,
	} {
		resp, corpo := pedir(t, "GET", url(tk, "12/1/video/seg-00001.m4s"), nil)
		if resp.StatusCode != 403 || corpo != "proibido\n" {
			t.Errorf("%s: %d %q, quer 403 \"proibido\\n\"", nome, resp.StatusCode, corpo)
		}
	}

	// Controle: saúde e encerramento.
	resp, corpo = ctl("GET", "/controle/saude", "")
	var saude struct {
		Versao         string   `json:"versao"`
		MidiaAcessivel bool     `json:"midia_acessivel"`
		Chaves         []string `json:"chaves"`
	}
	if resp.StatusCode != 200 || json.Unmarshal([]byte(corpo), &saude) != nil || !saude.MidiaAcessivel || len(saude.Chaves) != 1 || saude.Chaves[0] != "1" {
		t.Fatalf("saúde: %d %s", resp.StatusCode, corpo)
	}
	if resp, _ = ctl("POST", "/controle/encerrar", ""); resp.StatusCode != 202 {
		t.Fatalf("encerrar: %d", resp.StatusCode)
	}
	in.esperarFim(t)

	log := in.saida.String()
	for _, segredo := range []string{segredoTeste, tokenCtl, tok} {
		if strings.Contains(log, segredo) {
			t.Errorf("o log contém um segredo ou token: %q", segredo)
		}
	}
	if !strings.Contains(log, `"msg":"encerrado"`) {
		t.Errorf("sem log de saída: %s", log)
	}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestVigiadoEncerraQuandoEntradaFecha(t *testing.T) {
	leitor, escritor := io.Pipe()
	in := subir(t, []string{"--vigiado"}, leitor, ambiente(t.TempDir()))
	select {
	case c := <-in.fim:
		t.Fatalf("encerrou antes de a entrada fechar: %d", c)
	case <-time.After(200 * time.Millisecond):
	}
	escritor.Close()
	in.esperarFim(t)
}

func TestConfiguracaoInvalida(t *testing.T) {
	var saida, erro bufSeguro
	env := map[string]string{"MEDIA_SIGNING_KEY": "curta-secreta"}
	cod := rodar(t.Context(), nil, func(k string) string { return env[k] }, strings.NewReader(""), &saida, &erro)
	if cod != 2 {
		t.Fatalf("código = %d, quer 2", cod)
	}
	msg := erro.String()
	for _, nome := range []string{"MEDIA_DIR", "MEDIA_SIGNING_KEY", "MEDIA_CONTROL_TOKEN"} {
		if !strings.Contains(msg, nome) {
			t.Errorf("stderr não cita %s: %s", nome, msg)
		}
	}
	if strings.Contains(msg, "curta-secreta") {
		t.Errorf("stderr vazou o valor do segredo: %s", msg)
	}
}

func TestEnvExplicitoInexistenteEhErro(t *testing.T) {
	var erro bufSeguro
	cod := rodar(t.Context(), []string{"--env", filepath.Join(t.TempDir(), "nao-existe.env")}, ambiente(t.TempDir()), strings.NewReader(""), io.Discard, &erro)
	if cod != 2 || erro.String() == "" {
		t.Fatalf("código = %d, stderr = %q; quer 2 e mensagem", cod, erro.String())
	}
}

func TestVersao(t *testing.T) {
	var saida bufSeguro
	if cod := rodar(t.Context(), []string{"--versao"}, func(string) string { return "" }, strings.NewReader(""), &saida, io.Discard); cod != 0 || !strings.Contains(saida.String(), versao) {
		t.Fatalf("código = %d, saída = %q", cod, saida.String())
	}
}
