import { PERMISSIONS, type Permission } from '@friend-cine/shared';

/** Nome e uma frase em português para cada permissão: é o que a tela de Cargos mostra no lugar da chave. */
export const PERMISSION_INFO: Record<Permission, { label: string; text: string }> = {
  'catalog.write': { label: 'Catálogo', text: 'Editar e apagar títulos, vídeos e fontes, e atualizar os dados vindos do TMDB.' },
  'media.manage': { label: 'Mídia', text: 'Enviar arquivos de vídeo, trocar a original e cuidar das versões e das legendas.' },
  'collections.manage': { label: 'Coleções', text: 'Criar, editar, ordenar e apagar coleções.' },
  'classification.manage': { label: 'Classificação', text: 'Criar, editar e apagar categorias, gêneros e tags.' },
  'incoming.manage': { label: 'Entrada', text: 'Classificar, descartar e enviar os arquivos que chegam à Entrada.' },
  'torrent.manage': { label: 'Torrents', text: 'Adicionar, acompanhar e remover downloads por torrent.' },
  'queue.manage': { label: 'Fila', text: 'Acompanhar a fila de conversões e cancelar ou repetir tarefas.' },
  'activity.read': { label: 'Atividade', text: 'Ver o histórico de quem mudou o quê na administração.' },
  'server.read': { label: 'Servidor', text: 'Ver a saúde do servidor, o disco e a documentação da API.' },
  'accounts.manage': { label: 'Contas e cargos', text: 'Criar contas e cargos, desligar contas e encerrar sessões.' },
  'settings.manage': { label: 'Configuração', text: 'Alterar as configurações e rodar as ações de manutenção.' },
  'invites.manage': { label: 'Convites', text: 'Convidar pessoas por e-mail para o cargo Usuário (outro cargo pede também Contas e cargos) e revogar convites.' },
};

/** Os grupos da tela de Cargos; juntos cobrem cada permissão uma vez. */
export const PERMISSION_GROUPS: { title: string; items: Permission[] }[] = [
  { title: 'Catálogo', items: ['catalog.write', 'media.manage', 'collections.manage', 'classification.manage'] },
  { title: 'Entrada e fila', items: ['incoming.manage', 'torrent.manage', 'queue.manage'] },
  { title: 'Servidor e contas', items: ['activity.read', 'server.read', 'accounts.manage', 'invites.manage', 'settings.manage'] },
];

/** "Catálogo, Mídia e Fila"; todas viram "Todas as permissões" e nenhuma, "Nenhuma permissão". */
export function permissionSummary(list: readonly Permission[]): string {
  if (list.length === 0) return 'Nenhuma permissão';
  if (PERMISSIONS.every((p) => list.includes(p))) return 'Todas as permissões';
  const names = PERMISSIONS.filter((p) => list.includes(p)).map((p) => PERMISSION_INFO[p].label);
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
}
