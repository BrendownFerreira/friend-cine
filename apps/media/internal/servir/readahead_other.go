//go:build !(linux && (amd64 || arm64))

package servir

import (
	"errors"
	"os"
)

const temReadahead = false

func preler(*os.File, int64) error { return errors.ErrUnsupported }
