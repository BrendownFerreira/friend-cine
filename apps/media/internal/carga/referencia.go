package carga

import (
	"net/http"
	"strings"
)

// Referencia é a linha de base "biblioteca padrão sem nada": serve a árvore de
// mídia com http.FileServer. Se o caminho vier como /s/<token>/<resto>, tira o
// prefixo e não confere o token, só para o simulador poder usar a mesma URL
// que usaria contra o servidor de mídia de verdade.
func Referencia(raiz string) http.Handler {
	fs := http.FileServer(http.Dir(raiz))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if rest, ok := strings.CutPrefix(r.URL.Path, "/s/"); ok {
			if _, resto, ok := strings.Cut(rest, "/"); ok {
				r.URL.Path = "/" + resto
			}
		}
		w.Header().Set("Access-Control-Allow-Origin", "*")
		fs.ServeHTTP(w, r)
	})
}
