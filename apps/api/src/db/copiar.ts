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
      let nomes: unknown;
      try {
        nomes = JSON.parse(genres);
      } catch (err) {
        throw new Error(`Cópia: titles id ${id}, coluna genres: ${(err as Error).message}`, { cause: err });
      }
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

/** Os dados foram copiados (commit feito), mas o ajuste do AUTO_INCREMENT do MySQL falhou depois. */
export class AjusteIdsFalhou extends Error {
  constructor(
    readonly contagens: Contagens,
    cause: unknown,
  ) {
    super(`Dados copiados, mas o ajuste do contador de ids (AUTO_INCREMENT) falhou: ${(cause as Error)?.message ?? String(cause)}`, { cause });
    this.name = 'AjusteIdsFalhou';
  }
}

/**
 * Copia o SQLite antigo (aberto só para leitura) para o banco novo, numa transação só e com os mesmos ids.
 * Recusa se o destino tem linhas em qualquer tabela menos `incoming_files`, que não é copiada e fica vazia.
 */
export async function copiarSqliteAntigo(origem: string, db: Db, driver: Config['DB_DRIVER']): Promise<Contagens> {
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
  if (driver === 'mysql') {
    // depois do commit: ALTER TABLE faz commit implícito no MariaDB
    try {
      for (const [tabela] of TABELAS) {
        const [m] = await db.$queryRawUnsafe<{ m: number | null }[]>(`SELECT MAX(id) AS m FROM \`${tabela}\``);
        if (m?.m != null) await db.$executeRawUnsafe(`ALTER TABLE \`${tabela}\` AUTO_INCREMENT = ${Number(m.m) + 1}`);
      }
    } catch (err) {
      throw new AjusteIdsFalhou(contagens, err);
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
    // o fcine.db existe se o app já rodou em SQLite depois da atualização: o que mudou desde então está nele
    const novo = existsSync(config.DB_FILE)
      ? ` Atenção: ${antigo} é de antes da atualização; o que mudou depois está em ${config.DB_FILE}, que o db:copiar não copia.`
      : '';
    log.warn(
      `Há um banco antigo em ${antigo} e o MySQL está vazio. Para trazer os dados: pare o Friend Cine antes de copiar, rode "npm run db:copiar" e inicie depois.${novo}`,
    );
    return null;
  }
  log.log(`Copiando o banco antigo ${antigo} para ${config.DB_FILE}...`);
  let c: Contagens;
  try {
    c = await copiarSqliteAntigo(antigo, db, config.DB_DRIVER);
  } catch (err) {
    throw new Error(
      `Cópia automática de ${antigo} falhou; nada foi gravado e o antigo está intacto: ${(err as Error).message}\n` +
        `Para subir: corrija ou renomeie ${antigo} (sem ele o Friend Cine começa com um banco vazio), ou use outro banco com DB_DRIVER no .env.`,
      { cause: err },
    );
  }
  log.log(`Cópia concluída:\n${formatarContagens(c)}`);
  return c;
}
