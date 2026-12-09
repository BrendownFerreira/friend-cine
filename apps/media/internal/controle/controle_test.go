package controle

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/metricas"
)

const (
	tokenControle = "token-de-controle-0123456789-abcdefghij"
	segredoAtual  = "segredo-da-chave-um-0123456789abcdefghij"
	segredoNovo   = "segredo-da-chave-dois-0123456789abcdefg"
)

type ambiente struct {
	h    http.Handler
	conf *assinatura.Conferidor
	met  *metricas.Metricas
	log  *bufferSeguro
}

// bufferSeguro deixa o teste ler o log enquanto goroutines de segundo plano ainda escrevem.
type bufferSeguro struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *bufferSeguro) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *bufferSeguro) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// novo monta o handler com um conferidor real; mod ajusta as opções antes de montar.
func novo(t *testing.T, mod func(*Opcoes)) *ambiente {
	t.Helper()
	a := &ambiente{
		conf: assinatura.NovoConferidor(assinatura.Chave{ID: "1", Segredo: []byte(segredoAtual)}, nil, 16),
		met:  metricas.Nova(8),
		log:  &bufferSeguro{},
	}
	o := Opcoes{
		Token:      tokenControle,
		Versao:     "teste-1.2.3",
		Inicio:     time.Now().Add(-90 * time.Second),
		DirMidia:   t.TempDir(),
		Conferidor: a.conf,
		Metricas:   a.met,
		Log:        slog.New(slog.NewJSONHandler(a.log, &slog.HandlerOptions{Level: slog.LevelDebug})),
	}
	if mod != nil {
		mod(&o)
	}
	a.h = Novo(o)
	return a
}

func (a *ambiente) chamar(metodo, caminho, corpo, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(metodo, caminho, strings.NewReader(corpo))
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	a.h.ServeHTTP(w, r)
	return w
}

// ctl chama com o token certo.
func (a *ambiente) ctl(metodo, caminho, corpo string) *httptest.ResponseRecorder {
	return a.chamar(metodo, caminho, corpo, tokenControle)
}

func esperar(t *testing.T, w *httptest.ResponseRecorder, status int) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("status = %d, esperado %d; corpo %q", w.Code, status, w.Body.String())
	}
}

func TestSemToken401(t *testing.T) {
	a := novo(t, nil)
	for _, rota := range []string{"GET /controle/saude", "GET /controle/metricas", "PUT /controle/chaves",
		"POST /controle/revogar", "POST /controle/aquecer", "POST /controle/encerrar", "GET /controle/inexistente"} {
		m, p, _ := strings.Cut(rota, " ")
		w := a.chamar(m, p, "{}", "")
		esperar(t, w, http.StatusUnauthorized)
		if w.Body.String() != "não autorizado\n" {
			t.Errorf("%s: corpo = %q, esperado o fixo", rota, w.Body.String())
		}
	}
	// cabeçalho sem o esquema Bearer também não passa
	r := httptest.NewRequest("GET", "/controle/saude", nil)
	r.Header.Set("Authorization", tokenControle)
	w := httptest.NewRecorder()
	a.h.ServeHTTP(w, r)
	esperar(t, w, http.StatusUnauthorized)
}

func TestTokenErrado401(t *testing.T) {
	a := novo(t, nil)
	for _, tk := range []string{"errado", tokenControle + "x", tokenControle[:len(tokenControle)-1], strings.ToUpper(tokenControle)} {
		w := a.chamar("GET", "/controle/saude", "", tk)
		esperar(t, w, http.StatusUnauthorized)
		if w.Body.String() != "não autorizado\n" {
			t.Errorf("corpo = %q, esperado o fixo", w.Body.String())
		}
	}
}

func TestTokenVazioNaoAbre(t *testing.T) {
	a := novo(t, func(o *Opcoes) { o.Token = "" })
	r := httptest.NewRequest("GET", "/controle/saude", nil)
	r.Header.Set("Authorization", "Bearer ")
	w := httptest.NewRecorder()
	a.h.ServeHTTP(w, r)
	esperar(t, w, http.StatusUnauthorized)
}

