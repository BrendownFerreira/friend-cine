package carga

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Config descreve uma rodada do simulador.
type Config struct {
	Base      string // http://127.0.0.1:4100, com /s/<token> se o servidor assina
	Playlist  string // caminho da playlist de mídia relativo à base, ex.: 1/1/video/index.m3u8
	Salas     int    // salas ao mesmo tempo (padrão 1)
	Pessoas   int    // pessoas por sala (padrão 1)
	Pedacos   int    // pedaços por pessoa; 0 = a playlist inteira
	TempoReal bool   // espera a duração de cada pedaço antes do seguinte; senão, no máximo de velocidade

	EntradaPessoas time.Duration // as pessoas de uma sala entram espalhadas neste intervalo
	EntradaSalas   time.Duration // cada sala começa este intervalo depois da anterior

	SaltoPct int // chance (0-100) de, a cada pedaço, saltar para um pedaço aleatório com Range
	Semente  int64

	LentosPct int // fatia das pessoas que lê devagar (0-100)
	LentoKBs  int // velocidade de leitura delas, KiB/s (padrão 256)

	Limite time.Duration // para a rodada depois disto (0 = sem limite)

	// BasePessoa, se não for nil, dá a base de cada pessoa (por exemplo, um token por pessoa, para medir o
	// cache de tokens frio). Recebe o índice global da pessoa, de 0 a salas*pessoas-1.
	BasePessoa func(idx int) string
}

const tetoAtrasoCliente = 50 * time.Millisecond

