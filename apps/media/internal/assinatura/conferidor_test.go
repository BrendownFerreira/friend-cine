package assinatura

import (
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unsafe"
)

func cargaOK() Carga {
	return Carga{V: 1, K: "2", E: agoraTeste + 3600, P: "12/", S: "sala-7", M: "r"}
}

func TestCadaMotivo(t *testing.T) {
	tokOK := emitir(t, cargaOK(), chaveB)
	ponto := strings.IndexByte(tokOK, '.')
	com := func(f func(*Carga)) string {
		c := cargaOK()
		f(&c)
		return emitir(t, c, chaveB)
	}
	cru := func(j string) string { return assinarBytesTeste([]byte(j), chaveB.Segredo) }
	e := strconv.FormatInt(agoraTeste+3600, 10)

	casos := []struct {
		nome, token, caminho string
		agora                int64
		revogar              string
		quer                 Motivo
	}{
		{"ok", tokOK, "12/a.m4s", agoraTeste, "", MotivoOK},
		{"vazio", "", "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"sem ponto", tokOK[:ponto], "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"dois pontos", tokOK + ".AAAA", "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"carga vazia", tokOK[ponto:], "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"preenchimento", tokOK + "=", "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"quebra de linha", tokOK[:5] + "\n" + tokOK[5:], "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"bits de sobra no fim", bitsDeSobra(tokOK), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"assinatura curta", tokOK[:len(tokOK)-4], "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"longo demais", strings.Repeat("A", 1100) + tokOK[ponto:], "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"JSON inválido", cru(`{"v":1`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"JSON com sobra", cru(`{"v":1,"k":"2","e":` + e + `,"p":"12/","m":"r"}{}`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"campo faltando", cru(`{"v":1,"k":"2","e":` + e + `,"p":"12/"}`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"campo nulo", cru(`{"v":1,"k":"2","e":null,"p":"12/","m":"r"}`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"campo desconhecido", cru(`{"v":1,"k":"2","e":` + e + `,"p":"12/","m":"r","x":0}`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"tipo errado", cru(`{"v":"1","k":"2","e":` + e + `,"p":"12/","m":"r"}`), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"prefixo vazio", com(func(c *Carga) { c.P = "" }), "12/a.m4s", agoraTeste, "", MotivoFormato},
		{"versao", com(func(c *Carga) { c.V = 2 }), "12/a.m4s", agoraTeste, "", MotivoVersao},
		{"chave", com(func(c *Carga) { c.K = "9" }), "12/a.m4s", agoraTeste, "", MotivoChave},
		{"assinatura na carga", tokOK[:ponto/2] + "x" + tokOK[ponto/2+1:], "12/a.m4s", agoraTeste, "", MotivoAssinatura},
		{"assinatura trocada", tokOK[:ponto+3] + "x" + tokOK[ponto+4:], "12/a.m4s", agoraTeste, "", MotivoAssinatura},
		{"chave desconhecida", emitir(t, cargaOK(), chaveC), "12/a.m4s", agoraTeste, "", MotivoAssinatura},
		{"vencido", tokOK, "12/a.m4s", agoraTeste + 3600, "", MotivoVencido},
		{"prefixo", tokOK, "13/a.m4s", agoraTeste, "", MotivoPrefixo},
		{"modo", com(func(c *Carga) { c.M = "w" }), "12/a.m4s", agoraTeste, "", MotivoModo},
		{"modo vazio", com(func(c *Carga) { c.M = "" }), "12/a.m4s", agoraTeste, "", MotivoModo},
		{"revogado", tokOK, "12/a.m4s", agoraTeste, "sala-7", MotivoRevogado},
		{"outra sessão revogada", tokOK, "12/a.m4s", agoraTeste, "sala-8", MotivoOK},
	}
	for _, c := range casos {
		t.Run(c.nome, func(t *testing.T) {
			cf := NovoConferidor(chaveB, nil, 16)
			if c.revogar != "" {
				cf.Revogar(c.revogar, agoraTeste+60)
			}
			for i := 0; i < 2; i++ { // frio e depois, se entrou, pelo cache
				res, m := cf.Conferir(c.token, c.caminho, c.agora)
				if m != c.quer {
					t.Fatalf("rodada %d: %v, quer %v", i, m, c.quer)
				}
				if m != MotivoOK && res != (Resultado{}) {
					t.Fatalf("recusa com resultado preenchido: %+v", res)
				}
			}
		})
	}
}

// bitsDeSobra troca o último caractere (32 bytes = 43 caracteres, os 2 bits finais não são dados)
// por outro que decodifica nos mesmos bytes num decodificador tolerante.
func bitsDeSobra(tok string) string {
	const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	i := strings.IndexByte(alfabeto, tok[len(tok)-1])
	return tok[:len(tok)-1] + string(alfabeto[i^1])
}

func TestPrefixoSemBarra(t *testing.T) {
	c := cargaOK()
	c.P = "12"
	tok := emitir(t, c, chaveB)
	cf := NovoConferidor(chaveB, nil, 16)
	for caminho, quer := range map[string]Motivo{
		"12":    MotivoOK,
		"123/x": MotivoPrefixo,
		"12/x":  MotivoPrefixo,
		"1":     MotivoPrefixo,
	} {
		if _, m := cf.Conferir(tok, caminho, agoraTeste); m != quer {
			t.Errorf("%q: %v, quer %v", caminho, m, quer)
		}
	}
}

func TestChaveAnterior(t *testing.T) {
	c := cargaOK()
	c.K = "1"
	tok := emitir(t, c, chaveA)
	cf := NovoConferidor(chaveB, &chaveA, 16)
	res, m := cf.Conferir(tok, "12/a.m4s", agoraTeste)
	if m != MotivoOK || res.ChaveID != "1" {
		t.Fatalf("%v %+v", m, res)
	}
	if got := cf.IDsChaves(); len(got) != 2 || got[0] != "2" || got[1] != "1" {
		t.Fatalf("IDsChaves = %v", got)
	}
	if got := NovoConferidor(chaveB, nil, 16).IDsChaves(); len(got) != 1 || got[0] != "2" {
		t.Fatalf("IDsChaves sem anterior = %v", got)
	}
}

func TestTrocaDerrubaAntiga(t *testing.T) {
	c := cargaOK()
	c.K = "1"
	tokA := emitir(t, c, chaveA)
	cf := NovoConferidor(chaveA, nil, 16)
	if _, m := cf.Conferir(tokA, "12/a.m4s", agoraTeste); m != MotivoOK {
		t.Fatalf("antes da troca: %v", m)
	}
	cf.TrocarChaves(chaveB, &chaveA)
	if _, m := cf.Conferir(tokA, "12/a.m4s", agoraTeste); m != MotivoOK {
		t.Fatalf("A como anterior: %v", m)
	}
	cf.TrocarChaves(chaveC, &chaveB)
	if _, m := cf.Conferir(tokA, "12/a.m4s", agoraTeste); m != MotivoAssinatura {
		t.Fatalf("A depois de duas trocas: %v", m)
	}

	// Mesmo id com segredo novo: o token do segredo antigo, já no cache, também cai.
	cf = NovoConferidor(chaveA, nil, 16)
	if _, m := cf.Conferir(tokA, "12/a.m4s", agoraTeste); m != MotivoOK {
		t.Fatal(m)
	}
	cf.TrocarChaves(Chave{ID: "1", Segredo: []byte("outro-segredo-ficticio-de-teste-0001")}, nil)
	if _, m := cf.Conferir(tokA, "12/a.m4s", agoraTeste); m != MotivoAssinatura {
		t.Fatalf("mesmo id, segredo novo: %v", m)
	}
}

func TestTrocarChavesCopiaSegredo(t *testing.T) {
	seg := []byte(string(chaveB.Segredo))
	cf := NovoConferidor(Chave{ID: "2", Segredo: seg}, nil, 16)
	tok := emitir(t, cargaOK(), chaveB)
	seg[0] ^= 0xff // quem chamou reaproveita o buffer
	if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
		t.Fatalf("conferidor guardou o buffer de quem chamou: %v", m)
	}
}

func TestRevogarComTokenNoCache(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, nil, 16)
	if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
		t.Fatal(m)
	}
	cf.Revogar("sala-7", agoraTeste+60)
	if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoRevogado {
		t.Fatalf("logo depois de revogar: %v", m)
	}
	if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste+60); m != MotivoOK {
		t.Fatalf("depois do fim da revogação: %v", m)
	}
	cf.Revogar("sala-7", agoraTeste+10) // revogar de novo por menos não encurta
	if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste+30); m != MotivoRevogado {
		t.Fatalf("revogação encurtada: %v", m)
	}
}

