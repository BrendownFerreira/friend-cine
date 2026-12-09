# Progresso de quem assiste, na conta

Segunda frente do ramo `dev/plataforma`. Estado: aprovado pelo dono em 2026-12-09.
Vem de `docs/backlog.md` ("Progresso de quem assiste no servidor") e se apoia nas contas da frente anterior
(`docs/design/2026-12-09-contas-convite-e-login-obrigatorio-design.md`).

## Por quê

A posição em que cada pessoa parou fica só no navegador. Quem começa no celular não continua na TV, limpar o
navegador apaga tudo, e duas pessoas no mesmo navegador dividem o mesmo histórico. Agora que todo mundo
entra com conta, o progresso passa a ser da conta.

## Objetivos

- O que a pessoa assistiu, e onde parou, acompanha a conta em qualquer aparelho.
- A faixa "Continue assistindo", o "Continuar" do título, as barras dos cartazes, "Marcar como visto",
  "Marcar como não visto" e "Tirar da lista" valem na conta.
- O progresso que já está no navegador sobe para a conta, sem a pessoa fazer nada.
- Duas contas no mesmo navegador não se misturam.
- Assistir continua respondendo na hora, e uma queda de rede não perde a posição.

## Fora desta frente

- Histórico de tudo que foi visto, estatística, "visto por fulano".
- Progresso compartilhado da sala (a sala já sincroniza a posição ao vivo; isto é a posição de cada pessoa).
- A lista de "continuar" calculada no servidor (ver "Caminhos").
- Perfis dentro de uma conta.

## O que faria desta frente um fracasso

- A posição voltar para trás: um aparelho com dado velho apagar o que outro aparelho gravou depois.
- Uma conta ver ou mudar o progresso de outra.
- A tela de assistir travar ou perder a posição por causa da rede.
- O progresso de quem usou o navegador antes ir parar na conta errada sem ninguém perceber.

## Caminhos considerados

1. **O navegador como cópia local, sincronizada com a conta (escolhido).** As telas continuam lendo do
   navegador, como hoje, na hora e sem esperar a rede. O que muda: cada gravação também vai para o servidor,
   e ao abrir o site o que está na conta desce para o navegador. Quase nenhuma tela muda.
2. **O servidor como única fonte.** Cada cartaz, cada barra e o botão "Continuar" passariam a esperar um
   pedido. Todas as leituras de hoje são imediatas e teriam de virar assíncronas; e assistir sem rede
   perderia a posição.
3. **O servidor monta a faixa "Continue assistindo".** Resolve o limite de a faixa só enxergar os 200
   títulos mais novos, mas repete no servidor a regra de "qual é o próximo episódio", que hoje vive na web.
   Fica para depois, por cima do caminho 1, se o catálogo crescer.

## Como funciona

### No servidor

- Tabela `watch_progress`: conta, vídeo (playable), título, posição, duração, visto, e quando mudou. Uma linha
  por conta e vídeo. Apagar a conta ou o vídeo apaga as linhas.
- Tabela `watch_hidden`: conta, título e quando foi tirado da lista. Uma linha por conta e título.
- `GET /api/v1/progress`: tudo da conta da sessão (as duas listas).
- `PUT /api/v1/progress`: recebe um lote de itens e de "tirados da lista". Para cada um vale **o mais
  recente**: o servidor só grava se o "quando mudou" que chegou é mais novo que o que ele tem. Devolve o
  estado final do que foi mandado, para o navegador se corrigir.
- As duas rotas pedem só sessão, e só enxergam a conta da sessão: não há id de conta no pedido.
- O "quando mudou" vem do relógio do aparelho, porque é ele que sabe quando a pessoa assistiu sem rede. O
  servidor não aceita data no futuro (corta para a hora dele).
- Lote com teto de tamanho; vídeo que não existe mais é ignorado, sem erro.

### No navegador

- As chaves do `localStorage` passam a levar o id da conta. Trocar de conta no mesmo navegador troca de
  histórico.
- **Ao abrir o site com sessão:** pede o progresso da conta e junta com o que está no navegador, item a
  item, valendo o mais recente. O que o navegador tinha de mais novo sobe no mesmo passo.
- **Ao gravar** (a cada 5 segundos assistindo, na pausa, ao sair, e nas ações de visto, não visto e tirar da
  lista): grava no navegador como hoje e põe o item numa fila de envio. A fila sai em lote, com um pequeno
  atraso para juntar gravações seguidas, e ao sair da página. Sem rede, a fila fica guardada e sai depois.
- **"Marcar como não visto"** deixa de apagar o registro: vira posição zero com a data de agora. Apagar não
  atravessa aparelhos (o outro aparelho mandaria o registro velho de volta); uma gravação mais nova, sim.
  "Desfazer" é outra gravação, mais nova ainda.
- **Outra aba ou outro aparelho:** o que foi gravado lá aparece aqui na próxima vez que o site abre ou
  volta a ficar visível.

### O progresso que já está no navegador

O que existe hoje no navegador, sem dono, vai para **a primeira conta que entrar nele**, e deixa de ser
"sem dono". É o que o backlog já previa. Custo: num aparelho compartilhado (a TV da sala), o histórico
antigo fica com quem entrar primeiro. Não há como saber de quem era.

## Etapas (viram o plano)

1. API: as duas tabelas (migração `0012`, nos dois bancos), as duas rotas e a regra do mais recente.
2. Web: chaves por conta, a junção ao abrir, a fila de envio, "não visto" como gravação, e a adoção do
   progresso sem dono.
3. Simulado, documentação e conferência com dois navegadores na mesma conta.

## Fica para quem constrói

- Nomes das rotas, dos esquemas e das colunas.
- O atraso da fila e o teto do lote.
- Como guardar a fila pendente no navegador.

## Limites que continuam

- A faixa "Continue assistindo" ainda só enxerga os 200 títulos mais novos que o Início carrega.
- Dois aparelhos assistindo ao mesmo vídeo ao mesmo tempo: fica a posição de quem gravou por último.
- Relógio do aparelho muito errado para trás faz as gravações dele perderem para as dos outros.