func TestSaude(t *testing.T) {
	a := novo(t, nil)
	w := a.ctl("GET", "/controle/saude", "")
	esperar(t, w, http.StatusOK)
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q", ct)
	}
	var s struct {
		Versao         string   `json:"versao"`
		NoAr           int64    `json:"no_ar_segundos"`
		DiscoLivre     *uint64  `json:"disco_livre_bytes"`
		MidiaAcessivel bool     `json:"midia_acessivel"`
		Chaves         []string `json:"chaves"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &s); err != nil {
		t.Fatal(err)
	}
	if s.Versao != "teste-1.2.3" || s.NoAr < 90 || s.NoAr > 120 || !s.MidiaAcessivel ||
		len(s.Chaves) != 1 || s.Chaves[0] != "1" || s.DiscoLivre == nil || *s.DiscoLivre == 0 {
		t.Errorf("saúde inesperada: %+v (%s)", s, w.Body.String())
	}
}

func TestSaudeArranque(t *testing.T) {
	leia := func(a *ambiente) string {
		var s struct {
			Arranque string `json:"arranque"`
		}
		w := a.ctl("GET", "/controle/saude", "")
		if err := json.Unmarshal(w.Body.Bytes(), &s); err != nil {
			t.Fatal(err)
		}
		return s.Arranque
	}
	a, b := novo(t, nil), novo(t, nil)
	x := leia(a)
	if !regexp.MustCompile(`^[0-9a-f]{32}$`).MatchString(x) {
		t.Fatalf("arranque = %q, esperado 32 hex", x)
	}
	if leia(a) != x {
		t.Error("arranque mudou entre chamadas do mesmo processo")
	}
	if leia(b) == x {
		t.Error("duas instâncias com o mesmo arranque")
	}
}

func TestSaudeMidiaInacessivel(t *testing.T) {
	a := novo(t, func(o *Opcoes) { o.DirMidia = o.DirMidia + "/nao-existe" })
	w := a.ctl("GET", "/controle/saude", "")
	esperar(t, w, http.StatusOK)
	if !strings.Contains(w.Body.String(), `"midia_acessivel":false`) {
		t.Errorf("corpo = %s", w.Body.String())
	}
}

func TestEspacoLivre(t *testing.T) {
	n, err := EspacoLivre(t.TempDir())
	if err != nil || n == 0 {
		t.Fatalf("EspacoLivre = %d, %v", n, err)
	}
	if _, err := EspacoLivre(t.TempDir() + "/nao-existe"); err == nil {
		t.Error("pasta inexistente deveria dar erro")
	}
}

func TestMetricasJSONePrometheus(t *testing.T) {
	a := novo(t, nil)
	a.met.Pedido(200)
	a.met.Pedido(404)
	a.met.Bytes("sala-7", 1234)

	w := a.ctl("GET", "/controle/metricas", "")
	esperar(t, w, http.StatusOK)
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q", ct)
	}
	var r metricas.Retrato
	if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	if r.BytesTotal != 1234 || r.BytesPorSessao["sala-7"] != 1234 {
		t.Errorf("retrato = %+v", r)
	}

	w = a.ctl("GET", "/controle/metricas?formato=prometheus", "")
	esperar(t, w, http.StatusOK)
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain; version=0.0.4") {
		t.Errorf("Content-Type = %q", ct)
	}
	if !strings.Contains(w.Body.String(), "# TYPE friend_cine_media_") {
		t.Errorf("sem texto Prometheus: %q", w.Body.String())
	}

	esperar(t, a.ctl("GET", "/controle/metricas?formato=xml", ""), http.StatusBadRequest)
}

func tokenPara(t *testing.T, id, segredo string) string {
	t.Helper()
	tk, err := assinatura.Emitir(
		assinatura.Carga{V: 1, K: id, E: time.Now().Unix() + 3600, P: "12/", S: "sala-7", M: "r"},
		assinatura.Chave{ID: id, Segredo: []byte(segredo)})
	if err != nil {
		t.Fatal(err)
	}
	return tk
}

func (a *ambiente) confere(t *testing.T, tk string) assinatura.Motivo {
	t.Helper()
	_, m := a.conf.Conferir(tk, "12/a.m4s", time.Now().Unix())
	return m
}

func TestTrocarChaves(t *testing.T) {
	a := novo(t, nil)
	velho := tokenPara(t, "1", segredoAtual)
	novoTk := tokenPara(t, "2", segredoNovo)
	if a.confere(t, novoTk) == assinatura.MotivoOK {
		t.Fatal("token da chave nova não deveria passar antes da troca")
	}

	corpo := `{"atual":{"id":"2","segredo":"` + segredoNovo + `"},"anterior":{"id":"1","segredo":"` + segredoAtual + `"}}`
	esperar(t, a.ctl("PUT", "/controle/chaves", corpo), http.StatusNoContent)
	if m := a.confere(t, novoTk); m != assinatura.MotivoOK {
		t.Errorf("token da chave nova: %v", m)
	}
	if m := a.confere(t, velho); m != assinatura.MotivoOK {
		t.Errorf("token da chave anterior: %v", m)
	}
	if ids := a.conf.IDsChaves(); len(ids) != 2 || ids[0] != "2" || ids[1] != "1" {
		t.Errorf("ids = %v", ids)
	}

	esperar(t, a.ctl("PUT", "/controle/chaves", `{"atual":{"id":"2","segredo":"`+segredoNovo+`"},"anterior":null}`), http.StatusNoContent)
	if m := a.confere(t, velho); m == assinatura.MotivoOK {
		t.Error("token da chave retirada ainda passa")
	}
	if m := a.confere(t, novoTk); m != assinatura.MotivoOK {
		t.Errorf("token da chave nova após retirar a anterior: %v", m)
	}
}

func TestChaveCurta400(t *testing.T) {
	a := novo(t, nil)
	longo := segredoNovo
	casos := map[string]string{
		"segredo curto":            `{"atual":{"id":"2","segredo":"curto"},"anterior":null}`,
		"id inválido":              `{"atual":{"id":"a b","segredo":"` + longo + `"},"anterior":null}`,
		"id vazio":                 `{"atual":{"id":"","segredo":"` + longo + `"},"anterior":null}`,
		"id longo":                 `{"atual":{"id":"` + strings.Repeat("a", 33) + `","segredo":"` + longo + `"},"anterior":null}`,
		"sem atual":                `{"anterior":null}`,
		"anterior curta":           `{"atual":{"id":"2","segredo":"` + longo + `"},"anterior":{"id":"1","segredo":"curto"}}`,
		"anterior id inválido":     `{"atual":{"id":"2","segredo":"` + longo + `"},"anterior":{"id":"1/","segredo":"` + longo + `"}}`,
		"json quebrado":            `{"atual":`,
		"dois documentos":          `{"atual":{"id":"2","segredo":"` + longo + `"}} {}`,
		"segredo não é texto":      `{"atual":{"id":"2","segredo":12345},"anterior":null}`,
		"campo desconhecido fundo": `{"atual":{"id":"2","segredo":"` + longo + `","x":1},"anterior":null}`,
	}
	for nome, corpo := range casos {
		w := a.ctl("PUT", "/controle/chaves", corpo)
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d", nome, w.Code)
		}
	}
	if ids := a.conf.IDsChaves(); len(ids) != 1 || ids[0] != "1" {
		t.Errorf("chaves mudaram apesar dos 400: %v", ids)
	}
}

func TestCorpoGrande413(t *testing.T) {
	a := novo(t, nil)
	corpo := `{"atual":{"id":"2","segredo":"` + strings.Repeat("a", 70*1024) + `"},"anterior":null}`
	esperar(t, a.ctl("PUT", "/controle/chaves", corpo), http.StatusRequestEntityTooLarge)
}

func TestCampoDesconhecido400(t *testing.T) {
	a := novo(t, nil)
	esperar(t, a.ctl("POST", "/controle/revogar", `{"sessao":"s","ate":9999999999999,"extra":1}`), http.StatusBadRequest)
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/","extra":1}`), http.StatusBadRequest)
}

