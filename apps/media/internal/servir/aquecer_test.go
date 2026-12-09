package servir

import (
	"context"
	"strconv"
	"testing"
)

func TestAquecer(t *testing.T) {
	a := novoAmbiente(t, nil)
	pl := playlist(5)
	a.escrever("12/hls/master.m3u8", pl)
	a.escrever("12/hls/v0/index.m3u8", pl)
	var esperado int64 = 2 * int64(len(pl))
	for i := 0; i < 5; i++ {
		a.escrever("12/hls/v0/seg-0000"+strconv.Itoa(i)+".m4s", bytesSeq(1000+i))
		if i < 3 {
			esperado += int64(1000 + i)
		}
	}
	a.escrever("12/poster.jpg", bytesSeq(50))
	a.escrever("13/hls/index.m3u8", pl)

	arquivos, n, err := a.s.Aquecer(context.Background(), "12/")
	if err != nil {
		t.Fatal(err)
	}
	if arquivos != 5 || n != esperado {
		t.Fatalf("aqueceu %d arquivos e %d bytes; queria 5 e %d", arquivos, n, esperado)
	}
	// a playlist já está na memória: o pedido é acerto do cache pequeno
	a.pedir("GET", "/s/"+a.token("12/")+"/12/hls/v0/index.m3u8", nil)
	if c := a.met.Retrato().Caches["pequeno"]; c.Acertos != 1 || c.Falhas != 0 {
		t.Fatalf("cache depois de aquecer: %+v", c)
	}

	for _, ruim := range []string{"", "../", "12/../13/", `12\`} {
		if _, _, err := a.s.Aquecer(context.Background(), ruim); err == nil {
			t.Fatalf("prefixo %q aceito", ruim)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := a.s.Aquecer(ctx, "12/"); err == nil {
		t.Fatal("contexto cancelado não interrompeu")
	}
}
