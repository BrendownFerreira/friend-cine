import { existsSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { fold } from '../catalog/titles.js';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { Prisma } from '../generated/mysql/client.js';
import type { Db } from './index.js';

type Linha = Record<string, unknown>;
type Delegate = { createMany(a: { data: Linha[] }): Promise<unknown>; count(): Promise<number> };

// ordem das chaves estrangeiras: pais antes dos filhos, fontes antes das versões (gatilho do mesmo playable)
const TABELAS = [
  ['titles', 'title'], ['title_genres', 'titleGenre'], ['seasons', 'season'], ['episodes', 'episode'],
  ['playables', 'playable'], ['sources', 'source'], ['versions', 'version'], ['audio_tracks', 'audioTrack'],
  ['subtitle_tracks', 'subtitleTrack'], ['jobs', 'job'], ['activity', 'activity'],
] as const;
const JSONS = new Set(['probe', 'payload', 'before', 'after']);
const LOTE = 500;

export type Contagens = Record<string, { origem: number; destino: number }>;

const camel = (k: string) => k.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

/** Linha do SQLite antigo → dados do Prisma: datas ISO viram Date, JSON em texto vira objeto, tamanho vira BigInt. */
function converter(tabela: string, linha: Linha): Linha {
  const out: Linha = {};
  for (const [k, v] of Object.entries(linha)) {
    try {
      if (v !== null && (k === 'at' || k.endsWith('_at'))) {
        const d = new Date(v as string);
        if (Number.isNaN(d.getTime())) throw new Error(`data inválida "${String(v)}"`);
        out[camel(k)] = d;
      } else if (JSONS.has(k)) out[camel(k)] = v === null ? Prisma.DbNull : (JSON.parse(v as string) ?? Prisma.DbNull);
      else if (k === 'size') out[camel(k)] = BigInt(v as number);
      else out[camel(k)] = v;
    } catch (err) {
      throw new Error(`Cópia: ${tabela} id ${String(linha.id)}, coluna ${k}: ${(err as Error).message}`, { cause: err });
    }
  }
  return out;
}

/** Linhas convertidas de uma tabela do antigo; gêneros saem da coluna JSON de `titles`. */
function lerTabela(antigo: Database.Database, tabela: string): Linha[] {
  if (tabela === 'title_genres')
    return antigo.prepare('SELECT id, genres FROM titles ORDER BY id').all().flatMap((r) => {
      const { id, genres } = r as { id: number; genres: string };
      const nomes = JSON.parse(genres) as unknown;
      if (!Array.isArray(nomes)) throw new Error(`Cópia: titles id ${id}, coluna genres não é uma lista`);
      return nomes.map((name, position) => ({ titleId: id, position, name: String(name) }));
    });
  return antigo.prepare(`SELECT * FROM "${tabela}" ORDER BY id`).all().map((r) => {
    const linha = converter(tabela, r as Linha);
    if (tabela === 'titles') {
      delete linha.genres;
      linha.nameFold = fold(linha.name as string);
      linha.originalNameFold = linha.originalName ? fold(linha.originalName as string) : null;
    }
    return linha;
  });
}

const delegate = (db: Db | Prisma.TransactionClient, modelo: string) => (db as unknown as Record<string, Delegate>)[modelo]!;

/** Linhas por tabela do banco novo, menos `incoming_files` (o scanner a refaz). */
async function contarDestino(db: Db | Prisma.TransactionClient): Promise<number> {
  let total = 0;
  for (const [, modelo] of TABELAS) total += await delegate(db, modelo).count();
  return total;
}

/**
 * Copia o SQLite antigo (aberto só para leitura) para o banco novo, numa transação só e com os mesmos ids.
 * Recusa se o destino tem linhas em qualquer tabela menos `incoming_files`, que não é copiada e fica vazia.
 */
export async function copiarSqliteAntigo(origem: string, db: Db): Promise<Contagens> {
  const antigo = new Database(origem, { readonly: true, fileMustExist: true });
  let contagens: Contagens;
  try {
    contagens = await db.$transaction(
      async (tx) => {
        // no SQLite uma consulta fora do `tx` esperaria o fim da transação: aqui dentro, só `tx`
        if ((await contarDestino(tx)) > 0)
          throw new AppError('CONFLICT', 'O banco de destino já tem dados; a cópia só roda num banco vazio', 409);
        await tx.incomingFile.deleteMany();
        const c: Contagens = {};
        for (const [tabela, modelo] of TABELAS) {
          const linhas = lerTabela(antigo, tabela);
          for (let i = 0; i < linhas.length; i += LOTE) await delegate(tx, modelo).createMany({ data: linhas.slice(i, i + LOTE) });
          c[tabela] = { origem: linhas.length, destino: await delegate(tx, modelo).count() };
          if (c[tabela].origem !== c[tabela].destino)
            throw new Error(`Cópia: ${tabela} tem ${c[tabela].origem} linhas na origem e ${c[tabela].destino} no destino`);
        }
        return c;
      },
      { timeout: 10 * 60_000, maxWait: 10_000 },
    );
  } finally {
    antigo.close();
  }
  if ((db as unknown as { _activeProvider: string })._activeProvider === 'mysql') {
    // depois do commit: ALTER TABLE faz commit implícito no MariaDB
    for (const [tabela] of TABELAS) {
      const [m] = await db.$queryRawUnsafe<{ m: number | null }[]>(`SELECT MAX(id) AS m FROM \`${tabela}\``);
      if (m?.m != null) await db.$executeRawUnsafe(`ALTER TABLE \`${tabela}\` AUTO_INCREMENT = ${Number(m.m) + 1}`);
    }
  }
  return contagens;
}

/** Tabela de contagens para o terminal. */
export const formatarContagens = (c: Contagens): string =>
  Object.entries(c).map(([t, { origem, destino }]) => `  ${t.padEnd(16)} origem ${origem}  destino ${destino}`).join('\n');

/**
 * Na partida: se `DATA_DIR/friend-cine.db` existe e o banco novo está vazio, copia (SQLite) ou só avisa (MySQL,
 * onde a cópia é pelo `npm run db:copiar`). Devolve as contagens quando copiou.
 */
export async function copiaNaPartida(config: Config, db: Db, log: Pick<Console, 'log' | 'warn'> = console): Promise<Contagens | null> {
  const antigo = path.join(config.DATA_DIR, 'friend-cine.db');
  if (!existsSync(antigo) || (await contarDestino(db)) > 0) return null;
  if (config.DB_DRIVER === 'mysql') {
    log.warn(`Há um banco antigo em ${antigo} e o MySQL está vazio: rode "npm run db:copiar" para trazer os dados.`);
    return null;
  }
  log.log(`Copiando o banco antigo ${antigo} para ${config.DB_FILE}...`);
  const c = await copiarSqliteAntigo(antigo, db);
  log.log(`Cópia concluída:\n${formatarContagens(c)}`);
  return c;
}