// Rodar executa a simulação e devolve o relatório.
func Rodar(ctx context.Context, cfg Config) (*Relatorio, error) {
	if cfg.Salas <= 0 {
		cfg.Salas = 1
	}
	if cfg.Pessoas <= 0 {
		cfg.Pessoas = 1
	}
	if cfg.LentoKBs <= 0 {
		cfg.LentoKBs = 256
	}
	base := strings.TrimRight(cfg.Base, "/")
	if base == "" || cfg.Playlist == "" {
		return nil, errors.New("base e playlist são obrigatórias")
	}
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Hostname() != "127.0.0.1" {
		return nil, errors.New("base tem de ser http://127.0.0.1:<porta>")
	}
	hostBase := u.Host
	total := cfg.Salas * cfg.Pessoas
	cli := &http.Client{Transport: &http.Transport{
		MaxIdleConnsPerHost: total, MaxIdleConns: total, DisableCompression: true,
		IdleConnTimeout: time.Minute, ResponseHeaderTimeout: 30 * time.Second, DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
	}}
	// não segue redirecionamento para outro host: a carga fica no endereço dado
	cli.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
		if r.URL.Host != hostBase {
			return errors.New("redirecionamento para outro host")
		}
		return nil
	}
	defer cli.CloseIdleConnections()

	if cfg.Limite > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, cfg.Limite)
		defer cancel()
	}

	// A playlist é baixada uma vez antes de medir só para conhecer pedaços e durações;
	// cada pessoa baixa a sua de novo, já medida.
	pl, err := lerPlaylist(ctx, cli, base, cfg.Playlist)
	if err != nil {
		return nil, fmt.Errorf("playlist inicial em %s: %s", semToken(base), semToken(err.Error()))
	}
	n := len(pl.pedacos)
	if cfg.Pedacos > 0 && cfg.Pedacos < n {
		n = cfg.Pedacos
	}

	// Sonda de saturação do cliente: se dormir 10 ms atrasa muito, o cliente não dá conta.
	var atrasoMax, atrasoSoma, atrasoN, atrasoAlto atomic.Int64
	paraSonda := make(chan struct{})
	sondaFim := make(chan struct{})
	go func() {
		defer close(sondaFim)
		for {
			t := time.Now()
			select {
			case <-paraSonda:
				return
			case <-time.After(10 * time.Millisecond):
			}
			d := time.Since(t) - 10*time.Millisecond
			if d < 0 {
				d = 0
			}
			atrasoSoma.Add(int64(d))
			atrasoN.Add(1)
			if d > tetoAtrasoCliente {
				atrasoAlto.Add(1)
			}
			for {
				m := atrasoMax.Load()
				if int64(d) <= m || atrasoMax.CompareAndSwap(m, int64(d)) {
					break
				}
			}
		}
	}()

	amostras := make([]*Amostras, total)
	var wg sync.WaitGroup
	inicio := time.Now()
	for s := 0; s < cfg.Salas; s++ {
		for p := 0; p < cfg.Pessoas; p++ {
			idx := s*cfg.Pessoas + p
			a := new(Amostras)
			amostras[idx] = a
			rng := rand.New(rand.NewPCG(uint64(cfg.Semente), uint64(idx)))
			entra := time.Duration(s) * cfg.EntradaSalas
			if cfg.Pessoas > 1 {
				entra += cfg.EntradaPessoas * time.Duration(p) / time.Duration(cfg.Pessoas)
			}
			lento := rng.IntN(100) < cfg.LentosPct
			bp := base
			if cfg.BasePessoa != nil {
				bp = strings.TrimRight(cfg.BasePessoa(idx), "/")
			}
			wg.Add(1)
			go func() {
				defer wg.Done()
				pessoa{cfg: cfg, cli: cli, base: bp, pl: pl, n: n, a: a, rng: rng, lento: lento}.assistir(ctx, entra)
			}()
		}
	}
	wg.Wait()
	dur := time.Since(inicio)
	close(paraSonda)
	<-sondaFim

	todas := amostras[0]
	for _, a := range amostras[1:] {
		todas.Juntar(a)
	}
	r := todas.Resumir(dur)
	mediaAtraso := time.Duration(0)
	if k := atrasoN.Load(); k > 0 {
		mediaAtraso = time.Duration(atrasoSoma.Load() / k)
	}
	// satura se ao menos 1% dos ciclos da sonda atrasou mais que o teto (a média da rodada inteira diluiria uma rajada)
	if k := atrasoN.Load(); k > 0 && atrasoAlto.Load()*100 >= k {
		r.ClienteSaturado = true
		r.AvisoSaturacao = fmt.Sprintf("o cliente saturou (atraso do agendador: média %v, máximo %v); as latências medidas incluem a espera do próprio cliente. Reduza as pessoas ou rode de outra máquina.",
			mediaAtraso.Round(time.Microsecond), time.Duration(atrasoMax.Load()).Round(time.Millisecond))
	}
	r.Cenario = map[string]any{
		"base": semToken(base), "playlist": cfg.Playlist, "salas": cfg.Salas, "pessoas_por_sala": cfg.Pessoas,
		"pedacos_por_pessoa": n, "tempo_real": cfg.TempoReal, "salto_pct": cfg.SaltoPct,
		"lentos_pct": cfg.LentosPct, "entrada_pessoas": cfg.EntradaPessoas.String(),
		"entrada_salas": cfg.EntradaSalas.String(), "atraso_cliente_medio": mediaAtraso.String(),
		"atraso_cliente_max": time.Duration(atrasoMax.Load()).String(),
	}
	return &r, nil
}

type lista struct {
	dir     string
	init    string   // caminho do #EXT-X-MAP, se houver
	pedacos []string // caminhos completos relativos à base
	durSeg  []float64
}

func lerPlaylist(ctx context.Context, cli *http.Client, base, caminho string) (*lista, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", base+"/"+caminho, nil)
	if err != nil {
		return nil, err
	}
	resp, err := cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	corpo, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}
	return parsePlaylist(string(corpo), path.Dir(caminho)), nil
}

func parsePlaylist(txt, dir string) *lista {
	pl := &lista{dir: dir}
	dur := 6.0
	for _, l := range strings.Split(txt, "\n") {
		l = strings.TrimSpace(l)
		switch {
		case l == "":
		case strings.HasPrefix(l, "#EXT-X-MAP:"):
			if i := strings.Index(l, `URI="`); i >= 0 {
				u := l[i+5:]
				if j := strings.IndexByte(u, '"'); j >= 0 {
					pl.init = path.Join(dir, u[:j])
				}
			}
		case strings.HasPrefix(l, "#EXTINF:"):
			v, _, _ := strings.Cut(l[8:], ",")
			if f, err := strconv.ParseFloat(v, 64); err == nil {
				dur = f
			}
		case l[0] == '#':
		default:
			pl.pedacos = append(pl.pedacos, path.Join(dir, l))
			pl.durSeg = append(pl.durSeg, dur)
		}
	}
	return pl
}

