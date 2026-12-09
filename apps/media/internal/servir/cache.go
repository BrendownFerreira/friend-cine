package servir

import (
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

var errNaoArquivo = errors.New("servir: não é arquivo regular")

// meta é o que se guarda de um arquivo: os cabeçalhos já formatados (fatias prontas para o mapa) e,
// se for pequeno, o conteúdo e a versão gzip. Imutável depois de criado; revalidar cria outro.
type meta struct {
	tipo              *tipo
	tamanho           int64
	mtime             time.Time // exato, para comparar na revalidação
	segundo           int64     // mtime em segundos Unix, para If-Modified-Since
	etag, lastMod     []string
	tamanhoStr        []string
	pequeno           bool
	dados, gz         []byte
	etagGz, tamanhoGz []string
	validoAte         int64 // UnixNano; depois disso o próximo pedido revalida por stat
}

// custo conta o conteúdo e um tanto fixo pelo metadado (struct, cabeçalhos prontos, chave e entrada do
// mapa: medido perto de 700 bytes), para o teto valer também com muitos pedaços grandes.
func (m *meta) custo() int64 { return int64(len(m.dados)+len(m.gz)) + 768 }

type carga struct {
	feito chan struct{}
	m     *meta
	err   error
}

// cache guarda o meta por caminho relativo. Pedidos simultâneos de um caminho fora do cache
// compartilham uma única carga do disco.
type cache struct {
	raiz          *os.Root
	teto, pequeno int64
	ttl           time.Duration

	mu         sync.RWMutex
	itens      map[string]*meta
	usados     int64
	carregando map[string]*carga
}

func novoCache(raiz *os.Root, teto, pequeno int64, ttl time.Duration) *cache {
	return &cache{raiz: raiz, teto: teto, pequeno: pequeno, ttl: ttl,
		itens: map[string]*meta{}, carregando: map[string]*carga{}}
}

// obter devolve o meta de rel. disco diz se este pedido foi ao disco (falha do cache); quem esperou a
// carga de outro pedido conta como acerto. teto <= 0 desliga o cache: todo pedido vai ao disco.
func (c *cache) obter(rel string, agora int64) (m *meta, disco bool, err error) {
	if c.teto <= 0 {
		m, err = c.carregar(rel, nil, agora)
		return m, true, err
	}
	c.mu.RLock()
	m = c.itens[rel]
	c.mu.RUnlock()
	if m != nil && agora < m.validoAte {
		return m, false, nil
	}

	c.mu.Lock()
	if m = c.itens[rel]; m != nil && agora < m.validoAte {
		c.mu.Unlock()
		return m, false, nil
	}
	if cg := c.carregando[rel]; cg != nil {
		c.mu.Unlock()
		<-cg.feito
		return cg.m, false, cg.err
	}
	cg := &carga{feito: make(chan struct{})}
	c.carregando[rel] = cg
	c.mu.Unlock()

	cg.m, cg.err = c.carregar(rel, m, agora)

	c.mu.Lock()
	delete(c.carregando, rel)
	if velho := c.itens[rel]; velho != nil {
		c.usados -= velho.custo()
		delete(c.itens, rel)
	}
	if cg.err == nil && cg.m.custo() <= c.teto {
		if c.usados+cg.m.custo() > c.teto {
			// shortcut: esvazia tudo ao encher em vez de despejar os mais velhos; trocar por LRU se as
			// métricas mostrarem falhas frequentes com o teto cheio.
			clear(c.itens)
			c.usados = 0
		}
		// rel é um pedaço de r.URL.Path, que traz o token: sem a cópia a chave prenderia o token na memória
		c.itens[strings.Clone(rel)] = cg.m
		c.usados += cg.m.custo()
	}
	c.mu.Unlock()
	close(cg.feito)
	return cg.m, true, cg.err
}

// carregar lê o meta do disco. Com velho, primeiro faz só um stat: se tamanho e data não mudaram,
// reaproveita tudo e só estende a validade.
func (c *cache) carregar(rel string, velho *meta, agora int64) (*meta, error) {
	validoAte := agora + int64(c.ttl)
	if velho != nil {
		fi, err := c.raiz.Stat(rel)
		if err == nil && fi.Mode().IsRegular() && fi.Size() == velho.tamanho && fi.ModTime().Equal(velho.mtime) {
			n := *velho
			n.validoAte = validoAte
			return &n, nil
		}
	}
	f, err := c.raiz.Open(rel)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !fi.Mode().IsRegular() {
		return nil, errNaoArquivo
	}
	m := novoMeta(tipoDe(rel), fi.Size(), fi.ModTime(), validoAte)
	if c.pequeno > 0 && fi.Size() <= c.pequeno {
		dados, err := io.ReadAll(io.LimitReader(f, c.pequeno+1))
		if err != nil {
			return nil, err
		}
		if int64(len(dados)) == fi.Size() { // se mudou durante a leitura, fica como grande
			m.pequeno, m.dados = true, dados
			if m.tipo.gzip {
				m.comprimir()
			}
		}
	}
	return m, nil
}

func novoMeta(t *tipo, tamanho int64, mtime time.Time, validoAte int64) *meta {
	etag := strconv.FormatInt(tamanho, 16) + "-" + strconv.FormatInt(mtime.UnixNano(), 16)
	return &meta{
		tipo: t, tamanho: tamanho, mtime: mtime, segundo: mtime.Unix(), validoAte: validoAte,
		etag:       []string{`"` + etag + `"`},
		lastMod:    []string{mtime.UTC().Format(http.TimeFormat)},
		tamanhoStr: []string{strconv.FormatInt(tamanho, 10)},
	}
}

func (m *meta) comprimir() {
	var b bytes.Buffer
	zw, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
	zw.Write(m.dados)
	zw.Close()
	if b.Len() < len(m.dados) {
		m.gz = b.Bytes()
		m.tamanhoGz = []string{strconv.Itoa(b.Len())}
		m.etagGz = []string{m.etag[0][:len(m.etag[0])-1] + `-gz"`}
	}
}
