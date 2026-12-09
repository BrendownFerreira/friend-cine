package servir

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"friend-cine/apps/media/internal/assinatura"
)

// descarte é um ResponseWriter que não guarda o corpo, para o benchmark medir o servidor e não o
// gravador. ReadFrom não lê: faz o papel do sendfile, que no Linux tira a cópia do processo.
type descarte struct {
	h      http.Header
	status int
	n      int64
}

func (d *descarte) Header() http.Header { return d.h }
func (d *descarte) WriteHeader(s int)   { d.status = s }
func (d *descarte) Write(b []byte) (int, error) {
	d.n += int64(len(b))
	return len(b), nil
}
func (d *descarte) ReadFrom(r io.Reader) (int64, error) {
	if lr, ok := r.(*io.LimitedReader); ok {
		return lr.N, nil
	}
	return io.Copy(io.Discard, r)
}

// variantes liga e desliga cada cache. "sem_pequeno" leva o arquivo pelo caminho dos grandes (meta
// em cache, abertura por pedido); "sem_meta" vai ao disco a cada pedido.
var variantes = []struct {
	nome  string
	mudar func(*Opcoes)
}{
	{"com_caches", nil},
	{"sem_token", func(o *Opcoes) { o.Conferidor = assinatura.NovoConferidor(chaveTeste, nil, 0) }},
	{"sem_pequeno", func(o *Opcoes) { o.Pequeno = 0 }},
	{"sem_meta", func(o *Opcoes) { o.CacheBytes = 0 }},
}

// benchServir simula a sala: todas as goroutines pedem o mesmo arquivo com o mesmo token.
func benchServir(b *testing.B, rel string, dados []byte, cab map[string]string) {
	for _, v := range variantes {
		b.Run(v.nome, func(b *testing.B) {
			a := novoAmbiente(b, func(o *Opcoes) {
				o.Log = nil
				if v.mudar != nil {
					v.mudar(o)
				}
			})
			a.escrever(rel, dados)
			alvo := "/s/" + a.token("12/") + "/" + rel
			b.SetBytes(int64(len(dados)))
			b.ReportAllocs()
			b.ResetTimer()
			b.RunParallel(func(pb *testing.PB) {
				r := httptest.NewRequest("GET", alvo, nil)
				for k, val := range cab {
					r.Header.Set(k, val)
				}
				w := &descarte{h: http.Header{}}
				for pb.Next() {
					clear(w.h)
					w.status = 0
					a.s.ServeHTTP(w, r)
					if w.status != 200 {
						b.Fatalf("status %d", w.status)
					}
				}
			})
		})
	}
}

func BenchmarkPlaylistCache(b *testing.B) {
	benchServir(b, "12/hls/v0/index.m3u8", playlist(300), map[string]string{"Accept-Encoding": "gzip"})
}

func BenchmarkPedacoPequeno(b *testing.B) {
	benchServir(b, "12/hls/v0/seg-00001.m4s", bytesSeq(64<<10), nil)
}

func BenchmarkPedacoGrande(b *testing.B) {
	benchServir(b, "12/hls/v0/seg-00002.m4s", bytesSeq(1<<20), nil)
}