func TestRevogarPoda(t *testing.T) {
	cf := NovoConferidor(chaveB, nil, 16)
	agora := time.Now().Unix()
	cf.Revogar("velha", agora-1)
	cf.Revogar("nova", agora+3600)
	if n := len(*cf.revogados.Load()); n != 1 {
		t.Fatalf("%d revogações guardadas, quer 1", n)
	}
}

func TestCacheCheioEsvazia(t *testing.T) {
	cf := NovoConferidor(chaveB, nil, 2)
	for i := 0; i < 5; i++ {
		c := cargaOK()
		c.S = "s" + strconv.Itoa(i)
		if _, m := cf.Conferir(emitir(t, c, chaveB), "12/a.m4s", agoraTeste); m != MotivoOK {
			t.Fatal(m)
		}
		if n := len(cf.estado.Load().cache); n > 2 {
			t.Fatalf("cache com %d entradas, teto 2", n)
		}
	}
	// vencido não entra no cache
	cf = NovoConferidor(chaveB, nil, 2)
	cf.Conferir(emitir(t, cargaOK(), chaveB), "12/a.m4s", agoraTeste+3600)
	if n := len(cf.estado.Load().cache); n != 0 {
		t.Fatalf("token vencido entrou no cache")
	}
	// assinatura ruim não entra no cache
	cf.Conferir(emitir(t, cargaOK(), chaveC), "12/a.m4s", agoraTeste)
	if n := len(cf.estado.Load().cache); n != 0 {
		t.Fatalf("token de assinatura ruim entrou no cache")
	}
}

