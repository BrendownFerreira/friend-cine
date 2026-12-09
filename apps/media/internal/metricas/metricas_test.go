package metricas

import (
	"bytes"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestContadores(t *testing.T) {
	m := Nova(10)
	for _, s := range []int{200, 200, 206, 304, 403, 404, 416, 500, 302} {
		m.Pedido(s)
	}
	m.Conexao(3)
	m.Conexao(-1)
	m.Cache(CacheToken, true)
	m.Cache(CacheToken, false)
	m.Cache(CacheMeta, true)
	m.Cache(CachePequeno, false)
	m.Recusa("vencido")
	m.Recusa("vencido")
	m.Recusa("qualquer")
	m.Bytes("a", 100)
	m.Bytes("", 7)
	r := m.Retrato()
	if r.Pedidos["200"] != 2 || r.Pedidos["206"] != 1 || r.Pedidos["416"] != 1 {
		t.Fatalf("pedidos por código: %v", r.Pedidos)
	}
	if r.PedidosPorClasse["2xx"] != 3 || r.PedidosPorClasse["3xx"] != 2 || r.PedidosPorClasse["4xx"] != 3 || r.PedidosPorClasse["5xx"] != 1 {
		t.Fatalf("pedidos por classe: %v", r.PedidosPorClasse)
	}
	if r.Conexoes != 2 || r.BytesTotal != 107 {
		t.Fatalf("conexões %d bytes %d", r.Conexoes, r.BytesTotal)
	}
	if r.Caches["token"].Acertos != 1 || r.Caches["token"].Falhas != 1 || r.Caches["meta"].Acertos != 1 || r.Caches["pequeno"].Falhas != 1 {
		t.Fatalf("caches: %v", r.Caches)
	}
	if r.Recusas["vencido"] != 2 || r.Recusas["outro"] != 1 {
		t.Fatalf("recusas: %v", r.Recusas)
	}
	if _, ok := r.BytesPorSessao[""]; ok || r.BytesPorSessao["a"] != 100 {
		t.Fatalf("por sessão: %v", r.BytesPorSessao)
	}
}

func TestHistograma(t *testing.T) {
	m := Nova(1)
	// borda exata cai no próprio balde (le), logo acima cai no seguinte
	m.PrimeiroByte(1 * time.Millisecond)
	m.PrimeiroByte(1*time.Millisecond + 1)
	m.PrimeiroByte(1000 * time.Millisecond)
	m.PrimeiroByte(1001 * time.Millisecond)
	m.PrimeiroByte(0)
	h := m.Retrato().PrimeiroByte
	if h.Contagem != 5 {
		t.Fatalf("contagem %d", h.Contagem)
	}
	// cumulativo: le=1 -> {0, 1ms}; le=2 -> +1; le=1000 -> +1000ms; +Inf -> todos
	want := map[string]int64{"1": 2, "2": 3, "5": 3, "1000": 4, "+Inf": 5}
	for _, b := range h.Baldes {
		if w, ok := want[b.Le]; ok && b.Acumulado != w {
			t.Errorf("le=%s: %d, esperado %d", b.Le, b.Acumulado, w)
		}
	}
	if len(h.Baldes) != 11 {
		t.Fatalf("baldes %d", len(h.Baldes))
	}
}

func TestSessoesComTeto(t *testing.T) {
	m := Nova(2)
	m.Bytes("a", 1)
	m.Bytes("b", 2)
	m.Bytes("c", 4)
	m.Bytes("d", 8)
	m.Bytes("a", 16)
	r := m.Retrato()
	if r.BytesPorSessao["a"] != 17 || r.BytesPorSessao["b"] != 2 || r.BytesPorSessao["_outras"] != 12 {
		t.Fatalf("por sessão: %v", r.BytesPorSessao)
	}
	if _, ok := r.BytesPorSessao["c"]; ok {
		t.Fatal("c não deveria ter entrada própria")
	}
	if r.BytesTotal != 31 {
		t.Fatalf("total %d", r.BytesTotal)
	}
}

func TestPrometheusFormato(t *testing.T) {
	m := Nova(5)
	m.Pedido(200)
	m.Bytes("s1", 10)
	m.PrimeiroByte(3 * time.Millisecond)
	m.PrimeiroByte(2 * time.Second)
	m.Recusa("chave")
	m.Cache(CacheToken, true)
	var b bytes.Buffer
	if err := m.EscreverPrometheus(&b); err != nil {
		t.Fatal(err)
	}
	s := b.String()
	for _, c := range []string{
		"# HELP friend_cine_media_pedidos_total ",
		"# TYPE friend_cine_media_pedidos_total counter",
		`friend_cine_media_pedidos_total{status="200"} 1`,
		"# TYPE friend_cine_media_bytes_total counter",
		"friend_cine_media_bytes_total 10",
		`friend_cine_media_bytes_sessao_total{sessao="s1"} 10`,
		"# TYPE friend_cine_media_conexoes gauge",
		"# TYPE friend_cine_media_primeiro_byte_segundos histogram",
		`friend_cine_media_primeiro_byte_segundos_bucket{le="0.001"} 0`,
		`friend_cine_media_primeiro_byte_segundos_bucket{le="0.005"} 1`,
		`friend_cine_media_primeiro_byte_segundos_bucket{le="+Inf"} 2`,
		"friend_cine_media_primeiro_byte_segundos_sum 2.003",
		"friend_cine_media_primeiro_byte_segundos_count 2",
		`friend_cine_media_cache_total{cache="token",resultado="acerto"} 1`,
		`friend_cine_media_recusas_total{motivo="chave"} 1`,
	} {
		if !strings.Contains(s, c+"\n") && !strings.Contains(s, c) {
			t.Errorf("falta %q", c)
		}
	}
	for _, l := range strings.Split(strings.TrimSpace(s), "\n") {
		if !strings.HasPrefix(l, "# ") && !strings.HasPrefix(l, "friend_cine_media_") {
			t.Errorf("linha sem prefixo: %q", l)
		}
	}
}

func TestNaoAloca(t *testing.T) {
	m := Nova(4)
	m.Bytes("s", 1)
	casos := map[string]func(){
		"Pedido":       func() { m.Pedido(206) },
		"PedidoOutro":  func() { m.Pedido(502) },
		"PrimeiroByte": func() { m.PrimeiroByte(3 * time.Millisecond) },
		"Cache":        func() { m.Cache(CacheMeta, true) },
		"Recusa":       func() { m.Recusa("assinatura") },
		"RecusaOutro":  func() { m.Recusa("desconhecido") },
		"Bytes":        func() { m.Bytes("s", 10) },
		"Conexao":      func() { m.Conexao(1) },
	}
	for nome, f := range casos {
		if a := testing.AllocsPerRun(200, f); a != 0 {
			t.Errorf("%s aloca %v", nome, a)
		}
	}
}

func TestConcorrente(t *testing.T) {
	m := Nova(8)
	var wg sync.WaitGroup
	const g, n = 16, 500
	for i := 0; i < g; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sessao := string(rune('a' + i))
			for j := 0; j < n; j++ {
				m.Pedido(200)
				m.Bytes(sessao, 2)
				m.PrimeiroByte(time.Millisecond)
				m.Recusa("formato")
				if j%100 == 0 {
					_ = m.Retrato()
					_ = m.EscreverPrometheus(&bytes.Buffer{})
				}
			}
		}(i)
	}
	wg.Wait()
	r := m.Retrato()
	if r.Pedidos["200"] != g*n || r.BytesTotal != 2*g*n || r.PrimeiroByte.Contagem != g*n || r.Recusas["formato"] != g*n {
		t.Fatalf("contagens perdidas: %+v", r)
	}
	var soma int64
	for _, v := range r.BytesPorSessao {
		soma += v
	}
	if soma != r.BytesTotal || len(r.BytesPorSessao) > 9 {
		t.Fatalf("soma por sessão %d, entradas %d", soma, len(r.BytesPorSessao))
	}
}

func BenchmarkBytesParalelo(b *testing.B) {
	m := Nova(100)
	m.Bytes("s", 1)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			m.Bytes("s", 1316)
		}
	})
}

func BenchmarkPedidoParalelo(b *testing.B) {
	m := Nova(100)
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			m.Pedido(206)
		}
	})
}

func TestRotuloEscapaSoOQueOPrometheusManda(t *testing.T) {
	m := Nova(4)
	m.Bytes("a\tb\"c\\d\ne", 1) // tab, aspas, barra invertida, quebra de linha
	var b strings.Builder
	if err := m.EscreverPrometheus(&b); err != nil {
		t.Fatal(err)
	}
	quer := "friend_cine_media_bytes_sessao_total{sessao=\"a\tb" + `\"c\\d\ne"} 1` + "\n"
	if !strings.Contains(b.String(), quer) {
		t.Errorf("falta %q em:\n%s", quer, b.String())
	}
}
