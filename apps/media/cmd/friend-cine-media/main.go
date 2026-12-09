// Comando friend-cine-media serve a pasta de mídia por link assinado e é orquestrado pela API numa porta
// de controle. Veja README.md e contrato/token.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"friend-cine/apps/media/internal/assinatura"
	"friend-cine/apps/media/internal/config"
	"friend-cine/apps/media/internal/controle"
	"friend-cine/apps/media/internal/metricas"
	"friend-cine/apps/media/internal/servir"
)

// versao é gravada na compilação: -ldflags "-X main.versao=...".
var versao = "dev"

// maxSessoesMetricas limita as sessões que ganham contador de bytes próprio nas métricas.
const maxSessoesMetricas = 1024

func main() {
	ctx, parar := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer parar()
	// depois do primeiro sinal, solta a captura: um segundo Ctrl+C ou SIGTERM mata na hora
	go func() { <-ctx.Done(); parar() }()
	codigo := rodar(ctx, os.Args[1:], os.Getenv, os.Stdin, os.Stdout, os.Stderr)
	parar() // os.Exit não roda defers
	os.Exit(codigo)
}

// rodar sobe os dois servidores e só volta depois do encerramento. Códigos: 0 saída limpa, 1 falha de
// execução (pasta, porta), 2 uso ou configuração inválidos.
func rodar(ctx context.Context, args []string, getenv func(string) string, stdin io.Reader, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("friend-cine-media", flag.ContinueOnError)
	fs.SetOutput(stderr)
	caminhoEnv := fs.String("env", ".env", "arquivo .env (o ambiente do processo vence)")
	vigiado := fs.Bool("vigiado", false, "encerra quando a entrada padrão fecha")
	verVersao := fs.Bool("versao", false, "imprime a versão e sai")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if *verVersao {
		fmt.Fprintln(stdout, "friend-cine-media", versao)
		return 0
	}

	explicito := false
	fs.Visit(func(f *flag.Flag) { explicito = explicito || f.Name == "env" })
	var arquivo map[string]string
	if _, err := os.Stat(*caminhoEnv); err == nil || explicito {
		if arquivo, err = config.LerArquivoEnv(*caminhoEnv); err != nil {
			fmt.Fprintln(stderr, "friend-cine-media: não foi possível ler o arquivo de ambiente:", err)
			return 2
		}
	}
	cfg, err := config.Carregar(config.Juntar(arquivo, getenv))
	if err != nil {
		fmt.Fprintln(stderr, "friend-cine-media: configuração inválida:", err)
		return 2
	}

	log := slog.New(slog.NewJSONHandler(stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	raiz, err := os.OpenRoot(cfg.Dir)
	if err != nil {
		log.Error("não abriu a pasta de mídia", "erro", err)
		return 1
	}
	defer raiz.Close()

	lpub, err := net.Listen("tcp", cfg.Listen)
	if err != nil {
		log.Error("não escutou o endereço público", "erro", err)
		return 1
	}
	lctl, err := net.Listen("tcp", cfg.ControlListen)
	if err != nil {
		lpub.Close()
		log.Error("não escutou o endereço de controle", "erro", err)
		return 1
	}

	ctx, encerrar := context.WithCancel(ctx)
	defer encerrar()

	met := metricas.Nova(maxSessoesMetricas)
	conf := assinatura.NovoConferidor(assinatura.Chave{ID: cfg.ChaveID, Segredo: cfg.Chave}, nil, cfg.TokenCache)
	srv := servir.Novo(servir.Opcoes{
		Raiz: raiz, Conferidor: conf, Metricas: met, Log: log,
		CacheBytes: cfg.CacheBytes, Pequeno: servir.PequenoPadrao, MetaTTL: cfg.MetaTTL, Readahead: cfg.Readahead,
	})

	erroLog := slog.NewLogLogger(log.Handler(), slog.LevelWarn)
	publico := &http.Server{
		Handler:           srv,
		ReadHeaderTimeout: cfg.HeaderTimeout,
		IdleTimeout:       cfg.IdleTimeout, // sem WriteTimeout: um filme inteiro passa por uma conexão lenta
		ErrorLog:          erroLog,
		ConnState: func(_ net.Conn, e http.ConnState) {
			switch e {
			case http.StateNew:
				met.Conexao(1)
			case http.StateClosed, http.StateHijacked:
				met.Conexao(-1)
			}
		},
	}
	ctl := &http.Server{
		Handler: controle.Novo(controle.Opcoes{
			Token: cfg.TokenControle, Versao: versao, Inicio: time.Now(), DirMidia: cfg.Dir,
			Conferidor: conf, Metricas: met, Log: log,
			Aquecer: srv.Aquecer, Encerrar: encerrar, Contexto: ctx,
		}),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		ErrorLog:          erroLog,
	}

	log.Info("servidor no ar", "versao", versao, "publico", lpub.Addr().String(), "controle", lctl.Addr().String(),
		"pasta", cfg.Dir, "chave_id", cfg.ChaveID, "cache_bytes", cfg.CacheBytes, "token_cache", cfg.TokenCache,
		"max_conn_por_ip", cfg.MaxConnPorIP, "readahead", cfg.Readahead)

	falhas := make(chan error, 2)
	go func() { falhas <- publico.Serve(servir.LimitarPorIP(lpub, cfg.MaxConnPorIP)) }()
	go func() { falhas <- ctl.Serve(lctl) }()
	if *vigiado {
		go func() {
			_, _ = io.Copy(io.Discard, stdin)
			log.Info("entrada padrão fechou, encerrando")
			encerrar()
		}()
	}

	codigo := 0
	select {
	case <-ctx.Done():
	case err := <-falhas:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Error("servidor parou", "erro", err)
			codigo = 1
		}
		encerrar()
	}

	log.Info("encerrando", "prazo", cfg.ShutdownTimeout.String())
	sd, cancelaSd := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancelaSd()
	var wg sync.WaitGroup
	for _, s := range []*http.Server{publico, ctl} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := s.Shutdown(sd); err != nil {
				log.Warn("prazo do encerramento esgotado, fechando à força", "erro", err)
				s.Close()
			}
		}()
	}
	wg.Wait()
	log.Info("encerrado")
	return codigo
}
