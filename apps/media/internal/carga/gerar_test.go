package carga

import (
	"bufio"
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func opcoesPequenas(pasta string, semente int64) OpcoesGerar {
	return OpcoesGerar{Pasta: pasta, Semente: semente, Playables: 2, Pedacos: 5, TamanhoPedaco: 10_000, DuracaoPedaco: 6}
}

// hashes lê todos os arquivos da árvore: caminho relativo -> conteúdo.
func lerArvore(t *testing.T, raiz string) map[string][]byte {
	t.Helper()
	m := map[string][]byte{}
	err := filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		rel, _ := filepath.Rel(raiz, p)
		m[filepath.ToSlash(rel)] = b
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestGerarArvoreEManifesto(t *testing.T) {
	raiz := t.TempDir()
	man, err := Gerar(opcoesPequenas(raiz, 1))
	if err != nil {
		t.Fatal(err)
	}
	if len(man.Itens) != 2 {
		t.Fatalf("itens = %d, quer 2", len(man.Itens))
	}
	arvore := lerArvore(t, raiz)
	for _, it := range man.Itens {
		prefixo := strings.TrimSuffix(it.Playlist, "video/index.m3u8")
		if prefixo == it.Playlist {
			t.Fatalf("playlist inesperada: %s", it.Playlist)
		}
		var soma int64
		for p, b := range arvore {
			if strings.HasPrefix(p, prefixo[:strings.Index(prefixo, "/")+1]) {
				soma += int64(len(b))
			}
		}
		if soma != it.Bytes {
			t.Errorf("playable %d: bytes do manifesto %d, em disco %d", it.Playable, it.Bytes, soma)
		}
		// Tudo que as playlists citam existe, com o tamanho de 1 pedaço ±30%.
		for _, pl := range []string{prefixo + "video/index.m3u8", prefixo + "audio-1/index.m3u8", prefixo + "subs/1.m3u8"} {
			txt, ok := arvore[pl]
			if !ok {
				t.Fatalf("falta %s", pl)
			}
			dir := pl[:strings.LastIndex(pl, "/")+1]
			if !bytes.Contains(txt, []byte("#EXT-X-ENDLIST")) {
				t.Errorf("%s sem ENDLIST", pl)
			}
			var segs int
			sc := bufio.NewScanner(bytes.NewReader(txt))
			for sc.Scan() {
				l := sc.Text()
				if i := strings.Index(l, `URI="`); i >= 0 {
					l = l[i+5 : strings.LastIndex(l, `"`)]
				} else if strings.HasPrefix(l, "#") || l == "" {
					continue
				} else {
					segs++
				}
				if strings.ContainsAny(l, `:\`) || strings.HasPrefix(l, "/") {
					t.Errorf("caminho não relativo: %q", l)
				}
				if _, ok := arvore[dir+l]; !ok {
					t.Errorf("%s cita %q que não existe", pl, l)
				}
			}
			if strings.Contains(pl, "video/") {
				if segs != 5 || it.Pedacos != 5 {
					t.Errorf("segmentos = %d, Item.Pedacos = %d, quer 5", segs, it.Pedacos)
				}
				if !bytes.Contains(txt, []byte(`#EXT-X-MAP:URI="init.mp4"`)) {
					t.Error("sem EXT-X-MAP")
				}
				for p, b := range arvore {
					if strings.HasPrefix(p, dir+"seg-") {
						if n := len(b); n < 7000 || n > 13000 {
							t.Errorf("%s com %d bytes, fora de ±30%%", p, n)
						}
					}
				}
			}
		}
		for _, re := range []string{`thumbs-\d+/thumbs\.vtt$`, `thumbs-\d+/[^/]+\.jpg$`, `poster-\d+\.jpg$`, `preview-\d+\.mp4$`, `subs/1\.vtt$`} {
			achou := false
			for p := range arvore {
				if strings.HasPrefix(p, prefixo[:strings.Index(prefixo, "/")+1]) && regexp.MustCompile(re).MatchString(p) {
					achou = true
				}
			}
			if !achou {
				t.Errorf("playable %d sem %s", it.Playable, re)
			}
		}
	}
}

func TestGerarDeterministico(t *testing.T) {
	a, b, c := t.TempDir(), t.TempDir(), t.TempDir()
	for _, x := range []struct {
		pasta string
		sem   int64
	}{{a, 7}, {b, 7}, {c, 8}} {
		if _, err := Gerar(opcoesPequenas(x.pasta, x.sem)); err != nil {
			t.Fatal(err)
		}
	}
	ta, tb, tc := lerArvore(t, a), lerArvore(t, b), lerArvore(t, c)
	if len(ta) != len(tb) {
		t.Fatalf("árvores de tamanhos diferentes: %d e %d", len(ta), len(tb))
	}
	diferiu := false
	for p, v := range ta {
		if !bytes.Equal(v, tb[p]) {
			t.Errorf("mesma semente, %s difere", p)
		}
		if !bytes.Equal(v, tc[p]) {
			diferiu = true
		}
	}
	if !diferiu {
		t.Error("semente diferente não mudou nada")
	}
}

func TestGerarPadroes(t *testing.T) {
	o := OpcoesGerar{Pasta: t.TempDir(), Pedacos: 2, TamanhoPedaco: 1000}
	man, err := Gerar(o)
	if err != nil || len(man.Itens) != 1 || man.Itens[0].Pedacos != 2 {
		t.Fatalf("man=%+v err=%v", man, err)
	}
	if _, err := Gerar(OpcoesGerar{}); err == nil {
		t.Error("pasta vazia deveria falhar")
	}
}
