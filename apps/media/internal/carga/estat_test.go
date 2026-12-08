package carga

import (
	"math"
	"strings"
	"testing"
	"time"
)

func proximo(a, b float64, tol float64) bool { return math.Abs(a-b) <= tol*b }

func TestPercentisDistribuicaoConhecida(t *testing.T) {
	var a Amostras
	// 1..10000 ms uniforme: p50=5000, p95=9500, p99=9900.
	for i := 1; i <= 10000; i++ {
		d := time.Duration(i) * time.Millisecond
		a.Registrar(d, d, 10, 200, false)
	}
	r := a.Resumir(10 * time.Second)
	for nome, c := range map[string][2]float64{
		"mediana": {r.TTFB.Mediana, 5000}, "p95": {r.TTFB.P95, 9500},
		"p99": {r.Total.P99, 9900}, "max": {r.Total.Max, 10000},
	} {
		if !proximo(c[0], c[1], 0.02) {
			t.Errorf("%s = %v, esperado ~%v (2%%)", nome, c[0], c[1])
		}
	}
	if r.Pedidos != 10000 || r.Bytes != 100000 || r.PedidosPorSeg != 1000 {
		t.Errorf("contagens erradas: %+v", r)
	}
}

func TestLimitesDoHistograma(t *testing.T) {
	var a Amostras
	a.Registrar(0, time.Microsecond, 0, 200, false)
	a.Registrar(0, 2*time.Hour, 0, 200, false) // acima de 1 h: satura no último balde
	r := a.Resumir(time.Second)
	if r.Total.Max < 3.6e6 {
		t.Errorf("max deveria ser exato: %v", r.Total.Max)
	}
}

func TestJuntarEquivaleARegistrarTudo(t *testing.T) {
	var a, b, todo Amostras
	for i := 1; i <= 500; i++ {
		d := time.Duration(i*i) * time.Microsecond
		st, er := 200, false
		if i%7 == 0 {
			st = 503
		}
		if i%11 == 0 {
			st, er = 0, true
		}
		todo.Registrar(d, 2*d, int64(i), st, er)
		if i%2 == 0 {
			a.Registrar(d, 2*d, int64(i), st, er)
		} else {
			b.Registrar(d, 2*d, int64(i), st, er)
		}
	}
	a.Juntar(&b)
	ra, rt := a.Resumir(3*time.Second), todo.Resumir(3*time.Second)
	if ra.TTFB != rt.TTFB || ra.Total != rt.Total || ra.Pedidos != rt.Pedidos || ra.Bytes != rt.Bytes {
		t.Errorf("juntar difere:\n%+v\n%+v", ra, rt)
	}
	if ra.Erros["503"] != rt.Erros["503"] || ra.Erros["rede"] != rt.Erros["rede"] {
		t.Errorf("erros diferem: %v vs %v", ra.Erros, rt.Erros)
	}
}

func TestErrosEVazao(t *testing.T) {
	var a Amostras
	a.Registrar(time.Millisecond, time.Second, 1_000_000, 200, false)
	a.Registrar(time.Millisecond, time.Second, 0, 404, false)
	a.Registrar(0, 0, 0, 0, true)
	r := a.Resumir(2 * time.Second)
	if r.Erros["404"] != 1 || r.Erros["rede"] != 1 || len(r.Erros) != 2 {
		t.Errorf("erros: %v", r.Erros)
	}
	if r.VazaoMBs != 0.5 || r.VazaoMbps != 4 {
		t.Errorf("vazão: %v MB/s %v Mb/s", r.VazaoMBs, r.VazaoMbps)
	}
}

func TestRegistrarSemAlocar(t *testing.T) {
	var a Amostras
	if n := testing.AllocsPerRun(1000, func() {
		a.Registrar(5*time.Millisecond, time.Second, 1, 503, false)
	}); n != 0 {
		t.Errorf("Registrar alocou %v vezes", n)
	}
}

func TestTexto(t *testing.T) {
	var a Amostras
	a.Registrar(time.Millisecond, time.Second, 1, 500, false)
	r := a.Resumir(time.Second)
	r.Cenario = map[string]any{"salas": 3}
	if s := r.Texto(); strings.Contains(s, "AVISO") || !strings.Contains(s, "salas") || !strings.Contains(s, "500") {
		t.Errorf("texto: %s", s)
	}
	r.ClienteSaturado, r.AvisoSaturacao = true, "CPU do cliente em 95%"
	if s := r.Texto(); !strings.Contains(s, "AVISO") || !strings.Contains(s, "CPU do cliente") {
		t.Errorf("sem aviso: %s", s)
	}
}
