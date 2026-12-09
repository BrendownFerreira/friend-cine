// Pacote config lê e valida a configuração do servidor de mídia.
// Mensagens de erro nomeiam a variável, nunca o valor (chave e token não vazam).
package config

import (
	"bufio"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Config reúne tudo o que o servidor lê do ambiente.
type Config struct {
	Dir, Listen, ControlListen string
	ChaveID                    string
	Chave                      []byte
	TokenControle              string
	CacheBytes                 int64
	TokenCache                 int
	MetaTTL                    time.Duration
	MaxConnPorIP               int
	Readahead                  bool
	HeaderTimeout              time.Duration
	IdleTimeout                time.Duration
	ShutdownTimeout            time.Duration
	LogLevel                   slog.Level
}

const minimoSegredo = 32

var reChaveID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

// Carregar monta a Config a partir de getenv; devolve todos os erros juntos.
func Carregar(getenv func(string) string) (Config, error) {
	var erros []error
	falha := func(nome, motivo string) { erros = append(erros, fmt.Errorf("%s: %s", nome, motivo)) }
	texto := func(nome, padrao string) string {
		if v := strings.TrimSpace(getenv(nome)); v != "" {
			return v
		}
		return padrao
	}
	// Os auxiliares abaixo nunca repetem o valor lido na mensagem.
	inteiro := func(nome string, padrao int64) int64 {
		v := texto(nome, "")
		if v == "" {
			return padrao
		}
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			falha(nome, "deve ser um inteiro positivo")
			return padrao
		}
		return n
	}
	duracao := func(nome, padrao string) time.Duration {
		d, err := time.ParseDuration(texto(nome, padrao))
		if err != nil || d <= 0 {
			falha(nome, "deve ser uma duração positiva (ex.: 2s)")
			d, _ = time.ParseDuration(padrao)
		}
		return d
	}

	c := Config{
		Dir:           texto("MEDIA_DIR", ""),
		Listen:        texto("MEDIA_LISTEN", "0.0.0.0:4100"),
		ControlListen: texto("MEDIA_CONTROL_LISTEN", "127.0.0.1:4101"),
		ChaveID:       texto("MEDIA_SIGNING_KEY_ID", "1"),
		Chave:         []byte(getenv("MEDIA_SIGNING_KEY")),
		TokenControle: getenv("MEDIA_CONTROL_TOKEN"),
	}

	if c.Dir == "" {
		falha("MEDIA_DIR", "obrigatória")
	} else if st, err := os.Stat(c.Dir); err != nil || !st.IsDir() {
		falha("MEDIA_DIR", "deve ser uma pasta existente")
	}
	if len(c.Chave) == 0 {
		falha("MEDIA_SIGNING_KEY", "obrigatória")
	} else if len(c.Chave) < minimoSegredo {
		falha("MEDIA_SIGNING_KEY", fmt.Sprintf("deve ter ao menos %d bytes", minimoSegredo))
	}
	if !reChaveID.MatchString(c.ChaveID) {
		falha("MEDIA_SIGNING_KEY_ID", "deve casar [A-Za-z0-9_-]{1,32}")
	}
	for nome, end := range map[string]string{"MEDIA_LISTEN": c.Listen, "MEDIA_CONTROL_LISTEN": c.ControlListen} {
		if _, _, err := net.SplitHostPort(end); err != nil {
			falha(nome, "deve ser endereço host:porta")
		}
	}
	if strings.TrimSpace(c.TokenControle) == "" {
		falha("MEDIA_CONTROL_TOKEN", "obrigatório")
	} else if len(c.TokenControle) < minimoSegredo && !emLoopback(c.ControlListen) {
		falha("MEDIA_CONTROL_TOKEN", fmt.Sprintf("com o controle fora do loopback deve ter ao menos %d bytes", minimoSegredo))
	}

	c.CacheBytes = inteiro("MEDIA_CACHE_BYTES", 67108864)
	c.TokenCache = int(inteiro("MEDIA_TOKEN_CACHE", 65536))
	c.MaxConnPorIP = int(inteiro("MEDIA_MAX_CONN_POR_IP", 256))
	c.MetaTTL = duracao("MEDIA_META_TTL", "2s")
	c.HeaderTimeout = duracao("MEDIA_HEADER_TIMEOUT", "10s")
	c.IdleTimeout = duracao("MEDIA_IDLE_TIMEOUT", "120s")
	c.ShutdownTimeout = duracao("MEDIA_SHUTDOWN_TIMEOUT", "30s")

	switch texto("MEDIA_READAHEAD", "0") {
	case "0":
	case "1":
		c.Readahead = true
	default:
		falha("MEDIA_READAHEAD", "deve ser 0 ou 1")
	}
	if err := c.LogLevel.UnmarshalText([]byte(texto("MEDIA_LOG_LEVEL", "info"))); err != nil {
		falha("MEDIA_LOG_LEVEL", "deve ser debug, info, warn ou error")
	}

	if len(erros) > 0 {
		return Config{}, errors.Join(erros...)
	}
	return c, nil
}

// emLoopback diz se o endereço host:porta escuta só na máquina local.
func emLoopback(end string) bool {
	host, _, err := net.SplitHostPort(end)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// LerArquivoEnv lê um arquivo KEY=VALUE (# comentário, aspas simples ou duplas, "export" opcional).
func LerArquivoEnv(caminho string) (map[string]string, error) {
	f, err := os.Open(caminho)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	m := map[string]string{}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		l := strings.TrimSpace(sc.Text())
		if l == "" || l[0] == '#' {
			continue
		}
		l = strings.TrimSpace(strings.TrimPrefix(l, "export "))
		k, v, ok := strings.Cut(l, "=")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		if n := len(v); n >= 2 && (v[0] == '"' || v[0] == '\'') && v[n-1] == v[0] {
			v = v[1 : n-1]
		}
		m[strings.TrimSpace(k)] = v
	}
	return m, sc.Err()
}

// Juntar devolve um getenv em que o ambiente vence o arquivo.
func Juntar(arquivo map[string]string, getenv func(string) string) func(string) string {
	return func(k string) string {
		if v := getenv(k); v != "" {
			return v
		}
		return arquivo[k]
	}
}
