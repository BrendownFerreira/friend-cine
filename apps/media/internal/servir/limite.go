package servir

import (
	"io"
	"net"
	"net/netip"
	"sync"
)

// LimitarPorIP fecha, logo ao aceitar, toda conexão de um IP que já tem max abertas. max <= 0 devolve
// l sem limite.
func LimitarPorIP(l net.Listener, max int) net.Listener {
	if max <= 0 {
		return l
	}
	return &limitador{Listener: l, max: max, abertas: map[netip.Addr]int{}}
}

type limitador struct {
	net.Listener
	max     int
	mu      sync.Mutex
	abertas map[netip.Addr]int
}

func (l *limitador) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		ta, ok := c.RemoteAddr().(*net.TCPAddr)
		if !ok {
			return c, nil
		}
		ip := ta.AddrPort().Addr().Unmap()
		l.mu.Lock()
		if l.abertas[ip] >= l.max {
			l.mu.Unlock()
			c.Close()
			continue
		}
		l.abertas[ip]++
		l.mu.Unlock()
		return &conexao{Conn: c, l: l, ip: ip}, nil
	}
}

func (l *limitador) liberar(ip netip.Addr) {
	l.mu.Lock()
	if l.abertas[ip]--; l.abertas[ip] <= 0 {
		delete(l.abertas, ip)
	}
	l.mu.Unlock()
}

// conexao devolve a vaga ao fechar (uma vez só). Repassa ReadFrom e CloseWrite da *net.TCPConn: o
// net/http procura os dois na conexão, e sem ReadFrom o envio do kernel (sendfile) se perde.
type conexao struct {
	net.Conn
	l    *limitador
	ip   netip.Addr
	once sync.Once
}

func (c *conexao) Close() error {
	err := c.Conn.Close()
	c.once.Do(func() { c.l.liberar(c.ip) })
	return err
}

func (c *conexao) ReadFrom(r io.Reader) (int64, error) {
	if rf, ok := c.Conn.(io.ReaderFrom); ok {
		return rf.ReadFrom(r)
	}
	return io.Copy(soEscrita{c.Conn}, r)
}

func (c *conexao) CloseWrite() error {
	if cw, ok := c.Conn.(interface{ CloseWrite() error }); ok {
		return cw.CloseWrite()
	}
	return nil
}
