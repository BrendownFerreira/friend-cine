/** Nome para a tela: o do idioma pedido; senão pt-BR; senão en; senão o primeiro; '' se não há nome. */
export function pickName(names: { lang: string; name: string }[], lang = 'pt-BR'): string {
  for (const l of [lang, 'pt-BR', 'en']) {
    const hit = names.find((n) => n.lang === l);
    if (hit) return hit.name;
  }
  return names[0]?.name ?? '';
}
