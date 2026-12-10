// Pacote controle é o canal que a API usa para orquestrar o servidor de mídia: saúde, métricas,
// troca de chaves, revogação, aquecimento e encerramento. Escuta numa porta própria, protegida por
// um token Bearer.
package controle

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/metricas"
)

const (
	tamanhoMaximoCorpo = 64 << 10
	minimoSegredo      = 32
	maximoSessao       = 256
	maximoRevogacao    = 30 * 24 * time.Hour
)

// A mesma regra do id da chave em config.
var reChaveID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

// Opcoes liga o canal ao resto do servidor.
type Opcoes struct {
	Token      string    // token Bearer exigido; vazio recusa tudo
	Versao     string    // versão gravada na compilação
	Inicio     time.Time // quando o processo subiu
	DirMidia   string
	Conferidor *assinatura.Conferidor
	Metricas   *metricas.Metricas
	Log        *slog.Logger // nil descarta
	// Aquecer carrega o prefixo no cache e devolve quantos arquivos e bytes carregou. Roda em segundo
	// plano, com um contexto que é cancelado no encerramento.
	Aquecer func(ctx context.Context, prefixo string) (int, int64, error)
	// Encerrar para o servidor; o canal o chama no máximo uma vez.
	Encerrar func()
	// Contexto pai dos aquecimentos: cancelá-lo (sinal, modo vigiado) para os que estiverem rodando.
	// nil vale context.Background().
	Contexto context.Context
}

type servidor struct {
	Opcoes
	hashToken [sha256.Size]byte
	arranque  string // 16 bytes aleatórios em hex, gerados na subida
	aquecendo atomic.Bool
	uma       sync.Once
	ctx       context.Context // pai dos aquecimentos; cancelado ao encerrar
	cancelar  context.CancelFunc
}

// Novo monta o handler do canal de controle.
func Novo(o Opcoes) http.Handler {
	if o.Log == nil {
		o.Log = slog.New(slog.DiscardHandler)
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		panic(err) // crypto/rand só falha com o sistema quebrado
	}
	s := &servidor{Opcoes: o, hashToken: sha256.Sum256([]byte(o.Token)), arranque: hex.EncodeToString(id[:])}
	pai := o.Contexto
	if pai == nil {
		pai = context.Background()
	}
	s.ctx, s.cancelar = context.WithCancel(pai)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /controle/saude", s.saude)
	mux.HandleFunc("GET /controle/metricas", s.metricas)
	mux.HandleFunc("PUT /controle/chaves", s.chaves)
	mux.HandleFunc("POST /controle/revogar", s.revogar)
	mux.HandleFunc("POST /controle/aquecer", s.aquecer)
	mux.HandleFunc("POST /controle/encerrar", s.encerrar)
	return s.autenticar(mux)
}

// autenticar vale para toda rota, inclusive as que não existem.
func (s *servidor) autenticar(prox http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.autorizado(r.Header.Get("Authorization")) {
			s.Log.Warn("controle: acesso negado", "origem", r.RemoteAddr)
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "não autorizado", http.StatusUnauthorized)
			return
		}
		prox.ServeHTTP(w, r)
	})
}

// autorizado compara os SHA-256 dos dois tokens: ConstantTimeCompare sai cedo quando os tamanhos
// diferem, e assim o tamanho do token certo não vaza.
func (s *servidor) autorizado(cabecalho string) bool {
	const esquema = "Bearer "
	if s.Token == "" || len(cabecalho) < len(esquema) || !strings.EqualFold(cabecalho[:len(esquema)], esquema) {
		return false
	}
	h := sha256.Sum256([]byte(cabecalho[len(esquema):]))
	return subtle.ConstantTimeCompare(h[:], s.hashToken[:]) == 1
}

// lerJSON decodifica o corpo em v: até 64 KiB, sem campo desconhecido, um documento só. Responde o
// erro (corpo fixo, nunca o texto do decodificador, que poderia citar o que chegou) e devolve false.
func lerJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, tamanhoMaximoCorpo))
	dec.DisallowUnknownFields()
	err := dec.Decode(v)
	if err == nil {
		if err = dec.Decode(&struct{}{}); err == io.EOF {
			return true
		}
		if err == nil {
			err = errors.New("dados depois do documento")
		}
	}
	var grande *http.MaxBytesError
	if errors.As(err, &grande) {
		http.Error(w, "corpo grande demais", http.StatusRequestEntityTooLarge)
	} else {
		http.Error(w, "corpo inválido", http.StatusBadRequest)
	}
	return false
}

func escreverJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func (s *servidor) metricas(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Query().Get("formato") {
	case "":
		escreverJSON(w, s.Metricas.Retrato())
	case "prometheus":
		var buf bytes.Buffer // monta antes: um erro no meio não deixa resposta pela metade com 200
		if err := s.Metricas.EscreverPrometheus(&buf); err != nil {
			s.Log.Error("controle: métricas em texto", "erro", err)
			http.Error(w, "erro interno", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		_, _ = w.Write(buf.Bytes())
	default:
		http.Error(w, "formato desconhecido", http.StatusBadRequest)
	}
}

type chaveJSON struct {
	ID      string `json:"id"`
	Segredo string `json:"segredo"`
}

func (c *chaveJSON) valida() bool {
	return reChaveID.MatchString(c.ID) && len(c.Segredo) >= minimoSegredo
}

func (c *chaveJSON) chave() assinatura.Chave {
	return assinatura.Chave{ID: c.ID, Segredo: []byte(c.Segredo)}
}

func (s *servidor) chaves(w http.ResponseWriter, r *http.Request) {
	var corpo struct {
		Atual    *chaveJSON `json:"atual"`
		Anterior *chaveJSON `json:"anterior"`
	}
	if !lerJSON(w, r, &corpo) {
		return
	}
	if corpo.Atual == nil || !corpo.Atual.valida() || (corpo.Anterior != nil && !corpo.Anterior.valida()) {
		http.Error(w, "chave inválida: id [A-Za-z0-9_-]{1,32} e segredo de pelo menos 32 bytes", http.StatusBadRequest)
		return
	}
	var anterior *assinatura.Chave
	if corpo.Anterior != nil {
		a := corpo.Anterior.chave()
		anterior = &a
	}
	s.Conferidor.TrocarChaves(corpo.Atual.chave(), anterior)
	s.Log.Info("controle: chaves trocadas", "chaves", s.Conferidor.IDsChaves())
	w.WriteHeader(http.StatusNoContent)
}

func (s *servidor) revogar(w http.ResponseWriter, r *http.Request) {
	var corpo struct {
		Sessao string `json:"sessao"`
		Ate    int64  `json:"ate"`
	}
	if !lerJSON(w, r, &corpo) {
		return
	}
	agora := time.Now()
	if corpo.Sessao == "" || len(corpo.Sessao) > maximoSessao ||
		corpo.Ate <= agora.Unix() || corpo.Ate > agora.Add(maximoRevogacao).Unix() {
		http.Error(w, "sessão ou prazo inválido: o prazo fica entre agora e 30 dias", http.StatusBadRequest)
		return
	}
	s.Conferidor.Revogar(corpo.Sessao, corpo.Ate)
	s.Log.Info("controle: sessão revogada", "sessao", corpo.Sessao, "ate", corpo.Ate)
	w.WriteHeader(http.StatusNoContent)
}

// prefixoValido: termina em "/" e cada segmento é um nome comum (sem vazio, ".", "..", início com
// ".", "\", ":" nem NUL), as mesmas regras do caminho de um pedido.
func prefixoValido(p string) bool {
	rest, ok := strings.CutSuffix(p, "/")
	if !ok || rest == "" {
		return false
	}
	for _, seg := range strings.Split(rest, "/") {
		if seg == "" || seg[0] == '.' || strings.ContainsAny(seg, "\\:\x00") {
			return false
		}
	}
	return true
}

func (s *servidor) aquecer(w http.ResponseWriter, r *http.Request) {
	var corpo struct {
		Prefixo string `json:"prefixo"`
	}
	if !lerJSON(w, r, &corpo) {
		return
	}
	if !prefixoValido(corpo.Prefixo) {
		http.Error(w, "prefixo inválido", http.StatusBadRequest)
		return
	}
	if s.Aquecer == nil {
		http.Error(w, "aquecimento indisponível", http.StatusNotImplemented)
		return
	}
	if s.ctx.Err() != nil {
		http.Error(w, "encerrando", http.StatusServiceUnavailable)
		return
	}
	if !s.aquecendo.CompareAndSwap(false, true) {
		http.Error(w, "já existe um aquecimento em andamento", http.StatusConflict)
		return
	}
	prefixo := corpo.Prefixo
	// Contexto próprio: o do pedido morre assim que a resposta sai.
	ctx, cancelar := context.WithCancel(s.ctx)
	go func() {
		defer s.aquecendo.Store(false)
		defer cancelar()
		// panic aqui mataria o processo inteiro (o net/http só recupera a goroutine do handler)
		defer func() {
			if v := recover(); v != nil {
				s.Log.Error("controle: aquecimento entrou em pânico", "prefixo", prefixo, "panico", fmt.Sprint(v))
			}
		}()
		inicio := time.Now()
		arquivos, bytes, err := s.Aquecer(ctx, prefixo)
		if err != nil {
			s.Log.Warn("controle: aquecimento falhou", "prefixo", prefixo, "erro", err)
			return
		}
		s.Log.Info("controle: aquecimento pronto", "prefixo", prefixo, "arquivos", arquivos, "bytes", bytes,
			"duracao_ms", time.Since(inicio).Milliseconds())
	}()
	w.WriteHeader(http.StatusAccepted)
}

func (s *servidor) encerrar(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusAccepted)
	s.uma.Do(func() {
		s.Log.Info("controle: encerramento pedido")
		s.cancelar()
		if s.Encerrar != nil {
			go s.Encerrar() // depois da resposta: o encerramento espera este pedido terminar
		}
	})
}

// midiaAcessivel diz se DirMidia é uma pasta que dá para abrir.
func midiaAcessivel(dir string) bool {
	fi, err := os.Stat(dir)
	return err == nil && fi.IsDir()
}
