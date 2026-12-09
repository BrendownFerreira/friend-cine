package controle

import (
	"syscall"
	"unsafe"
)

var getDiskFreeSpaceEx = syscall.NewLazyDLL("kernel32.dll").NewProc("GetDiskFreeSpaceExW")

// EspacoLivre devolve os bytes livres para o usuário do processo na unidade de dir.
func EspacoLivre(dir string) (uint64, error) {
	p, err := syscall.UTF16PtrFromString(dir)
	if err != nil {
		return 0, err
	}
	var livre, total, livreTotal uint64
	r, _, err := getDiskFreeSpaceEx.Call(uintptr(unsafe.Pointer(p)),
		uintptr(unsafe.Pointer(&livre)), uintptr(unsafe.Pointer(&total)), uintptr(unsafe.Pointer(&livreTotal)))
	if r == 0 {
		return 0, err
	}
	return livre, nil
}
