// Pacote servir entrega os arquivos de MEDIA_DIR por link assinado (/s/<token>/<caminho>), confinado
// à raiz por os.Root, com cache de metadados e de arquivos pequenos.
package servir

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/metricas"
)

// PequenoPadrao é o tamanho até o qual um arquivo fica inteiro na memória.
const PequenoPadrao = 256 << 10

type Opcoes struct {
	Raiz       *os.Root
	Conferidor *assinatura.Conferidor
	Metricas   *metricas.Metricas
	Log        *slog.Logger  // nil descarta
	CacheBytes int64         // teto do cache (conteúdo dos pequenos mais um tanto fixo por arquivo); <= 0 desliga
	Pequeno    int64         // até quantos bytes o arquivo fica na memória; <= 0 desliga (use PequenoPadrao)
	MetaTTL    time.Duration // depois disso o próximo pedido revalida por stat
	Readahead  bool          // só tem efeito no Linux amd64/arm64
	Agora      func() time.Time
}

// Servidor é o http.Handler da porta pública. Seguro para uso concorrente.
type Servidor struct {
	raiz      *os.Root
	conf      *assinatura.Conferidor
	met       *metricas.Metricas
	log       *slog.Logger
	cache     *cache
	agora     func() time.Time
	readahead bool

	muPre     sync.Mutex
	preFeitos map[string]struct{}
}

func Novo(o Opcoes) *Servidor {
	s := &Servidor{
		raiz: o.Raiz, conf: o.Conferidor, met: o.Metricas, log: o.Log, agora: o.Agora,
		cache:     novoCache(o.Raiz, o.CacheBytes, o.Pequeno, o.MetaTTL),
		readahead: o.Readahead && temReadahead,
		preFeitos: map[string]struct{}{},
	}
	if s.log == nil {
		s.log = slog.New(slog.DiscardHandler)
	}
	if s.agora == nil {
		s.agora = time.Now
	}
	return s
}

// Cabeçalhos prontos: atribuídos direto ao mapa, sem alocar por pedido.
var (
	cabOrigem          = []string{"*"}
	cabExpor           = []string{"Content-Length, Content-Range, Accept-Ranges, ETag"}
	cabMetodos         = []string{"GET, HEAD, OPTIONS"}
	cabRange           = []string{"Range"}
	cabVary            = []string{"Accept-Encoding"}
	cabGzip            = []string{"gzip"}
	cabBytes           = []string{"bytes"}
	cabTexto           = []string{"text/plain; charset=utf-8"}
	corpoProibido      = []byte("proibido\n")
	corpoNaoEncontrado = []byte("não encontrado\n")
	corpoMetodo        = []byte("método não permitido\n")
)

var respostas = sync.Pool{New: func() any { return new(resposta) }}

func (s *Servidor) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rw := respostas.Get().(*resposta)
	*rw = resposta{ResponseWriter: w, met: s.met, inicio: time.Now()}
	rel, res := s.servir(rw, r)

	status := rw.status
	if status == 0 {
		status = http.StatusOK
	}
	s.met.Pedido(status)
	s.met.Bytes(res.Sessao, rw.n)
	if s.log.Enabled(r.Context(), slog.LevelDebug) {
		// Nunca r.URL.Path nem o token: só o caminho relativo já validado.
		s.log.LogAttrs(r.Context(), slog.LevelDebug, "pedido", slog.String("caminho", rel),
			slog.String("sessao", res.Sessao), slog.String("chave", res.ChaveID), slog.Int("status", status))
	}
	*rw = resposta{}
	respostas.Put(rw)
}

// servir atende o pedido e devolve o caminho relativo (vazio se inválido) e o resultado do token.
// Ordem: forma do caminho (404), token (403), extensão (404), abertura na raiz (404).
func (s *Servidor) servir(w *resposta, r *http.Request) (string, assinatura.Resultado) {
	h := w.Header()
	h["Access-Control-Allow-Origin"] = cabOrigem
	h["Access-Control-Expose-Headers"] = cabExpor
	switch r.Method {
	case http.MethodGet, http.MethodHead:
	case http.MethodOptions:
		h["Access-Control-Allow-Methods"] = cabMetodos
		h["Access-Control-Allow-Headers"] = cabRange
		w.WriteHeader(http.StatusNoContent)
		return "", assinatura.Resultado{}
	default:
		h["Allow"] = cabMetodos
		erro(w, http.StatusMethodNotAllowed, corpoMetodo)
		return "", assinatura.Resultado{}
	}

	tok, rel, ok := extrair(r.URL.Path)
	if !ok || !caminhoValido(rel) {
		erro(w, http.StatusNotFound, corpoNaoEncontrado)
		return "", assinatura.Resultado{}
	}
	agora := s.agora()
	res, motivo, acerto := s.conf.ConferirCache(tok, rel, agora.Unix())
	s.met.Cache(metricas.CacheToken, acerto)
	if motivo != assinatura.MotivoOK {
		s.met.Recusa(motivo.String())
		erro(w, http.StatusForbidden, corpoProibido)
		return rel, assinatura.Resultado{}
	}
	if tipoDe(rel) == nil {
		erro(w, http.StatusNotFound, corpoNaoEncontrado)
		return rel, res
	}
	m, disco, err := s.cache.obter(rel, agora.UnixNano())
	if err != nil {
		erro(w, http.StatusNotFound, corpoNaoEncontrado)
		return rel, res
	}
	h["Cache-Control"] = m.tipo.cacheControl
	h["Last-Modified"] = m.lastMod
	if m.pequeno {
		s.met.Cache(metricas.CachePequeno, !disco)
		servirPequeno(w, r, m)
	} else {
		s.met.Cache(metricas.CacheMeta, !disco)
		s.servirGrande(w, r, rel, m)
	}
	return rel, res
}

