// Emissor de token mínimo e provisório, só para a ferramenta de carga.
// Será trocado pelo emissor de internal/assinatura na junção dos ramos.
package carga

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
)

// Carga é o conteúdo assinado do link (ver "Link assinado" no desenho).
type Carga struct {
	V int    `json:"v"`
	K string `json:"k"`
	E int64  `json:"e"`
	P string `json:"p"`
	S string `json:"s,omitempty"`
	M string `json:"m"`
}

// Emitir devolve base64url(JSON) + "." + base64url(HMAC-SHA256(JSON, chave)), sem preenchimento.
func Emitir(chave []byte, c Carga) string {
	if c.V == 0 {
		c.V = 1
	}
	if c.M == "" {
		c.M = "r"
	}
	j, _ := json.Marshal(c) // struct só com tipos simples: não falha
	h := hmac.New(sha256.New, chave)
	h.Write(j)
	b := base64.RawURLEncoding
	return b.EncodeToString(j) + "." + b.EncodeToString(h.Sum(nil))
}
