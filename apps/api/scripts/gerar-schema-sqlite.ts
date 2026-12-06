import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FONTE = fileURLToPath(new URL('../prisma/schema.prisma', import.meta.url));
export const DERIVADO = fileURLToPath(new URL('../prisma/sqlite/schema.prisma', import.meta.url));

/** Esquema MySQL (fonte) → esquema SQLite: troca o provider e a saída do cliente e tira os tipos nativos `@db.*`. */
export function derivarSchemaSqlite(fonte: string): string {
  const corpo = fonte
    .replace(/\r\n/g, '\n')
    .replace(/provider\s*=\s*"mysql"/, 'provider = "sqlite"')
    .replace(/(output\s*=\s*)"\.\.\/src\/generated\/mysql"/, '$1"../../src/generated/sqlite"')
    .replace(/[ \t]*@db\.\w+(\([^)]*\))?/g, '');
  return '// gerado por npm run db:gerar, não edite: a fonte é prisma/schema.prisma\n\n' + corpo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(DERIVADO, derivarSchemaSqlite(readFileSync(FONTE, 'utf8')));
  console.log(`Esquema do SQLite gravado em ${DERIVADO}`);
}