func TestCacheNaoPrendeOCaminho(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, nil, 16)
	caminho := "/s/" + tok + "/12/a.m4s"
	cf.Conferir(caminho[3:3+len(tok)], "12/a.m4s", agoraTeste)
	if len(cf.estado.Load().cache) != 1 {
		t.Fatal("token não entrou no cache")
	}
	for k := range cf.estado.Load().cache {
		if k != tok {
			t.Fatal("chave do cache errada")
		}
		if unsafe.StringData(k) == unsafe.StringData(caminho[3:]) {
			t.Fatal("chave do cache aponta para dentro do caminho do pedido")
		}
	}
}

func TestConferirNaoAlocaNoAcerto(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, &chaveA, 16)
	cf.Revogar("outra", time.Now().Unix()+3600) // mapa de revogação não vazio
	caminho := "/s/" + tok + "/12/hls/seg-00001.m4s"
	sub := caminho[3 : 3+len(tok)] // como o servidor recorta o token do caminho
	if _, m := cf.Conferir(sub, "12/hls/seg-00001.m4s", agoraTeste); m != MotivoOK {
		t.Fatal(m)
	}
	n := testing.AllocsPerRun(1000, func() {
		if _, m := cf.Conferir(sub, "12/hls/seg-00001.m4s", agoraTeste); m != MotivoOK {
			t.Fatal(m)
		}
	})
	if n != 0 {
		t.Fatalf("%v alocações no acerto do cache", n)
	}
}

