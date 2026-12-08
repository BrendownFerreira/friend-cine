package carga

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strings"
	"testing"
)

func TestEmitirFormatoEPadroes(t *testing.T) {
	chave := []byte("segredo")
	tok := Emitir(chave, Carga{K: "k1", E: 1800000000, P: "12/"})

	partes := strings.Split(tok, ".")
	if len(partes) != 2 {
		t.Fatalf("esperava 2 partes, veio %d", len(partes))
	}
	if strings.ContainsAny(tok, "=+/") {
		t.Fatalf("token deve ser base64url sem preenchimento: %s", tok)
	}
	json, err := base64.RawURLEncoding.DecodeString(partes[0])
	if err != nil {
		t.Fatal(err)
	}
	// ordem v,k,e,p,s,m; s omitido; V=0 vira 1 e M vazio vira "r"
	esperado := `{"v":1,"k":"k1","e":1800000000,"p":"12/","m":"r"}`
	if string(json) != esperado {
		t.Fatalf("carga = %s, esperado %s", json, esperado)
	}
	h := hmac.New(sha256.New, chave)
	h.Write(json)
	if partes[1] != base64.RawURLEncoding.EncodeToString(h.Sum(nil)) {
		t.Fatal("assinatura não confere")
	}
}

func TestEmitirComSessaoEModo(t *testing.T) {
	tok := Emitir([]byte("x"), Carga{V: 2, K: "a", E: 1, P: "p/", S: "s9", M: "w"})
	json, _ := base64.RawURLEncoding.DecodeString(strings.Split(tok, ".")[0])
	esperado := `{"v":2,"k":"a","e":1,"p":"p/","s":"s9","m":"w"}`
	if string(json) != esperado {
		t.Fatalf("carga = %s, esperado %s", json, esperado)
	}
}
