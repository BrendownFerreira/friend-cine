# Backlog

O que ficou combinado para depois. Nada aqui está desenhado nem aprovado para construir: cada frente passa
por desenho próprio antes de virar plano. O dono vai refinar processos, fluxos e a estrutura da aplicação
antes de começar a desenhar a frente maior (trabalhadores e separação das peças).

## Trabalhadores distribuídos e separação das peças

Conversa de 2026-12-07. A ideia: qualquer pessoa pode, se quiser, emprestar o próprio computador para
processar a fila, e o projeto passa a rodar em peças que podem ficar juntas ou cada uma numa máquina.

### Peças

- `apps/web`: front (SvelteKit). Quase nada de hardware; pode ser servido estático.
- `apps/api`: API em TypeScript. O dono decidiu manter a stack: o pesado é o FFmpeg, e escalar é rodar
  várias cópias, não reescrever. Cuida de regras, banco, fila e orquestração. Não guarda arquivos.
- `apps/api/worker`: trabalhador em Go, dentro da pasta da API. A API o compila quando sobe numa versão nova
  (guardar por versão, não recompilar a cada partida) e oferece o download no site.
- `apps/media`: servidor de arquivos em Go (escolha do dono, sem passar pelo nginx, para não refazer depois).
  A pasta de dados passa a ser dele. Serve vídeo e imagens com link assinado e recebe os envios dos
  trabalhadores.
- Banco: MariaDB. Pesa memória e disco rápido, e pouco espaço.

| Peça | O que pesa |
|---|---|
| Front | quase nada |
| Banco | memória e SSD |
| API | CPU moderada, memória, rede estável |
| Servidor de arquivos | muito disco e banda de subida |
| Trabalhador padrão | CPU ou placa de vídeo, disco temporário rápido |

### Comunicação

- Quem assiste: navegador → API (catálogo, sala, link assinado) e navegador → servidor de arquivos (vídeo).
  Para quem só assiste nada muda; o player continua em HLS, sem preparação nem download antes.
- Trabalhador → API só para controle, por um domínio próprio dos trabalhadores, configurado no `.env` da
  API. Sem VPN: quem quiser esconder a ponta de entrada ajusta como preferir.
- Trabalhador → servidor de arquivos só para dados, com links assinados de leitura e de escrita que a API
  entrega. O vídeo nunca passa pela API.
- Envios em pedaços retomáveis. Na fase de trechos, o FFmpeg lê o original por HTTP com `Range`, só a parte
  que cabe àquele trabalhador.

### Trabalhador

- O executável traz gravado só o endereço da API. Na apresentação manda o HWID (identidade sem pretensão de
  segurança) e recebe o endereço de trabalho e uma chave de sessão para os pedidos seguintes.
- Termo aceito uma vez, no primeiro uso, e não a cada trabalho.
- Atualiza sozinho: vê que está desatualizado, baixa, se fecha e troca o executável. Log e versões nas
  pastas certas do sistema; o temporário de cada trabalho é apagado ao terminar.
- Bandeja no Windows com ícone, status, pausar e sair. Fácil de desligar e de remover; nada escondido.
- Windows e Linux primeiro; Mac depois (a bandeja exige C no Mac e no Linux, o que complica compilar de fora).
- Tudo que volta é verificado antes de aceitar (ffprobe: duração igual à da fonte, codec, resolução,
  tamanho, só vídeo e áudio). Trabalhador que falha na verificação perde as tarefas.

### Orquestração

- O servidor onde a API roda é o trabalhador zero, ligado ou não por configuração.
- O trabalhador pode fazer qualquer tarefa; quem delega é a API, por pontuação: codificador (NVENC,
  QuickSync, CPU), teste de velocidade, carga livre, disponibilidade, latência e banda, e onde o arquivo
  está (o trabalhador junto do servidor de arquivos não paga transferência).
- Tarefa entregue com aluguel: o trabalhador renova enquanto está vivo; se some, o aluguel vence e a tarefa
  volta para a fila. Um reinício não devolve a tarefa de outra máquina.
- Recomendação documentada, não obrigatória: trabalhador padrão na mesma máquina do servidor de arquivos.
- Topologia livre: tudo junto ou cada peça numa máquina.

### Configuração, scripts e documentação

- Um `.env` por peça (`apps/web`, `apps/api`, `apps/media`), cada um com o seu `.env.example` só com o que
  ela lê; o trabalhador não tem. Valores que precisam bater entre peças (o segredo de assinatura) o
  instalador gera e distribui no modo "tudo junto".
- Scripts de instalação e de serviço por peça; cada peça com a sua documentação; a do repositório principal
  só referencia e dá a visão geral.