func TestRevogar(t *testing.T) {
	a := novo(t, nil)
	tk := tokenPara(t, "1", segredoAtual)
	if m := a.confere(t, tk); m != assinatura.MotivoOK {
		t.Fatalf("antes de revogar: %v", m)
	}
	ate := time.Now().Unix() + 600
	corpo := func(sessao string, ate int64) string {
		b, _ := json.Marshal(map[string]any{"sessao": sessao, "ate": ate})
		return string(b)
	}
	esperar(t, a.ctl("POST", "/controle/revogar", corpo("sala-7", ate)), http.StatusNoContent)
	if m := a.confere(t, tk); m != assinatura.MotivoRevogado {
		t.Errorf("depois de revogar: %v", m)
	}

	agora := time.Now().Unix()
	esperar(t, a.ctl("POST", "/controle/revogar", corpo("sala-8", agora-10)), http.StatusBadRequest)
	esperar(t, a.ctl("POST", "/controle/revogar", corpo("sala-8", agora+31*24*3600)), http.StatusBadRequest)
	esperar(t, a.ctl("POST", "/controle/revogar", corpo("", ate)), http.StatusBadRequest)
	esperar(t, a.ctl("POST", "/controle/revogar", corpo(strings.Repeat("s", 300), ate)), http.StatusBadRequest)
	esperar(t, a.ctl("POST", "/controle/revogar", corpo("sala-8", agora+29*24*3600)), http.StatusNoContent)
}

