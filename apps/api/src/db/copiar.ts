import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GENRE_MAX, TITLE_NAME_MAX } from '@friend-cine/shared';
import Database from 'better-sqlite3';
import { genreIdsForNames } from '../catalog/genres.js';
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
  ['subtitle_tracks', 'subtitleTrack'], ['jobs', 'job'], ['activity', 'activity'], ['incoming_files', 'incomingFile'],
] as const;
const JSONS = new Set(['probe', 'payload', 'before', 'after', 'suggestion']);
// os mesmos limites da API (packages/shared): o MySQL recusaria o que passa, e o SQLite guardaria um título que a API não edita
const MAXIMOS: Record<string, number> = { name: TITLE_NAME_MAX, original_name: TITLE_NAME_MAX };
const LOTE = 500;

export type Contagens = Record<string, { origem: number; destino: number }>;

const camel = (k: string) => k.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

/** Linha do SQLite antigo → dados do Prisma: datas ISO viram Date, JSON em texto vira objeto, tamanho vira BigInt. */
function converter(tabela: string, linha: Linha): Linha {
  const out: Linha = {};
  for (const [k, v] of Object.entries(linha)) {
    try {
      if (tabela === 'titles' && typeof v === 'string' && v.length > (MAXIMOS[k] ?? Infinity))
        throw new Error(`tem ${v.length} caracteres, o máximo é ${MAXIMOS[k]}; encurte no banco antigo e copie de novo`);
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
      return nomes.map((name, position) => {
        if (String(name).length > GENRE_MAX)
          throw new Error(`Cópia: titles id ${id}, coluna genres: gênero com ${String(name).length} caracteres, o máximo é ${GENRE_MAX}; encurte no banco antigo e copie de novo`);
        return { titleId: id, position, name: String(name) };
      });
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

/**
 * Nomes de gênero do antigo → ids do catálogo por `genreIdsForNames` (semente, nomes duplos desdobrados, os que eram
 * categoria viram categoria, o resto nasce em pt-BR); na ordem antiga, sem repetir o par título–gênero nem título–categoria.
 */
type TituloCategoria = { titleId: number; categoryId: number };
async function generosPorId(tx: Prisma.TransactionClient, linhas: Linha[]): Promise<{ generos: Linha[]; categorias: TituloCategoria[] }> {
  const porNome = new Map<string, Awaited<ReturnType<typeof genreIdsForNames>>>();
  const proxima = new Map<number, number>();
  const vistos = new Set<string>();
  const generos: Linha[] = [];
  const categorias: TituloCategoria[] = [];
  for (const { titleId, name } of linhas as { titleId: number; name: string }[]) {
    const alvo = porNome.get(name) ?? (await genreIdsForNames(tx, [name]));
    porNome.set(name, alvo);
    for (const id of alvo.genreIds) {
      if (vistos.has(`g${titleId}:${id}`)) continue;
      vistos.add(`g${titleId}:${id}`);
      const position = proxima.get(titleId) ?? 0;
      proxima.set(titleId, position + 1);
      generos.push({ titleId, genreId: id, position });
    }
    for (const id of alvo.categoryIds) {
      if (vistos.has(`c${titleId}:${id}`)) continue;
      vistos.add(`c${titleId}:${id}`);
      categorias.push({ titleId, categoryId: id });
    }
  }
  return { generos, categorias };
}

/**
 * Linhas no banco novo, menos as de `incoming_files`: com as outras tabelas vazias, só o scanner gravou ali (envio e
 * devolução à entrada gravam atividade junto), e o que ele gravou de importar/ ele refaz.
 */
async function contarDestino(db: Db | Prisma.TransactionClient): Promise<number> {
  let total = 0;
  for (const [tabela, modelo] of TABELAS) if (tabela !== 'incoming_files') total += await delegate(db, modelo).count();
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
 * Recusa se o destino tem linhas em qualquer tabela menos `incoming_files`: as linhas dela no destino (do scanner) dão
 * lugar às do antigo, que trazem também os envios (incoming/) e as originais devolvidas (originals/) que o scanner não vê.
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
        // trocar e não juntar: as do scanner têm ids que colidiriam com os do antigo, e ele refaz as de importar/ que faltarem
        await tx.incomingFile.deleteMany();
        const c: Contagens = {};
        let categorias: TituloCategoria[] = [];
        for (const [tabela, modelo] of TABELAS) {
          let linhas = lerTabela(antigo, tabela);
          if (tabela === 'title_genres') ({ generos: linhas, categorias } = await generosPorId(tx, linhas));
          for (let i = 0; i < linhas.length; i += LOTE) await delegate(tx, modelo).createMany({ data: linhas.slice(i, i + LOTE) });
          c[tabela] = { origem: linhas.length, destino: await delegate(tx, modelo).count() };
          if (c[tabela].origem !== c[tabela].destino)
            throw new Error(`Cópia: ${tabela} tem ${c[tabela].origem} linhas na origem e ${c[tabela].destino} no destino`);
        }
        // gêneros antigos que eram categoria ("Kids", "Documentary"…)
        if (categorias.length) await tx.titleCategory.createMany({ data: categorias });
        // como a migração 0004: anime vira série com a categoria Anime (a API não aceita mais o formato anime)
        const animes = await tx.title.findMany({ where: { kind: 'anime' }, select: { id: true } });
        const anime = animes.length ? await tx.category.findUnique({ where: { slug: 'anime' }, select: { id: true } }) : null;
        if (anime) await tx.titleCategory.createMany({ data: animes.map((t) => ({ titleId: t.id, categoryId: anime.id })) });
        await tx.title.updateMany({ where: { kind: 'anime' }, data: { kind: 'series' } });
        await tx.incomingFile.updateMany({ where: { suggestedKind: 'anime' }, data: { suggestedKind: 'series' } });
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

/** Gravada em DATA_DIR depois da cópia automática: um fcine.db que fique vazio depois não recebe o antigo de novo. */
export const MARCA_COPIA = '.copiado-de-friend-cine';

/**
 * Na partida: se `DATA_DIR/friend-cine.db` existe e o banco novo está vazio, copia (SQLite, uma vez só: depois fica
 * a marca `MARCA_COPIA`) ou só avisa (MySQL, onde a cópia é pelo `npm run db:copiar`, que ignora a marca).
 * Devolve as contagens quando copiou.
 */
export async function copiaNaPartida(config: Config, db: Db, log: Pick<Console, 'log' | 'warn'> = console): Promise<Contagens | null> {
  const antigo = path.join(config.DATA_DIR, 'friend-cine.db');
  const marca = path.join(config.DATA_DIR, MARCA_COPIA);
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
  if (existsSync(marca)) {
    log.log(`${antigo} já foi copiado antes (marca ${marca}); não copia de novo.`);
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
  try {
    writeFileSync(marca, `${new Date().toISOString()} ${antigo} -> ${config.DB_FILE}\n`);
  } catch (err) {
    log.warn(`Não foi possível gravar ${marca}: se o banco novo ficar vazio, a próxima partida copia o antigo de novo (${(err as Error).message})`);
  }
  return c;
}