func TestConcorrente(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, nil, 4)
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(g int) {
			defer wg.Done()
			for i := 0; i < 300; i++ {
				switch {
				case g == 0 && i%50 == 0:
					cf.TrocarChaves(chaveB, &chaveA)
				case g == 1 && i%30 == 0:
					cf.Revogar("x"+strconv.Itoa(i), time.Now().Unix()+60)
				case g == 2:
					c := cargaOK()
					c.S = strconv.Itoa(i)
					cf.Conferir(emitir(t, c, chaveB), "12/a.m4s", agoraTeste)
				default:
					if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
						t.Error(m)
						return
					}
				}
				_ = cf.IDsChaves()
			}
		}(g)
	}
	wg.Wait()
}

// --- benchmarks ---

func BenchmarkConferirFrio(b *testing.B) {
	tok := emitir(b, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, &chaveA, 0) // 0 desliga o cache
	b.ReportAllocs()
	for b.Loop() {
		if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
			b.Fatal(m)
		}
	}
}

func BenchmarkConferirFrioChaveAnterior(b *testing.B) {
	c := cargaOK()
	c.K = "1"
	tok := emitir(b, c, chaveA)
	cf := NovoConferidor(chaveB, &chaveA, 0)
	b.ReportAllocs()
	for b.Loop() {
		if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
			b.Fatal(m)
		}
	}
}

func BenchmarkConferirCache(b *testing.B) {
	tok := emitir(b, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, &chaveA, 65536)
	cf.Revogar("outra", time.Now().Unix()+3600)
	b.ReportAllocs()
	for b.Loop() {
		if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
			b.Fatal(m)
		}
	}
}

// Sala sincronizada: todos os núcleos no mesmo token ao mesmo tempo.
func BenchmarkConferirCacheParaleloMesmoToken(b *testing.B) {
	tok := emitir(b, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, &chaveA, 65536)
	cf.Revogar("outra", time.Now().Unix()+3600)
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			if _, m := cf.Conferir(tok, "12/a.m4s", agoraTeste); m != MotivoOK {
				b.Error(m)
				return
			}
		}
	})
}

// Muitas salas: cada goroutine com tokens diferentes.
func BenchmarkConferirCacheParaleloTokensDiferentes(b *testing.B) {
	toks := make([]string, 1024)
	for i := range toks {
		c := cargaOK()
		c.S = "sala-" + strconv.Itoa(i)
		toks[i] = emitir(b, c, chaveB)
	}
	cf := NovoConferidor(chaveB, &chaveA, 65536)
	for _, tk := range toks {
		cf.Conferir(tk, "12/a.m4s", agoraTeste)
	}
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			if _, m := cf.Conferir(toks[i&1023], "12/a.m4s", agoraTeste); m != MotivoOK {
				b.Error(m)
				return
			}
			i += 7
		}
	})
}

func TestSegredoCurtoNaoConfere(t *testing.T) {
	curta := Chave{ID: "2", Segredo: nil}
	tok := assinarBytesTeste([]byte(`{"v":1,"k":"2","e":`+strconv.FormatInt(agoraTeste+3600, 10)+`,"p":"12/","m":"r"}`), curta.Segredo)
	if _, m := NovoConferidor(curta, nil, 4).Conferir(tok, "12/a", agoraTeste); m != MotivoAssinatura {
		t.Errorf("atual vazia: %v", m)
	}
	// anterior curta também é ignorada
	tok = assinarBytesTeste([]byte(`{"v":1,"k":"1","e":`+strconv.FormatInt(agoraTeste+3600, 10)+`,"p":"12/","m":"r"}`), []byte("curto"))
	if _, m := NovoConferidor(chaveB, &Chave{ID: "1", Segredo: []byte("curto")}, 4).Conferir(tok, "12/a", agoraTeste); m != MotivoAssinatura {
		t.Errorf("anterior curta: %v", m)
	}
}

