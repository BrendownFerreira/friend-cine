// friend-cine-carga: gera mídia de mentira, serve uma referência e simula salas contra um servidor.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/carga"
)

const uso = `uso: friend-cine-carga <gerar|referencia|rodar> [opções]   (-h em cada um mostra as opções)

  gerar        cria uma árvore de mídia de mentira numa pasta
  referencia   serve uma pasta com a biblioteca padrão (linha de base), só em 127.0.0.1
  rodar        simula pessoas numa sala contra um endereço base e relata a medida`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, uso)
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "gerar":
		err = gerar(os.Args[2:])
	case "referencia":
		err = referencia(os.Args[2:])
	case "rodar":
		err = rodar(os.Args[2:])
	default:
		fmt.Fprintln(os.Stderr, uso)
		os.Exit(2)
	}
	if err == flag.ErrHelp {
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "erro:", err)
		os.Exit(1)
	}
}

func gerar(args []string) error {
	fs := flag.NewFlagSet("gerar", flag.ContinueOnError)
	var o carga.OpcoesGerar
	fs.StringVar(&o.Pasta, "pasta", "", "pasta de saída (obrigatória; use uma fora do repositório)")
	fs.Int64Var(&o.Semente, "semente", 1, "semente: a mesma gera os mesmos bytes")
	fs.IntVar(&o.Playables, "playables", 1, "quantidade de filmes")
	fs.IntVar(&o.Pedacos, "pedacos", 1528, "pedaços por filme (1528 ≈ o filme medido)")
	fs.Int64Var(&o.TamanhoPedaco, "tamanho", 1_740_000, "tamanho médio do pedaço, em bytes")
	fs.Float64Var(&o.DuracaoPedaco, "duracao", 6, "duração de cada pedaço, em segundos")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if o.Pasta == "" {
		return fmt.Errorf("-pasta é obrigatória")
	}
	ini := time.Now()
	m, err := carga.Gerar(o)
	if err != nil {
		return err
	}
	for _, it := range m.Itens {
		fmt.Printf("playable %d: %s  %d pedaços, %.2f GB\n", it.Playable, it.Playlist, it.Pedacos, float64(it.Bytes)/1e9)
	}
	fmt.Printf("gerado em %v\n", time.Since(ini).Round(time.Millisecond))
	return nil
}

func referencia(args []string) error {
	fs := flag.NewFlagSet("referencia", flag.ContinueOnError)
	pasta := fs.String("pasta", "", "pasta de mídia a servir (obrigatória)")
	ouvir := fs.String("ouvir", "127.0.0.1:4200", "endereço; só 127.0.0.1 é aceito")
	if err := fs.Parse(args); err != nil {
		return err
	}
	host, _, err := net.SplitHostPort(*ouvir)
	if err != nil || *pasta == "" || host != "127.0.0.1" {
		return fmt.Errorf("-pasta é obrigatória e -ouvir tem de ser 127.0.0.1:<porta>")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	srv := &http.Server{Addr: *ouvir, Handler: carga.Referencia(*pasta), ReadHeaderTimeout: 10 * time.Second}
	go func() { <-ctx.Done(); srv.Shutdown(context.Background()) }()
	fmt.Println("servindo", *pasta, "em http://"+*ouvir, "(Ctrl+C para parar)")
	if err := srv.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}

func rodar(args []string) error {
	fs := flag.NewFlagSet("rodar", flag.ContinueOnError)
	var c carga.Config
	fs.StringVar(&c.Base, "base", "", "endereço base, ex.: http://127.0.0.1:4200 (só 127.0.0.1); com -token vira <base>/s/<token>")
	fs.StringVar(&c.Playlist, "playlist", "1/1/video/index.m3u8", "playlist de mídia, relativa à base")
	token := fs.String("token", "", "token já pronto; vazio = servidor que não assina")
	chave := fs.String("chave", "", "chave de assinatura (≥32 bytes): emite o token da rodada em vez de -token")
	chaveID := fs.String("chave-id", "1", "id da chave no token emitido (o MEDIA_SIGNING_KEY_ID do servidor)")
	porPessoa := fs.Bool("token-por-pessoa", false, "com -chave, emite um token (sessão) diferente por pessoa")
	prefixo := fs.String("prefixo", "", "prefixo autorizado no token emitido (padrão: pasta do playable da playlist, ex.: 1/)")
	fs.IntVar(&c.Salas, "salas", 1, "salas ao mesmo tempo")
	fs.IntVar(&c.Pessoas, "pessoas", 10, "pessoas por sala")
	fs.IntVar(&c.Pedacos, "pedacos", 0, "pedaços por pessoa (0 = a playlist inteira)")
	fs.BoolVar(&c.TempoReal, "tempo-real", false, "espera a duração de cada pedaço (senão, no máximo de velocidade)")
	fs.DurationVar(&c.EntradaPessoas, "entrada", 0, "as pessoas de cada sala entram espalhadas neste intervalo (ex.: 30s)")
	fs.DurationVar(&c.EntradaSalas, "entrada-salas", 0, "cada sala começa este intervalo depois da anterior")
	fs.IntVar(&c.SaltoPct, "salto", 0, "chance (%) de saltar para um pedaço aleatório com Range a cada pedaço")
	fs.IntVar(&c.LentosPct, "lentos", 0, "fatia (%) das pessoas que lê devagar")
	fs.IntVar(&c.LentoKBs, "lento-kbs", 256, "velocidade de leitura dessas pessoas, KiB/s")
	fs.DurationVar(&c.Limite, "limite", 0, "para depois deste tempo (0 = sem limite)")
	fs.Int64Var(&c.Semente, "semente", 1, "semente dos sorteios (saltos, lentos)")
	jsonOut := fs.Bool("json", false, "relatório em JSON")
	if err := fs.Parse(args); err != nil {
		return err
	}
	// Rodar recusa qualquer base que não seja http://127.0.0.1:<porta>
	switch {
	case *chave != "":
		if len(*chave) < 32 {
			return fmt.Errorf("-chave precisa de ao menos 32 bytes")
		}
		p := *prefixo
		if p == "" {
			p = strings.SplitN(c.Playlist, "/", 2)[0] + "/"
		}
		// validade de 1 h, arredondada para a hora cheia como o desenho manda
		e := time.Now().Add(time.Hour).Truncate(time.Hour).Add(time.Hour).Unix()
		ch := assinatura.Chave{ID: *chaveID, Segredo: []byte(*chave)}
		emitir := func(sessao string) (string, error) {
			return assinatura.Emitir(assinatura.Carga{V: 1, K: ch.ID, E: e, P: p, S: sessao, M: "r"}, ch)
		}
		var err error
		if *token, err = emitir("carga"); err != nil {
			return err
		}
		if *porPessoa {
			base := strings.TrimRight(c.Base, "/")
			tokens := make([]string, c.Salas*c.Pessoas)
			for i := range tokens {
				if tokens[i], err = emitir(fmt.Sprintf("carga-%d", i)); err != nil {
					return err
				}
			}
			c.BasePessoa = func(i int) string { return base + "/s/" + tokens[i] }
		}
	}
	if *token != "" {
		c.Base = strings.TrimRight(c.Base, "/") + "/s/" + *token
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	rel, err := carga.Rodar(ctx, c)
	if err != nil {
		return err
	}
	if *jsonOut {
		e := json.NewEncoder(os.Stdout)
		e.SetIndent("", "  ")
		return e.Encode(rel)
	}
	fmt.Print(rel.Texto())
	return nil
}
