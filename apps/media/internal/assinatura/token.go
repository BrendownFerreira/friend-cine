// Pacote assinatura emite e confere o link assinado do servidor de mídia.
// O formato está em contrato/token.md; os vetores em contrato/vetores.json.
package assinatura

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
)

// Chave é um segredo de assinatura e o id que o token leva em "k".
type Chave struct {
	ID      string
	Segredo []byte
}

// Carga é o JSON assinado. A ordem dos campos é a do contrato (v,k,e,p,s,m).
type Carga struct {
	V int    `json:"v"`
	K string `json:"k"`
	E int64  `json:"e"`
	P string `json:"p"`
	S string `json:"s,omitempty"`
	M string `json:"m"`
}

// b64 é base64url sem "=". Strict recusa bits de sobra no último caractere, senão dois tokens
// diferentes valeriam pela mesma carga.
var b64 = base64.RawURLEncoding.Strict()

// Emitir monta o token de c assinado com ch. Não corrige c.K para ch.ID: os testes forjam esse caso.
// Serve aos testes e à ferramenta de carga; quem assina em produção é a API.
func Emitir(c Carga, ch Chave) (string, error) {
	if len(ch.Segredo) == 0 {
		return "", errors.New("assinatura: segredo vazio")
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false) // como o JSON.stringify do assinador em TypeScript
	if err := enc.Encode(c); err != nil {
		return "", err
	}
	carga := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	return b64.EncodeToString(carga) + "." + b64.EncodeToString(mac(ch.Segredo, carga)), nil
}

func mac(segredo, carga []byte) []byte {
	m := hmac.New(sha256.New, segredo)
	m.Write(carga)
	return m.Sum(nil)
}

// Motivo diz por que um token foi recusado. Só vai para métricas, nunca para a resposta.
type Motivo uint8

const (
	MotivoOK Motivo = iota
	MotivoFormato
	MotivoVersao
	MotivoChave
	MotivoAssinatura
	MotivoVencido
	MotivoPrefixo
	MotivoModo
	MotivoRevogado
)

var nomesMotivo = [...]string{"ok", "formato", "versao", "chave", "assinatura", "vencido", "prefixo", "modo", "revogado"}

func (m Motivo) String() string {
	if int(m) < len(nomesMotivo) {
		return nomesMotivo[m]
	}
	return "desconhecido"
}
