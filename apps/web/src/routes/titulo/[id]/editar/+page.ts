import { redirect } from '@sveltejs/kit';

// endereço antigo do editor, que agora mora no /admin
export const load = ({ params, url }: { params: { id: string }; url: URL }) => redirect(307, `/admin/titulos/${encodeURIComponent(params.id)}${url.search}`);