func TestAquecer202e409(t *testing.T) {
	soltar := make(chan struct{})
	iniciou := make(chan string, 4)
	var chamadas atomic.Int32
	a := novo(t, func(o *Opcoes) {
		o.Aquecer = func(ctx context.Context, prefixo string) (int, int64, error) {
			chamadas.Add(1)
			iniciou <- prefixo
			select {
			case <-soltar:
			case <-ctx.Done():
			}
			return 3, 300, nil
		}
	})

	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`), http.StatusAccepted)
	if p := <-iniciou; p != "12/" {
		t.Errorf("prefixo = %q", p)
	}
	// o handler já respondeu e o aquecimento segue rodando: o segundo pedido é recusado
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"13/"}`), http.StatusConflict)
	if n := chamadas.Load(); n != 1 {
		t.Errorf("chamadas = %d", n)
	}

	close(soltar)
	prazo := time.Now().Add(5 * time.Second)
	for {
		w := a.ctl("POST", "/controle/aquecer", `{"prefixo":"14/"}`)
		if w.Code == http.StatusAccepted {
			break
		}
		if w.Code != http.StatusConflict || time.Now().After(prazo) {
			t.Fatalf("depois de terminar: status %d", w.Code)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAquecerPrefixoInvalido(t *testing.T) {
	var chamadas atomic.Int32
	a := novo(t, func(o *Opcoes) {
		o.Aquecer = func(context.Context, string) (int, int64, error) { chamadas.Add(1); return 0, 0, nil }
	})
	for _, p := range []string{"", "/", "12", "12/..", "../", "12/../13/", "./", "12/./", "12//", "/12/", ".oculto/",
		"12/.x/", `12\a/`, "C:/", "a:b/", "a\u0000b/", "..", "12/a"} {
		b, _ := json.Marshal(map[string]string{"prefixo": p})
		if w := a.ctl("POST", "/controle/aquecer", string(b)); w.Code != http.StatusBadRequest {
			t.Errorf("prefixo %q: status = %d", p, w.Code)
		}
	}
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/720p/"}`), http.StatusAccepted)
	// o aquecimento válido acima pode estar rodando; só confere que nenhum inválido chegou à função
	time.Sleep(50 * time.Millisecond)
	if n := chamadas.Load(); n != 1 {
		t.Errorf("chamadas = %d, esperado 1 (só o prefixo válido)", n)
	}
}

func TestAquecerSemFuncao(t *testing.T) {
	a := novo(t, nil)
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`), http.StatusNotImplemented)
}

func TestEncerrarUmaVez(t *testing.T) {
	var n atomic.Int32
	chamou := make(chan struct{}, 8)
	a := novo(t, func(o *Opcoes) {
		o.Encerrar = func() { n.Add(1); chamou <- struct{}{} }
	})
	for range 3 {
		esperar(t, a.ctl("POST", "/controle/encerrar", ""), http.StatusAccepted)
	}
	select {
	case <-chamou:
	case <-time.After(5 * time.Second):
		t.Fatal("Encerrar não foi chamado")
	}
	time.Sleep(50 * time.Millisecond)
	if got := n.Load(); got != 1 {
		t.Errorf("Encerrar chamado %d vezes", got)
	}
}

func TestEncerrarCancelaAquecimento(t *testing.T) {
	cancelado := make(chan struct{})
	iniciou := make(chan struct{})
	a := novo(t, func(o *Opcoes) {
		o.Aquecer = func(ctx context.Context, _ string) (int, int64, error) {
			close(iniciou)
			<-ctx.Done()
			close(cancelado)
			return 0, 0, ctx.Err()
		}
	})
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`), http.StatusAccepted)
	<-iniciou
	esperar(t, a.ctl("POST", "/controle/encerrar", ""), http.StatusAccepted)
	select {
	case <-cancelado:
	case <-time.After(5 * time.Second):
		t.Fatal("o contexto do aquecimento não foi cancelado")
	}
}

func TestMetodoErrado405(t *testing.T) {
	a := novo(t, nil)
	esperar(t, a.ctl("POST", "/controle/saude", ""), http.StatusMethodNotAllowed)
	esperar(t, a.ctl("GET", "/controle/encerrar", ""), http.StatusMethodNotAllowed)
	esperar(t, a.ctl("GET", "/controle/inexistente", ""), http.StatusNotFound)
}

