package assinatura

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"io"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// TamanhoMaximoToken é o maior token aceito; acima disso recusa sem decodificar.
const TamanhoMaximoToken = 1024

// Resultado de um token aceito.
type Resultado struct {
	Sessao, ChaveID string
}

// entrada é o que o cache guarda de um token já conferido: o que precisa ser refeito a cada pedido.
type entrada struct {
	e       int64
	p, s, k string
}

// estado junta as chaves e o cache dos tokens conferidos com elas. Trocar as chaves troca o estado
// inteiro, então o cache velho some de uma vez e nenhum token de chave retirada sobrevive nele.
type estado struct {
	atual    Chave
	anterior *Chave
	mu       sync.RWMutex
	cache    map[string]entrada
}

// Conferidor confere tokens. Seguro para uso concorrente.
type Conferidor struct {
	maxCache  int
	estado    atomic.Pointer[estado]
	muRev     sync.Mutex                       // serializa quem escreve em revogados
	revogados atomic.Pointer[map[string]int64] // imutável: Revogar copia; leitura sem trava
}

// NovoConferidor cria o conferidor. maxCache <= 0 desliga o cache de tokens.
func NovoConferidor(atual Chave, anterior *Chave, maxCache int) *Conferidor {
	c := &Conferidor{maxCache: maxCache}
	vazio := map[string]int64{}
	c.revogados.Store(&vazio)
	c.TrocarChaves(atual, anterior)
	return c
}

// TamanhoMinimoSegredo é o menor segredo que confere algo: chave com menos bytes é tratada como
// ausente (nunca autentica token), em NovoConferidor e em TrocarChaves.
const TamanhoMinimoSegredo = 32

func segredoValido(ch Chave) bool { return len(ch.Segredo) >= TamanhoMinimoSegredo }

// TrocarChaves define a chave atual e a anterior (nil para nenhuma) e esvazia o cache de tokens.
// Chave com segredo de menos de TamanhoMinimoSegredo bytes não confere nada.
func (c *Conferidor) TrocarChaves(atual Chave, anterior *Chave) {
	est := &estado{atual: copiarChave(atual), cache: map[string]entrada{}}
	if anterior != nil && segredoValido(*anterior) {
		a := copiarChave(*anterior)
		est.anterior = &a
	}
	c.estado.Store(est)
}

func copiarChave(ch Chave) Chave { return Chave{ID: ch.ID, Segredo: bytes.Clone(ch.Segredo)} }

// IDsChaves devolve o id da atual e, se houver, o da anterior.
func (c *Conferidor) IDsChaves() []string {
	est := c.estado.Load()
	if est.anterior == nil {
		return []string{est.atual.ID}
	}
	return []string{est.atual.ID, est.anterior.ID}
}

// Revogar recusa os tokens da sessão até o instante `ate` (segundos Unix). Revogar de novo por menos
// não encurta. Revogações já passadas (pelo relógio do sistema) são podadas aqui.
func (c *Conferidor) Revogar(sessao string, ate int64) {
	c.muRev.Lock()
	defer c.muRev.Unlock()
	agora := time.Now().Unix()
	velho := *c.revogados.Load()
	novo := make(map[string]int64, len(velho)+1)
	for s, a := range velho {
		if a > agora {
			novo[s] = a
		}
	}
	if a, ok := novo[sessao]; !ok || ate > a {
		novo[sessao] = ate
	}
	c.revogados.Store(&novo)
}

// Conferir decide se token autoriza ler caminho no instante agora (segundos Unix). No acerto do cache
// não aloca: só refaz validade, prefixo e revogação.
func (c *Conferidor) Conferir(token, caminho string, agora int64) (Resultado, Motivo) {
	res, m, _ := c.ConferirCache(token, caminho, agora)
	return res, m
}

// ConferirCache é Conferir dizendo também se o token veio do cache (acerto), para a métrica.
// Token de forma inválida ou cache desligado dão sempre falso.
func (c *Conferidor) ConferirCache(token, caminho string, agora int64) (Resultado, Motivo, bool) {
	if len(token) == 0 || len(token) > TamanhoMaximoToken {
		return Resultado{}, MotivoFormato, false
	}
	est := c.estado.Load()
	if c.maxCache > 0 {
		est.mu.RLock()
		en, ok := est.cache[token]
		est.mu.RUnlock()
		if ok {
			res, m := c.validar(en, caminho, agora)
			return res, m, true
		}
	}
	en, m := est.verificar(token)
	if m != MotivoOK {
		return Resultado{}, m, false
	}
	if c.maxCache > 0 && agora < en.e {
		// Clone: o token costuma ser um pedaço do caminho do pedido, que não deve ficar preso no cache.
		est.guardar(strings.Clone(token), en, c.maxCache)
	}
	res, m := c.validar(en, caminho, agora)
	return res, m, false
}

func (c *Conferidor) validar(en entrada, caminho string, agora int64) (Resultado, Motivo) {
	if agora >= en.e {
		return Resultado{}, MotivoVencido
	}
	if !cobre(en.p, caminho) {
		return Resultado{}, MotivoPrefixo
	}
	if en.s != "" {
		if ate, ok := (*c.revogados.Load())[en.s]; ok && agora < ate {
			return Resultado{}, MotivoRevogado
		}
	}
	return Resultado{Sessao: en.s, ChaveID: en.k}, MotivoOK
}

