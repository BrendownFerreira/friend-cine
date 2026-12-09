// Package carga mede o servidor de mídia com tráfego parecido com o de uma sala.
package carga

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
)

// OpcoesGerar descreve a mídia de mentira. Zero em Playables, Pedacos,
// TamanhoPedaco e DuracaoPedaco usa o padrão.
type OpcoesGerar struct {
	Pasta         string  // raiz: recebe <playable>/<source>/...
	Semente       int64   //
	Playables     int     // padrão 1
	Pedacos       int     // pedaços por playable (padrão 1528)
	TamanhoPedaco int64   // bytes médios (padrão 1_740_000: 2,66 GB / 1528)
	DuracaoPedaco float64 // segundos (padrão 6)
}

// Item é um playable gerado. Bytes soma todos os arquivos dele.
type Item struct {
	Playable int
	Playlist string // relativo à raiz, com "/"
	Pedacos  int
	Bytes    int64
}

type Manifesto struct{ Itens []Item }

const tamanhoReserva = 4 << 20 // reserva de pseudoaleatório reaproveitada por todos os arquivos

type gerador struct {
	semente uint64
	reserva []byte
	total   int64
}

// escreveBinario grava n bytes tirados da reserva a partir de um deslocamento
// sorteado, em blocos grandes. shortcut: arquivos maiores que a reserva repetem
// o conteúdo, o que basta para medir rede e disco.
func (g *gerador) escreveBinario(caminho string, n int64, r *rand.Rand) error {
	f, err := os.Create(caminho)
	if err != nil {
		return err
	}
	off := r.IntN(len(g.reserva))
	for rest := n; rest > 0; {
		if off == len(g.reserva) {
			off = 0
		}
		b := g.reserva[off:]
		if int64(len(b)) > rest {
			b = b[:rest]
		}
		w, err := f.Write(b)
		if err != nil {
			f.Close()
			return err
		}
		off += w
		rest -= int64(w)
	}
	g.total += n
	return f.Close()
}

func (g *gerador) escreveTexto(caminho, s string) error {
	g.total += int64(len(s))
	return os.WriteFile(caminho, []byte(s), 0o644)
}

// tamanho varia ±30% ao redor da média.
func variar(r *rand.Rand, media int64) int64 {
	return max(1, media*70/100+r.Int64N(media*60/100+1))
}

func playlist(map_ string, dur float64, segs int) string {
	var b strings.Builder
	fmt.Fprintf(&b, "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:%d\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n", int(dur+0.999))
	if map_ != "" {
		fmt.Fprintf(&b, "#EXT-X-MAP:URI=%q\n", map_)
	}
	for i := 1; i <= segs; i++ {
		fmt.Fprintf(&b, "#EXTINF:%.3f,\nseg-%05d.m4s\n", dur, i)
	}
	b.WriteString("#EXT-X-ENDLIST\n")
	return b.String()
}

// faixa grava init.mp4, os segmentos e a playlist de uma rendição fMP4.
func (g *gerador) faixa(dir string, r *rand.Rand, segs int, media int64, dur float64) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if err := g.escreveBinario(filepath.Join(dir, "init.mp4"), variar(r, 1200), r); err != nil {
		return err
	}
	for i := 1; i <= segs; i++ {
		if err := g.escreveBinario(filepath.Join(dir, fmt.Sprintf("seg-%05d.m4s", i)), variar(r, media), r); err != nil {
			return err
		}
	}
	return g.escreveTexto(filepath.Join(dir, "index.m3u8"), playlist("init.mp4", dur, segs))
}

func (g *gerador) fonte(dir string, r *rand.Rand, o OpcoesGerar) error {
	if err := g.faixa(filepath.Join(dir, "video"), r, o.Pedacos, o.TamanhoPedaco, o.DuracaoPedaco); err != nil {
		return err
	}
	if err := g.faixa(filepath.Join(dir, "audio-1"), r, o.Pedacos, max(1, o.TamanhoPedaco/20), o.DuracaoPedaco); err != nil {
		return err
	}
	dur := float64(o.Pedacos) * o.DuracaoPedaco
	subs := filepath.Join(dir, "subs")
	if err := os.MkdirAll(subs, 0o755); err != nil {
		return err
	}
	vtt := fmt.Sprintf("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nLegenda de teste\n")
	if err := g.escreveTexto(filepath.Join(subs, "1.vtt"), vtt); err != nil {
		return err
	}
	sm3u := fmt.Sprintf("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:%d\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:%.3f,\n1.vtt\n#EXT-X-ENDLIST\n", int(dur+0.999), dur)
	if err := g.escreveTexto(filepath.Join(subs, "1.m3u8"), sm3u); err != nil {
		return err
	}
	const ms = 1700000000000 // carimbo fixo: a árvore tem de ser idêntica para a mesma semente
	thumbs := filepath.Join(dir, fmt.Sprintf("thumbs-%d", ms))
	if err := os.MkdirAll(thumbs, 0o755); err != nil {
		return err
	}
	tvtt := "WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nsheet-1.jpg#xywh=0,0,240,135\n"
	if err := g.escreveTexto(filepath.Join(thumbs, "thumbs.vtt"), tvtt); err != nil {
		return err
	}
	// slice, não map: a ordem de sorteio tem de ser fixa para a árvore ser determinística
	for _, im := range []struct {
		nome string
		n    int64
	}{
		{filepath.Join(thumbs, "sheet-1.jpg"), 200_000},
		{filepath.Join(dir, fmt.Sprintf("poster-%d.jpg", ms)), 60_000},
		{filepath.Join(dir, fmt.Sprintf("preview-%d.mp4", ms)), 500_000},
	} {
		if err := g.escreveBinario(im.nome, variar(r, im.n), r); err != nil {
			return err
		}
	}
	return nil
}

// Gerar escreve a mídia de mentira sob o.Pasta. Mesma semente, mesmos bytes.
func Gerar(o OpcoesGerar) (*Manifesto, error) {
	if o.Pasta == "" {
		return nil, errors.New("carga: pasta vazia")
	}
	o.Playables = int(cmpPadrao(int64(o.Playables), 1))
	o.Pedacos = int(cmpPadrao(int64(o.Pedacos), 1528))
	o.TamanhoPedaco = cmpPadrao(o.TamanhoPedaco, 1_740_000)
	if o.DuracaoPedaco <= 0 {
		o.DuracaoPedaco = 6
	}
	g := &gerador{semente: uint64(o.Semente), reserva: make([]byte, tamanhoReserva)}
	rr := rand.New(rand.NewPCG(g.semente, 0x6d6964696f))
	for i := 0; i+8 <= len(g.reserva); i += 8 {
		v := rr.Uint64()
		for k := 0; k < 8; k++ {
			g.reserva[i+k] = byte(v >> (8 * k))
		}
	}
	man := &Manifesto{}
	for p := 1; p <= o.Playables; p++ {
		g.total = 0
		r := rand.New(rand.NewPCG(g.semente, uint64(p)))
		if err := g.fonte(filepath.Join(o.Pasta, fmt.Sprint(p), "1"), r, o); err != nil {
			return nil, err
		}
		man.Itens = append(man.Itens, Item{Playable: p, Playlist: fmt.Sprintf("%d/1/video/index.m3u8", p), Pedacos: o.Pedacos, Bytes: g.total})
	}
	return man, nil
}

func cmpPadrao(v, padrao int64) int64 {
	if v <= 0 {
		return padrao
	}
	return v
}
