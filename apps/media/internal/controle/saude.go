package controle

import (
	"net/http"
	"time"
)

type respostaSaude struct {
	Versao         string   `json:"versao"`
	NoArSegundos   int64    `json:"no_ar_segundos"`
	Arranque       string   `json:"arranque"` // id aleatório do processo; muda a cada reinício
	DiscoLivre     *uint64  `json:"disco_livre_bytes"` // null quando o sistema não respondeu
	MidiaAcessivel bool     `json:"midia_acessivel"`
	Chaves         []string `json:"chaves"`
}

func (s *servidor) saude(w http.ResponseWriter, r *http.Request) {
	resp := respostaSaude{
		Versao:         s.Versao,
		NoArSegundos:   int64(time.Since(s.Inicio) / time.Second),
		Arranque:       s.arranque,
		MidiaAcessivel: midiaAcessivel(s.DirMidia),
		Chaves:         s.Conferidor.IDsChaves(),
	}
	if livre, err := EspacoLivre(s.DirMidia); err == nil {
		resp.DiscoLivre = &livre
	} else {
		s.Log.Warn("controle: espaço livre", "erro", err)
	}
	escreverJSON(w, resp)
}