func TestMesmoSegredoIdsDiferentes(t *testing.T) {
	velha := Chave{ID: "1", Segredo: chaveB.Segredo}
	cf := NovoConferidor(chaveB, &velha, 4)
	c := cargaOK()
	c.K = "1"
	if res, m := cf.Conferir(emitir(t, c, chaveB), "12/a", agoraTeste); m != MotivoOK || res.ChaveID != "1" {
		t.Errorf("k da anterior: %v %+v", m, res)
	}
	c.K = "9"
	if _, m := cf.Conferir(emitir(t, c, chaveB), "12/a", agoraTeste); m != MotivoChave {
		t.Errorf("k desconhecido: %v", m)
	}
}

func TestLeituraEstritaDaCarga(t *testing.T) {
	e := strconv.FormatInt(agoraTeste+3600, 10)
	casos := map[string]string{
		"nome com outra caixa": `{"V":1,"k":"2","e":` + e + `,"p":"12/","m":"r"}`,
		"chave repetida":       `{"v":2,"v":1,"k":"2","e":` + e + `,"p":"12/","m":"r"}`,
		"s null":               `{"v":1,"k":"2","e":` + e + `,"p":"12/","s":null,"m":"r"}`,
		"s repetido":           `{"v":1,"k":"2","e":` + e + `,"p":"12/","s":"a","s":"b","m":"r"}`,
	}
	cf := NovoConferidor(chaveB, nil, 4)
	for nome, j := range casos {
		if _, m := cf.Conferir(assinarBytesTeste([]byte(j), chaveB.Segredo), "12/a", agoraTeste); m != MotivoFormato {
			t.Errorf("%s: %v", nome, m)
		}
	}
}

func TestConferirCache(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, nil, 16)
	for i, quer := range []bool{false, true, true} {
		if _, m, acerto := cf.ConferirCache(tok, "12/hls/seg-00001.m4s", agoraTeste); m != MotivoOK || acerto != quer {
			t.Fatalf("pedido %d: motivo %v, acerto %v", i, m, acerto)
		}
	}
	// Acerto do cache com caminho fora do prefixo: recusa, mas conta como acerto.
	if _, m, acerto := cf.ConferirCache(tok, "13/x.m4s", agoraTeste); m != MotivoPrefixo || !acerto {
		t.Fatalf("fora do prefixo: motivo %v, acerto %v", m, acerto)
	}
	sem := NovoConferidor(chaveB, nil, 0)
	for i := 0; i < 2; i++ {
		if _, m, acerto := sem.ConferirCache(tok, "12/hls/seg-00001.m4s", agoraTeste); m != MotivoOK || acerto {
			t.Fatalf("cache desligado: motivo %v, acerto %v", m, acerto)
		}
	}
	if _, m, acerto := cf.ConferirCache("", "12/x", agoraTeste); m != MotivoFormato || acerto {
		t.Fatalf("token vazio: motivo %v, acerto %v", m, acerto)
	}
}

func TestConferirCacheNaoAlocaNoAcerto(t *testing.T) {
	tok := emitir(t, cargaOK(), chaveB)
	cf := NovoConferidor(chaveB, &chaveA, 16)
	cf.Revogar("outra", time.Now().Unix()+3600)
	caminho := "/s/" + tok + "/12/hls/seg-00001.m4s"
	sub := caminho[3 : 3+len(tok)]
	cf.ConferirCache(sub, "12/hls/seg-00001.m4s", agoraTeste)
	n := testing.AllocsPerRun(1000, func() {
		if _, m, acerto := cf.ConferirCache(sub, "12/hls/seg-00001.m4s", agoraTeste); m != MotivoOK || !acerto {
			t.Fatal(m, acerto)
		}
	})
	if n != 0 {
		t.Fatalf("%v alocações no acerto do cache", n)
	}
}
