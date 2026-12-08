//go:build linux && (amd64 || arm64)

package servir

import (
	"os"
	"syscall"
)

const temReadahead = true

// preler pede readahead(2) dos primeiros n bytes de f: o kernel traz para o cache de páginas e a
// chamada volta sem esperar o disco terminar.
func preler(f *os.File, n int64) error {
	sc, err := f.SyscallConn()
	if err != nil {
		return err
	}
	var errno syscall.Errno
	if err := sc.Control(func(fd uintptr) {
		_, _, errno = syscall.Syscall(syscall.SYS_READAHEAD, fd, 0, uintptr(n))
	}); err != nil {
		return err
	}
	if errno != 0 {
		return errno
	}
	return nil
}
