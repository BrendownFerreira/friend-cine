// Package metricas guarda os contadores do servidor de mídia sem alocar no caminho quente.
package metricas

import (
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Cache identifica um dos caches medidos.
type Cache int

const (
	CacheToken Cache = iota
	CacheMeta
	CachePequeno
	numCaches
)

var nomesCache = [numCaches]string{"token", "meta", "pequeno"}

// Nomes de motivo de recusa conhecidos (os de assinatura.Motivo); o último é o balde de desconhecidos.
var motivos = [...]string{"formato", "versao", "chave", "assinatura", "vencido", "prefixo", "modo", "revogado", "outro"}

var codigosComuns = [...]int{200, 206, 304, 403, 404, 416}

// Limites dos baldes do histograma, em ms; o último balde é +Inf.
var limitesMs = [...]int64{1, 2, 5, 10, 25, 50, 100, 250, 500, 1000}

const outras = "_outras"

type Metricas struct {
	maxSessoes int

	codigos [len(codigosComuns)]atomic.Int64
	classes [6]atomic.Int64 // índice = status/100 (1xx..5xx); fora disso vai para 0
	bytes   atomic.Int64
	conex   atomic.Int64

	baldes [len(limitesMs) + 1]atomic.Int64 // não acumulados
	somaNs atomic.Int64
	contPB atomic.Int64

	caches  [numCaches][2]atomic.Int64 // [cache][0=acerto,1=falha]
	recusas [len(motivos)]atomic.Int64

	mu      sync.RWMutex
	sessoes map[string]*atomic.Int64
	resto   atomic.Int64
}

func Nova(maxSessoes int) *Metricas {
	return &Metricas{maxSessoes: maxSessoes, sessoes: make(map[string]*atomic.Int64)}
}

func (m *Metricas) Pedido(status int) {
	c := status / 100
	if c < 1 || c > 5 {
		c = 0
	}
	m.classes[c].Add(1)
	for i, cod := range codigosComuns {
		if cod == status {
			m.codigos[i].Add(1)
			return
		}
	}
}

// Bytes soma ao total e, se a sessão não for vazia, ao contador dela (até maxSessoes; o resto em "_outras").
func (m *Metricas) Bytes(sessao string, n int64) {
	m.bytes.Add(n)
	if sessao == "" {
		return
	}
	m.mu.RLock()
	c := m.sessoes[sessao]
	m.mu.RUnlock()
	if c == nil {
		m.mu.Lock()
		if c = m.sessoes[sessao]; c == nil {
			if len(m.sessoes) >= m.maxSessoes {
				m.mu.Unlock()
				m.resto.Add(n)
				return
			}
			c = new(atomic.Int64)
			m.sessoes[sessao] = c
		}
		m.mu.Unlock()
	}
	c.Add(n)
}

func (m *Metricas) Conexao(delta int64) { m.conex.Add(delta) }

func (m *Metricas) PrimeiroByte(d time.Duration) {
	ns := int64(d)
	i := 0
	for i < len(limitesMs) && ns > limitesMs[i]*int64(time.Millisecond) {
		i++
	}
	m.baldes[i].Add(1)
	m.somaNs.Add(ns)
	m.contPB.Add(1)
}

func (m *Metricas) Cache(nome Cache, acerto bool) {
	if nome < 0 || nome >= numCaches {
		return
	}
	i := 1
	if acerto {
		i = 0
	}
	m.caches[nome][i].Add(1)
}

// Recusa conta o motivo; nome desconhecido vai para "outro".
func (m *Metricas) Recusa(motivo string) {
	for i, n := range motivos[:len(motivos)-1] {
		if n == motivo {
			m.recusas[i].Add(1)
			return
		}
	}
	m.recusas[len(motivos)-1].Add(1)
}

type Balde struct {
	Le        string `json:"le"` // em ms, ou "+Inf"
	Acumulado int64  `json:"acumulado"`
}

type Histograma struct {
	Baldes   []Balde `json:"baldes"`
	SomaMs   float64 `json:"soma_ms"`
	Contagem int64   `json:"contagem"`
}

type CacheRetrato struct {
	Acertos int64 `json:"acertos"`
	Falhas  int64 `json:"falhas"`
}

type Retrato struct {
	Pedidos          map[string]int64        `json:"pedidos"`
	PedidosPorClasse map[string]int64        `json:"pedidos_por_classe"`
	BytesTotal       int64                   `json:"bytes_total"`
	BytesPorSessao   map[string]int64        `json:"bytes_por_sessao"`
	Conexoes         int64                   `json:"conexoes"`
	PrimeiroByte     Histograma              `json:"primeiro_byte"`
	Caches           map[string]CacheRetrato `json:"caches"`
	Recusas          map[string]int64        `json:"recusas"`
}

func (m *Metricas) Retrato() Retrato {
	r := Retrato{
		Pedidos:          map[string]int64{},
		PedidosPorClasse: map[string]int64{},
		BytesTotal:       m.bytes.Load(),
		BytesPorSessao:   map[string]int64{},
		Conexoes:         m.conex.Load(),
		Caches:           map[string]CacheRetrato{},
		Recusas:          map[string]int64{},
	}
	for i, cod := range codigosComuns {
		r.Pedidos[strconv.Itoa(cod)] = m.codigos[i].Load()
	}
	for c := 1; c <= 5; c++ {
		r.PedidosPorClasse[strconv.Itoa(c)+"xx"] = m.classes[c].Load()
	}
	if o := m.classes[0].Load(); o > 0 {
		r.PedidosPorClasse["outra"] = o
	}
	m.mu.RLock()
	for k, c := range m.sessoes {
		r.BytesPorSessao[k] = c.Load()
	}
	m.mu.RUnlock()
	if o := m.resto.Load(); o > 0 {
		r.BytesPorSessao[outras] = o
	}
	var acum int64
	for i := range m.baldes {
		acum += m.baldes[i].Load()
		le := "+Inf"
		if i < len(limitesMs) {
			le = strconv.FormatInt(limitesMs[i], 10)
		}
		r.PrimeiroByte.Baldes = append(r.PrimeiroByte.Baldes, Balde{Le: le, Acumulado: acum})
	}
	r.PrimeiroByte.Contagem = acum
	r.PrimeiroByte.SomaMs = float64(m.somaNs.Load()) / 1e6
	for i, n := range nomesCache {
		r.Caches[n] = CacheRetrato{m.caches[i][0].Load(), m.caches[i][1].Load()}
	}
	for i, n := range motivos {
		r.Recusas[n] = m.recusas[i].Load()
	}
	return r
}

// EscreverPrometheus escreve o formato de texto 0.0.4.
func (m *Metricas) EscreverPrometheus(w io.Writer) error {
	r := m.Retrato()
	var err error
	p := func(f string, a ...any) {
		if err == nil {
			_, err = fmt.Fprintf(w, f, a...)
		}
	}
	cab := func(nome, ajuda, tipo string) {
		p("# HELP friend_cine_media_%s %s\n# TYPE friend_cine_media_%s %s\n", nome, ajuda, nome, tipo)
	}
	chaves := func(mp map[string]int64) []string {
		ks := make([]string, 0, len(mp))
		for k := range mp {
			ks = append(ks, k)
		}
		sort.Strings(ks)
		return ks
	}

	cab("pedidos_total", "Pedidos atendidos por status.", "counter")
	for _, k := range chaves(r.Pedidos) {
		p("friend_cine_media_pedidos_total{status=%s} %d\n", rot(k), r.Pedidos[k])
	}
	cab("pedidos_classe_total", "Pedidos atendidos por classe de status.", "counter")
	for _, k := range chaves(r.PedidosPorClasse) {
		p("friend_cine_media_pedidos_classe_total{classe=%s} %d\n", rot(k), r.PedidosPorClasse[k])
	}
	cab("bytes_total", "Bytes enviados.", "counter")
	p("friend_cine_media_bytes_total %d\n", r.BytesTotal)
	cab("bytes_sessao_total", "Bytes enviados por sessão (limitado; o resto em _outras).", "counter")
	for _, k := range chaves(r.BytesPorSessao) {
		p("friend_cine_media_bytes_sessao_total{sessao=%s} %d\n", rot(k), r.BytesPorSessao[k])
	}
	cab("conexoes", "Conexões abertas.", "gauge")
	p("friend_cine_media_conexoes %d\n", r.Conexoes)

	cab("primeiro_byte_segundos", "Tempo até o primeiro byte.", "histogram")
	for i, b := range r.PrimeiroByte.Baldes {
		le := "+Inf"
		if i < len(limitesMs) {
			le = strconv.FormatFloat(float64(limitesMs[i])/1000, 'g', -1, 64)
		}
		p("friend_cine_media_primeiro_byte_segundos_bucket{le=%s} %d\n", rot(le), b.Acumulado)
	}
	p("friend_cine_media_primeiro_byte_segundos_sum %s\n", strconv.FormatFloat(float64(m.somaNs.Load())/1e9, 'g', -1, 64))
	p("friend_cine_media_primeiro_byte_segundos_count %d\n", r.PrimeiroByte.Contagem)

	cab("cache_total", "Acertos e falhas dos caches.", "counter")
	for _, n := range nomesCache {
		p("friend_cine_media_cache_total{cache=%s,resultado=\"acerto\"} %d\n", rot(n), r.Caches[n].Acertos)
		p("friend_cine_media_cache_total{cache=%s,resultado=\"falha\"} %d\n", rot(n), r.Caches[n].Falhas)
	}
	cab("recusas_total", "Recusas de assinatura por motivo.", "counter")
	for _, n := range motivos {
		p("friend_cine_media_recusas_total{motivo=%s} %d\n", rot(n), r.Recusas[n])
	}
	return err
}

// Prometheus só escapa \, " e quebra de linha nos valores de rótulo; %q escaparia também tab e Unicode.
var escRotulo = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)

func rot(s string) string { return `"` + escRotulo.Replace(s) + `"` }
