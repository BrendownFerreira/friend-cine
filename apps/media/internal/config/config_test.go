package config

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func amb(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func base(t *testing.T) map[string]string {
	return map[string]string{
		"MEDIA_DIR":           t.TempDir(),
		"MEDIA_SIGNING_KEY":   strings.Repeat("k", 32),
		"MEDIA_CONTROL_TOKEN": "t",
	}
}

func TestCarregarPadroes(t *testing.T) {
	m := base(t)
	c, err := Carregar(amb(m))
	if err != nil {
		t.Fatal(err)
	}
	if c.Dir != m["MEDIA_DIR"] || c.Listen != "0.0.0.0:4100" || c.ControlListen != "127.0.0.1:4101" ||
		c.ChaveID != "1" || string(c.Chave) != m["MEDIA_SIGNING_KEY"] || c.TokenControle != "t" ||
		c.CacheBytes != 67108864 || c.TokenCache != 65536 || c.MetaTTL != 2*time.Second ||
		c.MaxConnPorIP != 256 || c.Readahead || c.HeaderTimeout != 10*time.Second ||
		c.IdleTimeout != 120*time.Second || c.ShutdownTimeout != 30*time.Second || c.LogLevel != slog.LevelInfo {
		t.Fatalf("padrões errados: %+v", c)
	}
}

func TestFaltaObrigatoria(t *testing.T) {
	_, err := Carregar(amb(map[string]string{}))
	if err == nil {
		t.Fatal("esperava erro")
	}
	for _, v := range []string{"MEDIA_DIR", "MEDIA_SIGNING_KEY", "MEDIA_CONTROL_TOKEN"} {
		if !strings.Contains(err.Error(), v) {
			t.Errorf("erro não cita %s: %v", v, err)
		}
	}
}

func TestChaveCurta(t *testing.T) {
	m := base(t)
	m["MEDIA_SIGNING_KEY"] = strings.Repeat("k", 31)
	if _, err := Carregar(amb(m)); err == nil || !strings.Contains(err.Error(), "MEDIA_SIGNING_KEY") {
		t.Fatalf("31 bytes devia recusar: %v", err)
	}
	m["MEDIA_SIGNING_KEY"] = strings.Repeat("k", 32)
	if _, err := Carregar(amb(m)); err != nil {
		t.Fatalf("32 bytes devia passar: %v", err)
	}
}

func TestControleForaDoLoopback(t *testing.T) {
	m := base(t)
	m["MEDIA_CONTROL_TOKEN"] = strings.Repeat("t", 20)
	m["MEDIA_CONTROL_LISTEN"] = "0.0.0.0:4101"
	if _, err := Carregar(amb(m)); err == nil || !strings.Contains(err.Error(), "MEDIA_CONTROL_TOKEN") {
		t.Fatalf("fora do loopback com token curto devia recusar: %v", err)
	}
	m["MEDIA_CONTROL_TOKEN"] = strings.Repeat("t", 32)
	if _, err := Carregar(amb(m)); err != nil {
		t.Fatalf("token forte devia passar: %v", err)
	}
	m["MEDIA_CONTROL_TOKEN"] = strings.Repeat("t", 20)
	for _, l := range []string{"127.0.0.1:4101", "[::1]:4101"} {
		m["MEDIA_CONTROL_LISTEN"] = l
		if _, err := Carregar(amb(m)); err != nil {
			t.Errorf("%s devia aceitar: %v", l, err)
		}
	}
}

func TestErroNaoMostraValor(t *testing.T) {
	m := base(t)
	chave, token := "segredo-curto-xyz", "token-controle-abc"
	m["MEDIA_SIGNING_KEY"] = chave
	m["MEDIA_CONTROL_TOKEN"] = token
	m["MEDIA_CONTROL_LISTEN"] = "0.0.0.0:4101"
	m["MEDIA_CACHE_BYTES"] = "valor-ruim-123"
	m["MEDIA_SIGNING_KEY_ID"] = "id ruim!"
	_, err := Carregar(amb(m))
	if err == nil {
		t.Fatal("esperava erro")
	}
	for _, v := range []string{chave, token, "valor-ruim-123", "id ruim!"} {
		if strings.Contains(err.Error(), v) {
			t.Errorf("erro vaza %q: %v", v, err)
		}
	}
	for _, v := range []string{"MEDIA_SIGNING_KEY", "MEDIA_CONTROL_TOKEN", "MEDIA_CACHE_BYTES", "MEDIA_SIGNING_KEY_ID"} {
		if !strings.Contains(err.Error(), v) {
			t.Errorf("erro não cita %s: %v", v, err)
		}
	}
}

func TestLerArquivoEnv(t *testing.T) {
	p := filepath.Join(t.TempDir(), ".env")
	txt := "# comentário\n\nA=1\n  B = dois \nC=\"com espaço\"\nD='simples'\nE=x=y\r\nexport F=3\nlinha sem igual\n"
	if err := os.WriteFile(p, []byte(txt), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := LerArquivoEnv(p)
	if err != nil {
		t.Fatal(err)
	}
	quer := map[string]string{"A": "1", "B": "dois", "C": "com espaço", "D": "simples", "E": "x=y", "F": "3"}
	if len(m) != len(quer) {
		t.Fatalf("obtido %v", m)
	}
	for k, v := range quer {
		if m[k] != v {
			t.Errorf("%s = %q, quer %q", k, m[k], v)
		}
	}
	if _, err := LerArquivoEnv(filepath.Join(t.TempDir(), "nao-existe")); err == nil {
		t.Error("arquivo ausente devia dar erro")
	}
}

func TestAmbienteVence(t *testing.T) {
	g := Juntar(map[string]string{"A": "arq", "B": "arq"}, amb(map[string]string{"A": "amb"}))
	if g("A") != "amb" || g("B") != "arq" || g("C") != "" {
		t.Fatalf("A=%q B=%q C=%q", g("A"), g("B"), g("C"))
	}
}