type pessoa struct {
	cfg   Config
	cli   *http.Client
	base  string
	pl    *lista
	n     int
	a     *Amostras
	rng   *rand.Rand
	lento bool
}

func (p pessoa) assistir(ctx context.Context, entra time.Duration) {
	if !dormir(ctx, entra) {
		return
	}
	buf := make([]byte, 32<<10)
	t0 := time.Now()
	p.pedir(ctx, buf, p.cfg.Playlist, "")
	if p.pl.init != "" {
		p.pedir(ctx, buf, p.pl.init, "")
	}
	var alvo time.Duration
	for i := 0; i < p.n && ctx.Err() == nil; i++ {
		rng := ""
		j := i
		if p.cfg.SaltoPct > 0 && p.rng.IntN(100) < p.cfg.SaltoPct {
			j = p.rng.IntN(p.n)
			rng = "bytes=" + strconv.Itoa(p.rng.IntN(1024)) + "-"
			i = j
		}
		p.pedir(ctx, buf, p.pl.pedacos[j], rng)
		if p.cfg.TempoReal {
			// agenda pelo relógio absoluto: um pedaço lento não empurra os seguintes
			alvo += time.Duration(p.pl.durSeg[j] * float64(time.Second))
			if !dormir(ctx, time.Until(t0.Add(alvo))) {
				return
			}
		}
	}
}

func dormir(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// pedir faz um GET, mede até o primeiro byte do corpo e descarta o resto sem alocar.
func (p pessoa) pedir(ctx context.Context, buf []byte, caminho, rng string) {
	req, err := http.NewRequestWithContext(ctx, "GET", p.base+"/"+caminho, nil)
	if err != nil {
		p.a.Registrar(0, 0, 0, 0, true)
		return
	}
	if rng != "" {
		req.Header.Set("Range", rng)
	}
	ini := time.Now()
	resp, err := p.cli.Do(req)
	if err != nil {
		if ctx.Err() == nil {
			p.a.Registrar(0, time.Since(ini), 0, 0, true)
		}
		return
	}
	defer resp.Body.Close()
	n, err := resp.Body.Read(buf[:1])
	ttfb := time.Since(ini)
	bytes := int64(n)
	if err == nil {
		var m int64
		if p.lento {
			m, err = lerLento(ctx, resp.Body, buf, p.cfg.LentoKBs<<10)
		} else {
			m, err = io.CopyBuffer(io.Discard, resp.Body, buf)
		}
		bytes += m
	}
	if err != nil && err != io.EOF {
		if ctx.Err() == nil {
			p.a.Registrar(ttfb, time.Since(ini), bytes, 0, true)
		}
		return
	}
	p.a.Registrar(ttfb, time.Since(ini), bytes, resp.StatusCode, false)
}

// lerLento lê no máximo bps bytes por segundo, para simular uma conexão fraca.
func lerLento(ctx context.Context, r io.Reader, buf []byte, bps int) (int64, error) {
	var total int64
	ini := time.Now()
	for {
		n, err := r.Read(buf[:min(len(buf), 8<<10)])
		total += int64(n)
		if err != nil {
			return total, err
		}
		espera := time.Duration(float64(total)/float64(bps)*float64(time.Second)) - time.Since(ini)
		if !dormir(ctx, espera) {
			return total, ctx.Err()
		}
	}
}

// semToken troca o token de /s/<token> por <oculto>: o relatório vai para arquivos e terminais.
func semToken(base string) string {
	if i := strings.Index(base, "/s/"); i >= 0 {
		return base[:i] + "/s/<oculto>"
	}
	return base
}
