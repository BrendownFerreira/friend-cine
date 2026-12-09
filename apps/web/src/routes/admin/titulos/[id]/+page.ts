// id inválido na URL não derruba a rota: a página mostra "Título não encontrado".
export const load = ({ params }: { params: { id: string } }) => ({ id: /^[1-9]\d*$/.test(params.id) ? Number(params.id) : null });