func erro(w http.ResponseWriter, status int, corpo []byte) {
	h := w.Header()
	h["Content-Type"] = cabTexto
	w.WriteHeader(status)
	w.Write(corpo)
}

// servirPequeno entrega da memória. Sem Range a resposta sai direto; com Range, http.ServeContent
// cuida de Content-Range e If-Range (o gzip só vale sem Range; a data vem de dataIfRange).
func servirPequeno(w *resposta, r *http.Request, m *meta) {
	h := w.Header()
	dados, etag, tamanho := m.dados, m.etag, m.tamanhoStr
	temRange := r.Header.Get("Range") != ""
	if m.tipo.gzip {
		h["Vary"] = cabVary
		// shortcut: "gzip" em qualquer lugar do Accept-Encoding conta, inclusive "gzip;q=0"; nenhum
		// navegador manda isso.
		if m.gz != nil && !temRange && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			dados, etag, tamanho = m.gz, m.etagGz, m.tamanhoGz
			h["Content-Encoding"] = cabGzip
		}
	}
	h["Etag"] = etag
	if naoModificado(r, etag[0], m.segundo) {
		delete(h, "Content-Encoding")
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h["Content-Type"] = m.tipo.contentType
	if temRange {
		http.ServeContent(w, r, "", dataIfRange(r, m), bytes.NewReader(dados))
		return
	}
	h["Accept-Ranges"] = cabBytes
	h["Content-Length"] = tamanho
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		w.Write(dados)
	}
}

// servirGrande abre o arquivo por pedido e entrega por http.ServeContent com o *os.File: é o único
// caminho em que o Go usa o envio do kernel (sendfile). If-Modified-Since é tratado antes, em
// naoModificado; a data para o ServeContent vem de dataIfRange.
func (s *Servidor) servirGrande(w *resposta, r *http.Request, rel string, m *meta) {
	h := w.Header()
	h["Etag"] = m.etag
	if naoModificado(r, m.etag[0], m.segundo) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	f, err := s.raiz.Open(rel)
	if err != nil {
		delete(h, "Etag")
		delete(h, "Last-Modified")
		delete(h, "Cache-Control")
		erro(w, http.StatusNotFound, corpoNaoEncontrado)
		return
	}
	defer f.Close()
	if s.readahead {
		s.adiantar(rel)
	}
	h["Content-Type"] = m.tipo.contentType
	http.ServeContent(w, r, "", dataIfRange(r, m), f)
}

// dataIfRange dá ao ServeContent a data do arquivo só quando If-Range traz exatamente o Last-Modified
// pronto (a RFC 9110 pede igualdade exata); aí ele entrega o pedaço e formata Last-Modified de novo
// (2 alocações, só nesse caso). Nos demais pedidos vai zerada: sem alocar, e If-Range com outra data
// entrega o arquivo inteiro. If-Range com ETag não depende da data.
func dataIfRange(r *http.Request, m *meta) time.Time {
	if r.Header.Get("If-Range") == m.lastMod[0] {
		return m.mtime
	}
	return time.Time{}
}

// naoModificado: If-None-Match decide quando vem (comparação fraca, como manda a RFC 9110);
// senão, If-Modified-Since.
func naoModificado(r *http.Request, etag string, segundo int64) bool {
	if inm := r.Header.Get("If-None-Match"); inm != "" {
		return inm == "*" || strings.Contains(inm, etag)
	}
	if ims := r.Header.Get("If-Modified-Since"); ims != "" {
		t, err := http.ParseTime(ims)
		return err == nil && segundo <= t.Unix()
	}
	return false
}

// adiantar pede ao sistema que leia o pedaço seguinte, numa goroutine, uma vez por nome: a sala
// inteira pede o mesmo pedaço, e só o primeiro pedido dispara a leitura.
func (s *Servidor) adiantar(rel string) {
	prox, ok := proximoPedaco(rel)
	if !ok {
		return
	}
	s.muPre.Lock()
	if _, feito := s.preFeitos[prox]; feito {
		s.muPre.Unlock()
		return
	}
	if len(s.preFeitos) >= 4096 {
		clear(s.preFeitos) // pedaços não mudam; repetir uma leitura antecipada só custa uma chamada
	}
	s.preFeitos[prox] = struct{}{}
	s.muPre.Unlock()
	go func() {
		f, err := s.raiz.Open(prox)
		if err != nil {
			return
		}
		defer f.Close()
		if fi, err := f.Stat(); err == nil {
			preler(f, fi.Size())
		}
	}()
}

// resposta conta status, bytes e tempo até o primeiro byte. Repassa ReadFrom para o ResponseWriter
// do net/http: sem isso o envio do kernel se perderia.
type resposta struct {
	http.ResponseWriter
	met    *metricas.Metricas
	inicio time.Time
	status int
	n      int64
}

func (w *resposta) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
		w.met.PrimeiroByte(time.Since(w.inicio))
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *resposta) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	n, err := w.ResponseWriter.Write(b)
	w.n += int64(n)
	return n, err
}

func (w *resposta) ReadFrom(src io.Reader) (int64, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	var n int64
	var err error
	if rf, ok := w.ResponseWriter.(io.ReaderFrom); ok {
		n, err = rf.ReadFrom(src)
	} else {
		n, err = io.Copy(soEscrita{w.ResponseWriter}, src)
	}
	w.n += n
	return n, err
}

func (w *resposta) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// soEscrita esconde ReadFrom, para io.Copy não voltar a chamá-lo.
type soEscrita struct{ io.Writer }
