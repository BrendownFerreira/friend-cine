import { redirect } from '@sveltejs/kit';

// endereço antigo da tela, que agora mora no /admin; a query string (filtros) vai junto
export const load = ({ url }: { url: URL }) => redirect(307, `/admin/classificacao${url.search}`);
