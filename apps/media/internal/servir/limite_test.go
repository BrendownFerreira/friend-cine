package servir

import (
	"io"
	"net"
	"testing"
	"time"
)

func TestLimitarPorIP(t *testing.T) {
	base, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	l := LimitarPorIP(base, 2)
	defer l.Close()
	aceitas := make(chan net.Conn, 10)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				close(aceitas)
				return
			}
			aceitas <- c
		}
	}()
	discar := func() net.Conn {
		c, err := net.Dial("tcp", base.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	receber := func() net.Conn {
		select {
		case c := <-aceitas:
			return c
		case <-time.After(5 * time.Second):
			t.Fatal("conexão não chegou ao Accept")
			return nil
		}
	}
	discar()
	discar()
	s1, s2 := receber(), receber()
	defer s2.Close()
	// o net/http procura ReadFrom e CloseWrite na conexão: sem eles não há sendfile nem fechamento limpo
	if _, ok := s1.(io.ReaderFrom); !ok {
		t.Fatal("a conexão limitada esconde ReadFrom")
	}
	if _, ok := s1.(interface{ CloseWrite() error }); !ok {
		t.Fatal("a conexão limitada esconde CloseWrite")
	}

	terceira := discar()
	terceira.SetReadDeadline(time.Now().Add(5 * time.Second))
	if n, err := terceira.Read(make([]byte, 1)); err == nil || n != 0 {
		t.Fatal("a terceira conexão do mesmo IP devia ser fechada")
	} else if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatal("a terceira conexão ficou aberta")
	}
	select {
	case <-aceitas:
		t.Fatal("a conexão acima do teto chegou ao Accept")
	default:
	}

	s1.Close()
	s1.Close() // fechar duas vezes não pode liberar duas vagas
	discar()
	s3 := receber()
	defer s3.Close()
	quarta := discar()
	quarta.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := quarta.Read(make([]byte, 1)); err == nil {
		t.Fatal("teto voltou a 2 e a quarta devia ser fechada")
	} else if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatal("fechar duas vezes liberou duas vagas")
	}
}
