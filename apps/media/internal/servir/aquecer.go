package servir

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"path"
	"strings"
)

// tetoAquecer limita quanto uma chamada de Aquecer lê.
const tetoAquecer = 512 << 20

// pedacosPorPasta é quantos pedaços do começo de cada pasta Aquecer adianta.
const pedacosPorPasta = 3

var errPrefixo = errors.New("servir: prefixo inválido")

// Aquecer percorre o prefixo, carrega as playlists no cache e adianta os primeiros pedaços de cada
// pasta para o cache do sistema (readahead no Linux; no resto, lendo e descartando), até 512 MiB.
func (s *Servidor) Aquecer(ctx context.Context, prefixo string) (arquivos int, total int64, err error) {
	base := strings.TrimSuffix(prefixo, "/")
	if !caminhoValido(base) {
		return 0, 0, errPrefixo
	}
	pedacos := map[string]int{}
	err = fs.WalkDir(s.raiz.FS(), base, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if d.IsDir() || !caminhoValido(p) {
			return nil
		}
		switch path.Ext(p) {
		case ".m3u8":
			m, _, err := s.cache.obter(p, s.agora().UnixNano())
			if err != nil || !m.pequeno {
				return nil // playlist acima do teto de pequeno não fica na memória: não conta
			}
			total += m.tamanho
			arquivos++
		case ".m4s", ".ts":
			dir := path.Dir(p)
			if pedacos[dir] >= pedacosPorPasta {
				return nil
			}
			pedacos[dir]++
			n, ok := s.adiantarArquivo(p, tetoAquecer-total)
			if !ok {
				return fs.SkipAll
			}
			total += n
			arquivos++
		}
		if total >= tetoAquecer {
			return fs.SkipAll
		}
		return nil
	})
	return arquivos, total, err
}

// adiantarArquivo traz p para o cache do sistema; ok=false se ele não cabe no que resta do teto.
func (s *Servidor) adiantarArquivo(p string, resta int64) (n int64, ok bool) {
	f, err := s.raiz.Open(p)
	if err != nil {
		return 0, true
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || !fi.Mode().IsRegular() {
		return 0, true
	}
	if fi.Size() > resta {
		return 0, false
	}
	if preler(f, fi.Size()) != nil {
		io.Copy(io.Discard, f)
	}
	return fi.Size(), true
}
