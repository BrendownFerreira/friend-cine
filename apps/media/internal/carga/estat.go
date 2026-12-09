package carga

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Histograma logarítmico: baldes de razão 1,02 cobrem 1 µs a 1 h com erro
// relativo de no máximo 1% (ponto médio do balde). Tamanho fixo.
const (
	razao   = 1.02
	nBaldes = 1114 // ceil(ln(3,6e9)/ln(1,02)) + folga; acima disso satura
	nStatus = 600
)

var lnRazao = math.Log(razao)

type histo struct {
	baldes [nBaldes]uint32
	n      uint64
	maxUs  float64
}

func (h *histo) add(d time.Duration) {
	us := float64(d) / float64(time.Microsecond)
	i := 0
	if us > 1 {
		i = int(math.Log(us) / lnRazao)
		if i >= nBaldes {
			i = nBaldes - 1
		}
	}
	h.baldes[i]++
	h.n++
	if us > h.maxUs {
		h.maxUs = us
	}
}

func (h *histo) juntar(o *histo) {
	for i, c := range o.baldes {
		h.baldes[i] += c
	}
	h.n += o.n
	h.maxUs = math.Max(h.maxUs, o.maxUs)
}

// percentil devolve o valor em ms do quantil q (0..1).
func (h *histo) percentil(q float64) float64 {
	if h.n == 0 {
		return 0
	}
	alvo := uint64(math.Ceil(q * float64(h.n)))
	if alvo < 1 {
		alvo = 1
	}
	var acum uint64
	for i, c := range h.baldes {
		acum += uint64(c)
		if acum >= alvo {
			v := math.Pow(razao, float64(i)+0.5) / 1000
			return math.Min(v, h.maxUs/1000)
		}
	}
	return h.maxUs / 1000
}

// Amostras acumula medições de um trabalhador; não tem trava, cada
// trabalhador usa a sua e depois elas são unidas com Juntar.
type Amostras struct {
	ttfb, total histo
	pedidos     int64
	bytes       int64
	porStatus   [nStatus]int64
	rede        int64
}

// Registrar anota um pedido. erro=true sem status de falha (0 ou 2xx com corpo cortado) conta como "rede" e não entra nas latências.
func (a *Amostras) Registrar(ttfb, total time.Duration, bytes int64, status int, erro bool) {
	a.pedidos++
	a.bytes += bytes
	if !erro && status < 400 { // falha rápida (403, 500, rede) não entra nas latências: puxaria a mediana para baixo
		a.ttfb.add(ttfb)
		a.total.add(total)
	}
	switch {
	case erro && status < 400: // sem status, ou corpo cortado depois de um 2xx
		a.rede++
	case status >= 400 && status < nStatus:
		a.porStatus[status]++
	case erro || status >= nStatus:
		a.porStatus[nStatus-1]++ // status fora da faixa
	}
}

// Juntar soma b em a. Equivale a ter registrado tudo em um só.
func (a *Amostras) Juntar(b *Amostras) {
	a.ttfb.juntar(&b.ttfb)
	a.total.juntar(&b.total)
	a.pedidos += b.pedidos
	a.bytes += b.bytes
	a.rede += b.rede
	for i, c := range b.porStatus {
		a.porStatus[i] += c
	}
}

// Latencias são percentis em milissegundos.
type Latencias struct {
	Mediana float64 `json:"mediana_ms"`
	P95     float64 `json:"p95_ms"`
	P99     float64 `json:"p99_ms"`
	Max     float64 `json:"max_ms"`
}

// Relatorio é o resultado final de uma rodada.
type Relatorio struct {
	Pedidos         int64          `json:"pedidos"`
	Bytes           int64          `json:"bytes"`
	DuracaoSeg      float64        `json:"duracao_seg"`
	VazaoMBs        float64        `json:"vazao_mb_s"`
	VazaoMbps       float64        `json:"vazao_mbps"`
	PedidosPorSeg   float64        `json:"pedidos_por_seg"`
	TTFB            Latencias      `json:"ttfb"`
	Total           Latencias      `json:"tempo_total"`
	Erros           map[string]int `json:"erros"`
	ClienteSaturado bool           `json:"cliente_saturado"`
	AvisoSaturacao  string         `json:"aviso_saturacao,omitempty"`
	Cenario         map[string]any `json:"cenario,omitempty"`
}

func (h *histo) latencias() Latencias {
	return Latencias{h.percentil(0.5), h.percentil(0.95), h.percentil(0.99), h.maxUs / 1000}
}

// Resumir fecha as amostras num relatório. ClienteSaturado, AvisoSaturacao e
// Cenario ficam para quem chama preencher.
func (a *Amostras) Resumir(duracao time.Duration) Relatorio {
	seg := duracao.Seconds()
	r := Relatorio{
		Pedidos: a.pedidos, Bytes: a.bytes, DuracaoSeg: seg,
		TTFB: a.ttfb.latencias(), Total: a.total.latencias(),
		Erros: map[string]int{},
	}
	if seg > 0 {
		r.VazaoMBs = float64(a.bytes) / 1e6 / seg
		r.VazaoMbps = float64(a.bytes) * 8 / 1e6 / seg
		r.PedidosPorSeg = float64(a.pedidos) / seg
	}
	for s, c := range a.porStatus {
		if c > 0 {
			r.Erros[strconv.Itoa(s)] = int(c)
		}
	}
	if a.rede > 0 {
		r.Erros["rede"] = int(a.rede)
	}
	return r
}

// Texto devolve o relatório legível em português.
func (r Relatorio) Texto() string {
	var b strings.Builder
	if r.ClienteSaturado {
		fmt.Fprintf(&b, "!!! AVISO: cliente de carga saturado, números não são confiáveis: %s\n\n", r.AvisoSaturacao)
	}
	if len(r.Cenario) > 0 {
		chaves := make([]string, 0, len(r.Cenario))
		for k := range r.Cenario {
			chaves = append(chaves, k)
		}
		sort.Strings(chaves)
		b.WriteString("Cenário:\n")
		for _, k := range chaves {
			fmt.Fprintf(&b, "  %s: %v\n", k, r.Cenario[k])
		}
	}
	fmt.Fprintf(&b, "Duração: %.1f s\nPedidos: %d (%.1f/s)\nBytes: %d\n", r.DuracaoSeg, r.Pedidos, r.PedidosPorSeg, r.Bytes)
	fmt.Fprintf(&b, "Vazão: %.2f MB/s (%.1f Mb/s)\n", r.VazaoMBs, r.VazaoMbps)
	fmt.Fprintf(&b, "TTFB (ms): mediana %.2f  p95 %.2f  p99 %.2f  máx %.2f\n", r.TTFB.Mediana, r.TTFB.P95, r.TTFB.P99, r.TTFB.Max)
	fmt.Fprintf(&b, "Tempo total (ms): mediana %.2f  p95 %.2f  p99 %.2f  máx %.2f\n", r.Total.Mediana, r.Total.P95, r.Total.P99, r.Total.Max)
	if len(r.Erros) == 0 {
		b.WriteString("Erros: nenhum\n")
		return b.String()
	}
	chaves := make([]string, 0, len(r.Erros))
	for k := range r.Erros {
		chaves = append(chaves, k)
	}
	sort.Strings(chaves)
	b.WriteString("Erros:\n")
	for _, k := range chaves {
		fmt.Fprintf(&b, "  %s: %d\n", k, r.Erros[k])
	}
	return b.String()
}