// cobre: o prefixo autoriza o caminho igual a ele ou, se termina em "/", tudo que começa com ele.
func cobre(p, caminho string) bool {
	return caminho == p || (strings.HasSuffix(p, "/") && strings.HasPrefix(caminho, p))
}

func (est *estado) guardar(token string, en entrada, max int) {
	est.mu.Lock()
	if len(est.cache) >= max {
		// shortcut: esvazia tudo ao encher em vez de despejar os mais velhos; trocar por LRU se a
		// medição mostrar o cache enchendo com salas ainda ativas.
		est.cache = make(map[string]entrada, max)
	}
	est.cache[token] = en
	est.mu.Unlock()
}

// cargaBruta usa ponteiros para distinguir campo faltando (ou null) de valor zero.
type cargaBruta struct {
	V *int
	K *string
	E *int64
	P *string
	S *string
	M *string
}

// lerCarga lê a carga de forma estrita, o que o encoding/json sozinho não faz (ele aceitaria "V" por
// "v" e, com chave repetida, ficaria com a última): só os nomes exatos v,k,e,p,s,m, cada um uma vez,
// "s" nunca null, nada depois do objeto. Só roda no frio; o acerto do cache não passa por aqui.
func lerCarga(carga []byte) (cargaBruta, bool) {
	var cb cargaBruta
	dec := json.NewDecoder(bytes.NewReader(carga))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return cb, false
	}
	vistos := map[string]bool{}
	for dec.More() {
		t, err := dec.Token()
		nome, ok := t.(string)
		if err != nil || !ok || vistos[nome] {
			return cb, false
		}
		vistos[nome] = true
		switch nome {
		case "v":
			err = dec.Decode(&cb.V)
		case "k":
			err = dec.Decode(&cb.K)
		case "e":
			err = dec.Decode(&cb.E)
		case "p":
			err = dec.Decode(&cb.P)
		case "m":
			err = dec.Decode(&cb.M)
		case "s":
			var cru json.RawMessage
			if err = dec.Decode(&cru); err == nil {
				if string(cru) == "null" {
					return cb, false
				}
				err = json.Unmarshal(cru, &cb.S)
			}
		default:
			return cb, false
		}
		if err != nil {
			return cb, false
		}
	}
	if t, err := dec.Token(); err != nil || t != json.Delim('}') { // fecha o objeto
		return cb, false
	}
	if _, err := dec.Token(); err != io.EOF { // nada depois do objeto
		return cb, false
	}
	return cb, true
}

// verificar faz a conferência completa, na ordem do código: forma, assinatura em tempo constante e,
// só depois de a assinatura bater, o JSON e seus campos (versão, chave, modo).
func (est *estado) verificar(token string) (entrada, Motivo) {
	for i := 0; i < len(token); i++ {
		if !caractereDoToken(token[i]) {
			return entrada{}, MotivoFormato // também barra \r e \n, que o decodificador ignoraria
		}
	}
	ponto := strings.IndexByte(token, '.')
	if ponto <= 0 {
		return entrada{}, MotivoFormato
	}
	carga, err := b64.DecodeString(token[:ponto])
	if err != nil {
		return entrada{}, MotivoFormato
	}
	assin, err := b64.DecodeString(token[ponto+1:])
	if err != nil || len(assin) != sha256.Size {
		return entrada{}, MotivoFormato
	}

	// O id em "k" só é lido depois de autenticado; por isso a carga é testada contra as duas chaves.
	var usada, outra *Chave
	switch {
	case segredoValido(est.atual) && hmac.Equal(mac(est.atual.Segredo, carga), assin):
		usada, outra = &est.atual, est.anterior
	case est.anterior != nil && hmac.Equal(mac(est.anterior.Segredo, carga), assin):
		usada, outra = est.anterior, &est.atual
	default:
		return entrada{}, MotivoAssinatura
	}

	cb, ok := lerCarga(carga)
	if !ok || cb.V == nil || cb.K == nil || cb.E == nil || cb.P == nil || cb.M == nil || *cb.P == "" {
		return entrada{}, MotivoFormato
	}
	if *cb.V != 1 {
		return entrada{}, MotivoVersao
	}
	if *cb.K != usada.ID {
		// Atual e anterior com o mesmo segredo e ids diferentes: o HMAC bate com as duas e o id em "k"
		// escolhe. Já autenticado, então confere a outra chave também (em tempo constante).
		if outra == nil || *cb.K != outra.ID || !segredoValido(*outra) || !hmac.Equal(mac(outra.Segredo, carga), assin) {
			return entrada{}, MotivoChave
		}
		usada = outra
	}
	if *cb.M != "r" {
		return entrada{}, MotivoModo
	}
	en := entrada{e: *cb.E, p: *cb.P, k: usada.ID}
	if cb.S != nil {
		en.s = *cb.S
	}
	return en, MotivoOK
}

func caractereDoToken(b byte) bool {
	return b >= 'A' && b <= 'Z' || b >= 'a' && b <= 'z' || b >= '0' && b <= '9' || b == '-' || b == '_' || b == '.'
}
