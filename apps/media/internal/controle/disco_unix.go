//go:build unix

package controle

import "syscall"

// EspacoLivre devolve os bytes livres para quem não é root na partição de dir.
func EspacoLivre(dir string) (uint64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err != nil {
		return 0, err
	}
	// Os tipos de Bavail e Bsize variam entre sistemas.
	return uint64(st.Bavail) * uint64(st.Bsize), nil
}
