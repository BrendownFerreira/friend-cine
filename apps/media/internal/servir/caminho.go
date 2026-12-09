package servir

import (
	"path"
	"strconv"
	"strings"
)

// extrair separa token e caminho relativo de "/s/<token>/<caminho>". O caminho ainda precisa de
// caminhoValido; o token, do conferidor.
func extrair(p string) (token, rel string, ok bool) {
	if !strings.HasPrefix(p, "/s/") {
		return "", "", false
	}
	resto := p[len("/s/"):]
	i := strings.IndexByte(resto, '/')
	if i <= 0 {
		return "", "", false
	}
	return resto[:i], resto[i+1:], true
}

// caminhoValido recusa segmento vazio, segmento que começa com "." (o que cobre "." e ".."), "\", ":"
// e NUL. Tem de rodar antes do prefixo: o os.Root resolve ".." dentro da raiz, então "12/../13/x"
// passaria pelo prefixo "12/" e abriria 13/x.
func caminhoValido(rel string) bool {
	if rel == "" {
		return false
	}
	ini := 0
	for i := 0; i <= len(rel); i++ {
		if i == len(rel) || rel[i] == '/' {
			if i == ini || rel[ini] == '.' {
				return false
			}
			ini = i + 1
			continue
		}
		if c := rel[i]; c == '\\' || c == ':' || c == 0 {
			return false
		}
	}
	return true
}

// tipo junta os cabeçalhos prontos de uma extensão. As fatias têm cap == len e são atribuídas direto
// ao mapa de cabeçalhos, sem alocar; ninguém as altera, só substitui.
type tipo struct {
	contentType, cacheControl []string
	gzip                      bool
}

var (
	semCache = []string{"no-cache"}
	umDia    = []string{"private, max-age=86400"}
	tipos    = map[string]*tipo{
		".m3u8": {[]string{"application/vnd.apple.mpegurl"}, semCache, true},
		".vtt":  {[]string{"text/vtt; charset=utf-8"}, semCache, true},
		".m4s":  {[]string{"video/iso.segment"}, umDia, false},
		".ts":   {[]string{"video/mp2t"}, umDia, false},
		".mp4":  {[]string{"video/mp4"}, umDia, false},
		".jpg":  {[]string{"image/jpeg"}, umDia, false},
		".webp": {[]string{"image/webp"}, umDia, false},
		".png":  {[]string{"image/png"}, umDia, false},
	}
)

func tipoDe(rel string) *tipo { return tipos[path.Ext(rel)] }

// proximoPedaco devolve o nome do pedaço seguinte no padrão do FFmpeg (seg-%05d.m4s): "...-00012.m4s"
// vira "...-00013.m4s", mantendo a largura.
func proximoPedaco(rel string) (string, bool) {
	base, ok := strings.CutSuffix(rel, ".m4s")
	if !ok {
		return "", false
	}
	i := len(base)
	for i > 0 && base[i-1] >= '0' && base[i-1] <= '9' {
		i--
	}
	if i == len(base) || i == 0 || base[i-1] != '-' {
		return "", false
	}
	n, err := strconv.Atoi(base[i:])
	if err != nil {
		return "", false
	}
	num := strconv.Itoa(n + 1)
	if pad := len(base) - i - len(num); pad > 0 {
		num = strings.Repeat("0", pad) + num
	}
	return base[:i] + num + ".m4s", true
}
