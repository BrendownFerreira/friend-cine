// id inválido na URL não derruba a rota: a página mostra "Coleção não encontrada".
export const load = ({ params }: { params: { id: string } }) => ({ id: /^[1-9]\d*$/.test(params.id) ? Number(params.id) : null });