- Dividir o `.env` único da produção em um por peça é tarefa própria, com cuidado no servidor.
- Mover a pasta de dados (a `data/integracao` tem links para os filmes reais) é tarefa própria, no mesmo
  disco, nunca efeito colateral de outra.
- Para escalar a API em várias cópias: salas em estado compartilhado (Redis com o adaptador do Socket.io) e
  a fila avisando os trabalhadores por conexão aberta em vez de consulta em ciclo.

### Fases sugeridas

1. Separar configuração, scripts e documentação por peça; servidor de arquivos em Go com link assinado.
2. Protocolo e fila com aluguel na API; trabalhador zero.
3. Trabalhador em Go básico: apresentação, tarefas, verificação, bandeja, atualização.
4. Orquestração por pontuação.
5. Codificação dividida em trechos entre trabalhadores.

## Torrent e legendas soltas

Do que sobrou da [entrega do torrent](features/torrent.md); cada item já tem limite e mitigação escritos lá.

- Idioma da legenda: quando a faixa não tem rótulo, mostrar o idioma, tanto nas legendas ligadas no classify
  quanto nas ligadas pelo editor (hoje o rótulo `.ass`/`.ssa` fica só "(sem estilo)", sem idioma).
- Ampliar a lista de idiomas reconhecidos pelo nome do arquivo (faltam, por exemplo, `ice`, `msa`, `nob`,
  `glg`) e tratar legenda UTF-16 com BOM, que hoje cai em windows-1252.
- Conferir o caminho real (`realpath`) também na entrega do torrent e no move do vídeo do classify, como já
  se faz na leitura e no DELETE das legendas, e ler e apagar pelo caminho real que a conferência devolve.
- Registrar no log quando o DELETE de uma legenda solta pula o `rm` por o caminho real sair da pasta.
- Dar tempo limite ao FFmpeg que converte `.ass`/`.ssa`.
- Recarregar as legendas soltas junto com a lista de torrents, em vez de só ao abrir a página.
- Anúncio por leitor de tela ao ligar uma solta no editor.
- Firewall de saída do servidor para o Transmission não alcançar a rede interna (rastreador ou webseed
  apontado para um endereço interno); hoje fica por conta de quem administra o servidor.
- Reserva de disco também durante o crescimento do envio (hoje só na criação), se a folga de 10 GB não bastar.
- A fila de conversão só olha o livre contra a reserva, não o compromisso dos torrents (decisão do desenho; o
  dono reavalia se um torrent grande ainda não baixado chegar a terminar em falta de espaço).
- `torrents` e `torrent_files` crescem sem limite (as linhas só são dispensadas, nunca apagadas); criar uma
  limpeza das dispensadas quando as tabelas incomodarem.

## Outros itens

- Login, cargos e permissões, e com isso proteger `/media` e o catálogo; convidado que só vê a sala
  (ver `docs/design/2026-12-07-sala-com-senha-design.md`, "Fica para depois").
- Rodar como serviço do Windows (ver o README).
- Banco da produção sem a chave estrangeira `subtitle_tracks_source_id_fkey` (desvio antigo, achado no
  ensaio da migração 0004).
- Dois classify simultâneos da mesma série nova ainda criam dois títulos (atalho comentado em
  `apps/api/src/catalog/incoming.ts`); trava ou índice único se acontecer.
- Adivinhação automática da Entrada pelo nome do torrent ou da pasta (ex.: "Sons of Anarchy 1ª Temporada
  (2008)" com arquivos `01 - Pilot.mp4` saíram todos como filme). Baixa prioridade: o id do IMDb forçado
  cobre quando ela erra (ver `docs/design/2026-12-08-forcar-id-imdb-na-entrada-design.md`).

## Progresso de quem assiste no servidor

Conversa de 2026-12-09. Hoje a posição em que cada pessoa parou fica só no navegador (`localStorage`): a faixa
"Continue assistindo" do Início, o "Continuar" do título e as barras dos cartazes saem daí. Quem começa no
celular não continua na TV, e limpar o navegador apaga o histórico.

O que o dono quer: o servidor saber, por pessoa, qual episódio foi visto e onde ela parou, para a retomada e a
faixa "Continue assistindo" atravessarem aparelhos.

- Depende do login de usuário comum (hoje `/login` é só da administração). Por apelido não serve: apelido não
  tem senha, e quem digitar o apelido de outra pessoa veria e sobrescreveria o progresso dela.
- Forma provável: uma tabela de progresso por conta e vídeo (posição, duração, visto, quando), rotas de ler e
  gravar, e o navegador continuando como reserva para quem não tem conta.
- Ao entrar com a conta pela primeira vez, o progresso do navegador sobe para o servidor (o mais recente
  de cada vídeo vence).
- "Marcar como visto" e "tirar da lista" já existem no navegador e passam a valer na conta.
