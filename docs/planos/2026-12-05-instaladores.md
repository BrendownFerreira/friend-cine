# Plano — instaladores e iniciadores

Base: desenho §3 (restrições). Escopo: só scripts e configuração da raiz; `apps/`, `packages/` e `legacy/` ficam intactos.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `scripts/windows/comum.ps1` | Funções partilhadas (PATH, versão do Node, comandos) |
| `scripts/windows/instalar.ps1` / `.bat` | Instala Node e FFmpeg com `winget`, cria `.env`, `npm ci`, build |
| `scripts/windows/iniciar.ps1` / `.bat` | Garante o build e roda `npm start` |
| `scripts/unix/comum.sh` | Funções partilhadas dos `.sh` |
| `instalar.sh` / `iniciar.sh` | O mesmo para Linux e macOS |
| `scripts/testar-instaladores.sh` | Sintaxe e simulação dos `.sh` com comandos falsos |
| `.env.example` | Só as variáveis do app novo |

## Decisões

- **`.env`**: o servidor não lê o arquivo sozinho; `npm start` passa a usar `node --env-file-if-exists=.env`. Variável já definida no ambiente tem prioridade.
- **Node no Linux**: apt e dnf costumam trazer versão antiga. Em vez de rodar script de terceiro como root, o instalador baixa o pacote oficial de nodejs.org (linha 24), confere o SHA-256 e extrai em `~/.local/share/friend-cine/node`.
- **FFmpeg no Linux**: pacote da distro (apt/dnf/pacman). Depois confere `libx264` e os codificadores de hardware e explica como obter um build completo.
- **macOS**: `brew install node@24 ffmpeg`. Sem Homebrew, oferece o instalador oficial.
- **Confirmação**: nada é instalado sem "s". `-DryRun` / `--dry-run` só mostra os comandos.
- **Ctrl+C no Windows**: `iniciar.bat` abre o PowerShell em janela própria e sai, para o `cmd` não perguntar se deve finalizar o arquivo em lotes.
- **Rede**: nada de túnel; firewall só é lembrado, nunca alterado.

## Integração

Copiar `scripts/windows/instalar.bat` e `iniciar.bat` para a raiz (substituem os que repassam para `legacy/`). Os dois funcionam nos dois lugares.

## Verificação

- `.ps1`: análise sintática e `-DryRun` no Windows, com e sem Node/FFmpeg no `PATH`.
- `.sh`: `bash scripts/testar-instaladores.sh`.
- Falta, em máquina limpa: instalação real nos três sistemas.