func TestLogSemSegredo(t *testing.T) {
	const intruso = "token-adivinhado-pelo-intruso-0123456789"
	const sentinela = "SENTINELA-no-corpo-recebido"
	a := novo(t, func(o *Opcoes) {
		o.Aquecer = func(context.Context, string) (int, int64, error) { return 1, 10, nil }
		o.Encerrar = func() {}
	})
	respostas := []*httptest.ResponseRecorder{
		a.chamar("GET", "/controle/saude", "", intruso),
		a.chamar("GET", "/controle/saude", "", ""),
		a.ctl("GET", "/controle/saude", ""),
		a.ctl("GET", "/controle/metricas", ""),
		a.ctl("PUT", "/controle/chaves", `{"atual":{"id":"2","segredo":"`+segredoNovo+`"},"anterior":{"id":"1","segredo":"`+segredoAtual+`"}}`),
		a.ctl("PUT", "/controle/chaves", `{"atual":{"id":"3","segredo":"`+sentinela+`"},"anterior":null}`),
		a.ctl("PUT", "/controle/chaves", `{"atual":{"id":"3","segredo":"`+sentinela+`"},"zzz":"`+sentinela+`"}`),
		a.ctl("POST", "/controle/revogar", `{"sessao":"sala-7","ate":`+itoa(time.Now().Unix()+600)+`}`),
		a.ctl("POST", "/controle/revogar", `{"sessao":"`+sentinela+`","ate":1}`),
		a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`),
		a.ctl("POST", "/controle/aquecer", `{"prefixo":"`+sentinela+`"}`),
		a.ctl("POST", "/controle/encerrar", ""),
	}
	time.Sleep(100 * time.Millisecond) // deixa o aquecimento e o encerramento em segundo plano logarem

	log := a.log.String()
	if log == "" {
		t.Fatal("nenhum log gerado")
	}
	for _, segredo := range []string{tokenControle, intruso, segredoAtual, segredoNovo, sentinela} {
		if strings.Contains(log, segredo) {
			t.Errorf("o log contém %q:\n%s", segredo, log)
		}
		for i, w := range respostas {
			if strings.Contains(w.Body.String(), segredo) {
				t.Errorf("a resposta %d contém %q: %s", i, segredo, w.Body.String())
			}
		}
	}
	if !strings.Contains(log, `"2"`) || !strings.Contains(log, "sala-7") {
		t.Errorf("o log deveria registrar os ids da troca de chave e a sessão revogada:\n%s", log)
	}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestDirMidiaEhPasta(t *testing.T) {
	// arquivo comum no lugar da pasta não conta como acessível
	f := t.TempDir() + "/arq"
	if err := os.WriteFile(f, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := novo(t, func(o *Opcoes) { o.DirMidia = f })
	w := a.ctl("GET", "/controle/saude", "")
	if !strings.Contains(w.Body.String(), `"midia_acessivel":false`) {
		t.Errorf("corpo = %s", w.Body.String())
	}
}

func TestContextoPaiCancelaAquecimentoEPara(t *testing.T) {
	pai, cancelarPai := context.WithCancel(context.Background())
	cancelado := make(chan struct{})
	iniciou := make(chan struct{})
	a := novo(t, func(o *Opcoes) {
		o.Contexto = pai
		o.Aquecer = func(ctx context.Context, _ string) (int, int64, error) {
			close(iniciou)
			<-ctx.Done()
			close(cancelado)
			return 0, 0, ctx.Err()
		}
	})
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`), http.StatusAccepted)
	<-iniciou
	cancelarPai()
	select {
	case <-cancelado:
	case <-time.After(5 * time.Second):
		t.Fatal("cancelar o contexto pai não parou o aquecimento")
	}
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"13/"}`), http.StatusServiceUnavailable)
}

func TestPanicoNoAquecimentoNaoDerruba(t *testing.T) {
	feito := make(chan struct{})
	a := novo(t, func(o *Opcoes) {
		o.Aquecer = func(context.Context, string) (int, int64, error) {
			defer close(feito)
			panic("falha de teste")
		}
	})
	esperar(t, a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`), http.StatusAccepted)
	<-feito
	// depois do pânico o próximo aquecimento volta a ser aceito
	for i := 0; ; i++ {
		r := a.ctl("POST", "/controle/aquecer", `{"prefixo":"12/"}`)
		if r.Code == http.StatusAccepted {
			break
		}
		if i > 100 {
			t.Fatalf("aquecimento travado depois do pânico: %d", r.Code)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
