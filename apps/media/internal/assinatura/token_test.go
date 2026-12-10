package assinatura

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

// Segredos de teste: fictícios, nunca usados fora dos testes e dos vetores.
var (
	chaveA = Chave{ID: "1", Segredo: []byte("segredo-ficticio-de-teste-chave-A-0001")}
	chaveB = Chave{ID: "2", Segredo: []byte("segredo-ficticio-de-teste-chave-B-0002")}
	chaveC = Chave{ID: "3", Segredo: []byte("segredo-ficticio-de-teste-chave-C-0003")}
)

// agoraTeste é o instante usado pelos testes.
// Relativo a agora: Revogar poda pelo relógio real, uma hora fixa vence e quebra o teste.
var agoraTeste = time.Now().Unix()

func emitir(t testing.TB, c Carga, ch Chave) string {
	t.Helper()
	tok, err := Emitir(c, ch)
	if err != nil {
		t.Fatalf("Emitir: %v", err)
	}
	return tok
}

// assinarBytesTeste assina bytes crus, sem passar pelo código do pacote.
func assinarBytesTeste(carga []byte, segredo []byte) string {
	m := hmac.New(sha256.New, segredo)
	m.Write(carga)
	return base64.RawURLEncoding.EncodeToString(carga) + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func cargaDoToken(t *testing.T, tok string) string {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(tok[:strings.IndexByte(tok, '.')])
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestEmitirConferir(t *testing.T) {
	c := Carga{V: 1, K: "2", E: agoraTeste + 3600, P: "12/", S: "sala-7", M: "r"}
	tok := emitir(t, c, chaveB)

	if got, want := cargaDoToken(t, tok), fmt.Sprintf(`{"v":1,"k":"2","e":%d,"p":"12/","s":"sala-7","m":"r"}`, agoraTeste+3600); got != want {
		t.Fatalf("JSON da carga = %s, quer %s", got, want)
	}
	semSessao := emitir(t, Carga{V: 1, K: "2", E: 5, P: "a&b<c>/", M: "r"}, chaveB)
	if got, want := cargaDoToken(t, semSessao), `{"v":1,"k":"2","e":5,"p":"a&b<c>/","m":"r"}`; got != want {
		t.Fatalf("JSON sem sessão = %s, quer %s", got, want)
	}

	cf := NovoConferidor(chaveB, nil, 16)
	for i := 0; i < 2; i++ { // frio e depois do cache
		res, m := cf.Conferir(tok, "12/hls/seg-00001.m4s", agoraTeste)
		if m != MotivoOK || res != (Resultado{Sessao: "sala-7", ChaveID: "2"}) {
			t.Fatalf("rodada %d: %v %+v", i, m, res)
		}
	}

	if _, err := Emitir(c, Chave{ID: "2"}); err == nil {
		t.Fatal("Emitir com segredo vazio deveria falhar")
	}
}

func TestMotivoString(t *testing.T) {
	nomes := []string{"ok", "formato", "versao", "chave", "assinatura", "vencido", "prefixo", "modo", "revogado"}
	for i, n := range nomes {
		if got := Motivo(i).String(); got != n {
			t.Errorf("Motivo(%d) = %q, quer %q", i, got, n)
		}
	}
}

// --- vetores do contrato ---

var gerarVetores = flag.Bool("gerar-vetores", false, "reescreve contrato/vetores.json antes de conferir")

const arquivoVetores = "../../contrato/vetores.json"

type chaveVetor struct {
	ID      string `json:"id"`
	Segredo string `json:"segredo"`
}

type revogacaoVetor struct {
	Sessao string `json:"sessao"`
	Ate    int64  `json:"ate"`
}

type vetor struct {
	Descricao   string          `json:"descricao"`
	Chaves      []chaveVetor    `json:"chaves"`
	CargaJSON   string          `json:"carga_json"`
	AssinadoCom string          `json:"assinado_com"`
	Token       string          `json:"token"`
	Caminho     string          `json:"caminho"`
	Agora       int64           `json:"agora"`
	Revogar     *revogacaoVetor `json:"revogar,omitempty"`
	Esperado    string          `json:"esperado"`
}

type arquivoDeVetores struct {
	Vetores []vetor `json:"vetores"`
}

func TestVetores(t *testing.T) {
	if *gerarVetores {
		escreverVetores(t)
	}
	bruto, err := os.ReadFile(arquivoVetores)
	if err != nil {
		t.Fatalf("ler vetores (gere com -gerar-vetores): %v", err)
	}
	var arq arquivoDeVetores
	dec := json.NewDecoder(strings.NewReader(string(bruto)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&arq); err != nil {
		t.Fatal(err)
	}
	if len(arq.Vetores) < 15 {
		t.Fatalf("só %d vetores", len(arq.Vetores))
	}
	vistos := map[string]bool{}
	emitidos := 0
	defer func() {
		if emitidos < 10 {
			t.Errorf("Emitir reproduziu só %d vetores", emitidos)
		}
	}()
	for _, v := range arq.Vetores {
		t.Run(v.Descricao, func(t *testing.T) {
			if len(v.Chaves) == 0 || len(v.Chaves) > 2 {
				t.Fatalf("chaves: %d", len(v.Chaves))
			}
			chaves := map[string]Chave{}
			lista := make([]Chave, len(v.Chaves))
			for i, c := range v.Chaves {
				if len(c.Segredo) < 32 {
					t.Fatalf("segredo de %q com menos de 32 bytes", c.ID)
				}
				lista[i] = Chave{ID: c.ID, Segredo: []byte(c.Segredo)}
				chaves[c.ID] = lista[i]
			}
			if v.AssinadoCom != "" {
				ch, ok := chaves[v.AssinadoCom]
				if !ok {
					t.Fatalf("assinado_com %q fora de chaves", v.AssinadoCom)
				}
				if got := assinarBytesTeste([]byte(v.CargaJSON), ch.Segredo); got != v.Token {
					t.Fatalf("HMAC de carga_json não reproduz o token:\n%s\n%s", got, v.Token)
				}
				if cargaCompleta(v.CargaJSON) {
					var c Carga
					_ = json.Unmarshal([]byte(v.CargaJSON), &c)
					if got := emitir(t, c, ch); got != v.Token {
						t.Fatalf("Emitir não reproduz o token:\n%s\n%s", got, v.Token)
					}
					emitidos++
				}
			}
			var anterior *Chave
			if len(lista) == 2 {
				anterior = &lista[1]
			}
			cf := NovoConferidor(lista[0], anterior, 16)
			if v.Revogar != nil {
				cf.Revogar(v.Revogar.Sessao, v.Revogar.Ate)
			}
			for i := 0; i < 2; i++ { // frio e depois do cache
				res, m := cf.Conferir(v.Token, v.Caminho, v.Agora)
				if m.String() != v.Esperado {
					t.Fatalf("rodada %d: motivo %q, quer %q", i, m, v.Esperado)
				}
				if m == MotivoOK && res.ChaveID == "" {
					t.Fatal("ok sem id de chave")
				}
			}
			vistos[v.Esperado] = true
		})
	}
	for i := MotivoOK; i <= MotivoRevogado; i++ {
		if !vistos[i.String()] {
			t.Errorf("nenhum vetor com esperado %q", i)
		}
	}
}

// cargaCompleta diz se o JSON é exatamente o que Emitir produziria (campos e ordem do contrato).
func cargaCompleta(s string) bool {
	var c Carga
	if json.Unmarshal([]byte(s), &c) != nil {
		return false
	}
	tok, err := Emitir(c, chaveA)
	if err != nil {
		return false
	}
	b, _ := base64.RawURLEncoding.DecodeString(tok[:strings.IndexByte(tok, '.')])
	return string(b) == s
}

// escreverVetores gera os vetores a partir de casos escritos à mão. O esperado de cada um é
// declarado aqui, nunca calculado pelo conferidor; TestVetores é quem confere.
func escreverVetores(t *testing.T) {
	t.Helper()
	cv := func(c Chave) chaveVetor { return chaveVetor{c.ID, string(c.Segredo)} }
	atualAnterior := []chaveVetor{cv(chaveB), cv(chaveA)}
	e := agoraTeste + 3600 // hora cheia
	cargaJSON := func(c Carga) string {
		tok := emitir(t, c, chaveA)
		b, _ := base64.RawURLEncoding.DecodeString(tok[:strings.IndexByte(tok, '.')])
		return string(b)
	}
	ok := Carga{V: 1, K: "2", E: e, P: "12/", S: "sala-7", M: "r"}
	okJSON := cargaJSON(ok)
	okToken := assinarBytesTeste([]byte(okJSON), chaveB.Segredo)
	trocar := func(s string, i int) string { // troca um caractere por outro do alfabeto
		b := []byte(s)
		if b[i] == 'A' {
			b[i] = 'B'
		} else {
			b[i] = 'A'
		}
		return string(b)
	}
	ponto := strings.IndexByte(okToken, '.')

	assinado := func(desc string, c Carga, ch Chave, caminho string, agora int64, esperado string) vetor {
		j := cargaJSON(c)
		return vetor{Descricao: desc, Chaves: atualAnterior, CargaJSON: j, AssinadoCom: ch.ID,
			Token: assinarBytesTeste([]byte(j), ch.Segredo), Caminho: caminho, Agora: agora, Esperado: esperado}
	}
	cru := func(desc, j string, ch Chave, esperado string) vetor {
		return vetor{Descricao: desc, Chaves: atualAnterior, CargaJSON: j, AssinadoCom: ch.ID,
			Token: assinarBytesTeste([]byte(j), ch.Segredo), Caminho: "12/a.m4s", Agora: agoraTeste, Esperado: esperado}
	}
	solto := func(desc, tok, esperado string) vetor {
		return vetor{Descricao: desc, Chaves: atualAnterior, Token: tok, Caminho: "12/a.m4s", Agora: agoraTeste, Esperado: esperado}
	}
	w := ok
	w.M = "w"
	v2 := ok
	v2.V = 2
	outraK := ok
	outraK.K = "9"
	pVazio := ok
	pVazio.P = ""
	semBarra := Carga{V: 1, K: "2", E: e, P: "12", M: "r"}
	igual := Carga{V: 1, K: "2", E: e, P: "12/poster.jpg", M: "r"}
	anteriorOK := ok
	anteriorOK.K = "1"
	removida := ok
	removida.K = "3"
	removidaJSON := cargaJSON(removida)

	vs := []vetor{
		assinado("ok: chave atual, caminho dentro do prefixo", ok, chaveB, "12/hls/seg-00001.m4s", agoraTeste, "ok"),
		assinado("ok: chave anterior", anteriorOK, chaveA, "12/hls/master.m3u8", agoraTeste, "ok"),
		assinado("ok: caminho igual ao prefixo, sem sessão", igual, chaveB, "12/poster.jpg", agoraTeste, "ok"),
		assinado("ok: um segundo antes de vencer", ok, chaveB, "12/a.m4s", e-1, "ok"),
		solto("formato: sem ponto", okToken[:ponto], "formato"),
		solto("formato: base64 com preenchimento", okToken+"=", "formato"),
		solto("formato: assinatura vazia", okToken[:ponto+1], "formato"),
		solto("formato: bits de sobra no último caractere da assinatura", bitsDeSobra(okToken), "formato"),
		solto("formato: token maior que 1024 bytes", strings.Repeat("A", 1100)+okToken[ponto:], "formato"),
		cru("formato: JSON inválido com assinatura válida", `{"v":1,"k":"2"`, chaveB, "formato"),
		cru("formato: campo m faltando", `{"v":1,"k":"2","e":`+itoa(e)+`,"p":"12/"}`, chaveB, "formato"),
		cru("formato: campo desconhecido", `{"v":1,"k":"2","e":`+itoa(e)+`,"p":"12/","m":"r","x":1}`, chaveB, "formato"),
		cru("formato: nome de campo com outra caixa (V)", `{"V":1,"k":"2","e":`+itoa(e)+`,"p":"12/","m":"r"}`, chaveB, "formato"),
		cru("formato: campo repetido (v duas vezes)", `{"v":2,"v":1,"k":"2","e":`+itoa(e)+`,"p":"12/","m":"r"}`, chaveB, "formato"),
		cru("formato: s null", `{"v":1,"k":"2","e":`+itoa(e)+`,"p":"12/","s":null,"m":"r"}`, chaveB, "formato"),
		assinado("formato: prefixo vazio", pVazio, chaveB, "12/a.m4s", agoraTeste, "formato"),
		assinado("versao: v=2", v2, chaveB, "12/a.m4s", agoraTeste, "versao"),
		assinado("chave: k diz 9, assinado com a chave atual", outraK, chaveB, "12/a.m4s", agoraTeste, "chave"),
		solto("assinatura: um caractere trocado na carga", trocar(okToken, ponto/2), "assinatura"),
		solto("assinatura: um caractere trocado na assinatura", trocar(okToken, ponto+10), "assinatura"),
		solto("assinatura: assinado por chave que deixou de existir (id 3)",
			assinarBytesTeste([]byte(removidaJSON), chaveC.Segredo), "assinatura"),
		assinado("vencido: agora igual à validade", ok, chaveB, "12/a.m4s", e, "vencido"),
		assinado("prefixo: outra pasta", ok, chaveB, "13/a.m4s", agoraTeste, "prefixo"),
		assinado("prefixo: 12 sem barra não cobre 123/x", semBarra, chaveB, "123/x.m4s", agoraTeste, "prefixo"),
		assinado("modo: w recusa nesta versão", w, chaveB, "12/a.m4s", agoraTeste, "modo"),
	}
	rev := assinado("revogado: sessão revogada até depois de agora", ok, chaveB, "12/a.m4s", agoraTeste, "revogado")
	rev.Revogar = &revogacaoVetor{Sessao: "sala-7", Ate: agoraTeste + 60}
	vs = append(vs, rev)
	revVencida := assinado("ok: revogação que já passou", ok, chaveB, "12/a.m4s", agoraTeste+60, "ok")
	revVencida.Revogar = &revogacaoVetor{Sessao: "sala-7", Ate: agoraTeste + 60}
	vs = append(vs, revVencida)

	b, err := json.MarshalIndent(arquivoDeVetores{vs}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(arquivoVetores, append(b, '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }
