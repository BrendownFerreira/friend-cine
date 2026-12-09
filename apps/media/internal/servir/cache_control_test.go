package servir

import (
	"strings"
	"testing"
)

// Resposta por link assinado não pode ir para cache compartilhado (borda da Cloudflare): depois de
// revogar a sessão ou vencer o link, a borda serviria o arquivo na URL com token.
func TestCacheControlNuncaPublico(t *testing.T) {
	quer := map[string]string{
		".m3u8": "no-cache", ".vtt": "no-cache",
		".m4s": "private, max-age=86400", ".ts": "private, max-age=86400", ".mp4": "private, max-age=86400",
		".jpg": "private, max-age=86400", ".webp": "private, max-age=86400", ".png": "private, max-age=86400",
	}
	if len(tipos) != len(quer) {
		t.Fatalf("tipos conhecidos mudaram: %d, tabela do teste %d", len(tipos), len(quer))
	}
	for ext, tp := range tipos {
		cc := strings.Join(tp.cacheControl, ",")
		if strings.Contains(cc, "public") {
			t.Errorf("%s: Cache-Control %q contém public", ext, cc)
		}
		if cc != quer[ext] {
			t.Errorf("%s: Cache-Control %q, quer %q", ext, cc, quer[ext])
		}
	}
}
