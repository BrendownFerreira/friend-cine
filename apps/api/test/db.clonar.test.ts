import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { clonarMysql, semDefiner, trazerParaSqlite } from '../src/db/clonar.js';
import { createDb, type Db } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste, novoBancoTeste } from './db.helpers.js';

// sempre SQLite, mesmo com TEST_DB_DRIVER=mysql (o novoBancoTeste devolveria o mesmo fcine_test para os dois lados)
let pasta: string;
const abertos: Db[] = [];
const config = (arquivo: string) => loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: arquivo });

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'fcine-clonar-'));
  await migrar(config(path.join(pasta, 'modelo.db')));
  // migrar do zero passa dos 15 s padrão com a suíte inteira disputando o disco
}, 60_000);
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));
afterEach(async () => {
  for (const db of abertos.splice(0)) await db.$disconnect();
});

let n = 0;
const novo = async (): Promise<Db> => {
  const arquivo = path.join(pasta, `${++n}.db`);
  copyFileSync(path.join(pasta, 'modelo.db'), arquivo);
  const db = await createDb(config(arquivo));
  abertos.push(db);
  return db;
};
const agora = () => ({ createdAt: new Date(), updatedAt: new Date() });

describe('trazerParaSqlite', () => {
  it('trazer copia as linhas e mantém os ids', async () => {
    const [a, b] = [await novo(), await novo()];
    const t1 = await a.title.create({ data: { kind: 'movie', name: 'Um', nameFold: 'um', ...agora() } });
    const t2 = await a.title.create({ data: { kind: 'movie', name: 'Dois', nameFold: 'dois', ...agora() } });
    await a.title.delete({ where: { id: t1.id } }); // o id 2 só sobrevive se o id for copiado, não regerado
    const drama = await a.genre.findUniqueOrThrow({ where: { slug: 'drama' } });
    await a.titleGenre.create({ data: { titleId: t2.id, position: 0, genreId: drama.id } });
    const c = await trazerParaSqlite(a, b);
    expect(c.titles).toBe(1);
    expect(c.title_genres).toBe(1);
    expect(t2.id).toBe(2);
    expect((await b.title.findUniqueOrThrow({ where: { id: 2 } })).name).toBe('Dois');
  });

  it('trazer leva contas, cargos e configurações, mas não as sessões nem os convites e links de redefinição', async () => {
    const [a, b] = [await novo(), await novo()];
    const role = await a.role.create({ data: { slug: 'admin', name: 'Admin', system: true, ...agora(), permissions: { create: [{ permission: 'catalog.write' }] } } });
    const conta = await a.account.create({ data: { username: 'ana', displayName: 'Ana', passwordHash: 'x', roleId: role.id, ...agora() } });
    await a.session.create({ data: { accountId: conta.id, tokenHash: 'a'.repeat(64), createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date() } });
    await a.setting.create({ data: { key: 'k', value: { v: 1 }, updatedBy: conta.id, updatedAt: new Date() } });
    await a.accountToken.create({ data: { kind: 'reset', accountId: conta.id, tokenHash: 'b'.repeat(64), createdAt: new Date(), expiresAt: new Date() } });
    const c = await trazerParaSqlite(a, b);
    expect([c.accounts, c.roles, c.role_permissions, c.settings, c.sessions, c.account_tokens]).toEqual([1, 1, 1, 1, 0, 0]);
    expect(await b.session.count()).toBe(0);
    expect(await b.accountToken.count()).toBe(0);
    expect((await b.setting.findFirstOrThrow()).value).toEqual({ v: 1 });
  });

  it('trazer leva o progresso e os tirados da lista', async () => {
    const [a, b] = [await novo(), await novo()];
    const role = await a.role.create({ data: { slug: 'user', name: 'Usuário', system: true, ...agora() } });
    const conta = await a.account.create({ data: { username: 'ana', displayName: 'Ana', passwordHash: 'x', roleId: role.id, ...agora() } });
    const titulo = await a.title.create({ data: { kind: 'movie', name: 'Um', nameFold: 'um', ...agora() } });
    const video = await a.playable.create({ data: { titleId: titulo.id, ...agora() } });
    const quando = new Date('2026-12-09T10:00:00.000Z');
    await a.watchProgress.create({ data: { accountId: conta.id, playableId: video.id, titleId: titulo.id, position: 600, duration: 7200, finished: false, watchedAt: quando, changedAt: quando } });
    await a.watchHidden.create({ data: { accountId: conta.id, titleId: titulo.id, hiddenAt: quando, changedAt: quando } });
    const c = await trazerParaSqlite(a, b);
    expect([c.watch_progress, c.watch_hidden]).toEqual([1, 1]);
    expect(await b.watchProgress.findFirstOrThrow()).toMatchObject({ position: 600, finished: false, watchedAt: quando, changedAt: quando });
    expect(await b.watchHidden.findFirstOrThrow()).toMatchObject({ hiddenAt: quando });
  });

  it('trazer recusa versões diferentes', async () => {
    const [a, b] = [await novo(), await novo()];
    await a.$executeRawUnsafe("INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, applied_steps_count) VALUES ('x', 'x', '9999_extra', CURRENT_TIMESTAMP, 1)");
    await expect(trazerParaSqlite(a, b)).rejects.toThrow(/migra/);
  });

  it('trazer recusa origem e destino iguais, sem apagar nada', async () => {
    const a = await novo();
    const igual = await createDb(config(path.join(pasta, `${n}.db`)));
    abertos.push(igual);
    await a.title.create({ data: { kind: 'movie', name: 'Um', nameFold: 'um', ...agora() } });
    await expect(trazerParaSqlite(a, igual)).rejects.toThrow(/mesmo banco/);
    expect(await a.title.count()).toBe(1);
  });

  it('trazer recusa destino que não é SQLite', async () => {
    const a = await novo();
    const mysqlFalso = { $queryRawUnsafe: async () => { throw new Error('syntax error'); } } as unknown as Db;
    await expect(trazerParaSqlite(a, mysqlFalso)).rejects.toThrow(/SQLite/);
  });
});

describe('clonarMysql', () => {
  it('clonar recusa o mesmo banco', async () => {
    const conn = new Proxy({}, { get: () => { throw new Error('não devia abrir conexão'); } });
    await expect(clonarMysql(conn as never, 'fcine_test', 'FCINE_TEST')).rejects.toThrow(/origem/);
  });
});

describe('semDefiner', () => {
  it('tira o DEFINER do cabeçalho do gatilho, quotado ou não, e deixa o resto igual', () => {
    const corpo = 'TRIGGER `t` BEFORE INSERT ON `versions` FOR EACH ROW SET NEW.x = 1 /* DEFINER=`outro`@`h` fica */';
    for (const definer of ['`u`@`h`', 'u@h', "'u'@'%'", '`a b`@`10.0.0.%`', 'CURRENT_USER', 'CURRENT_USER()', 'u@h.exemplo'])
      expect(semDefiner(`CREATE DEFINER=${definer} ${corpo}`), definer).toBe(`CREATE ${corpo}`);
    expect(semDefiner(`CREATE DEFINER = \`u\`@\`h\` ${corpo}`)).toBe(`CREATE ${corpo}`);
    expect(semDefiner(`CREATE ${corpo}`)).toBe(`CREATE ${corpo}`);
  });
});

// duas conexões ao MariaDB de teste: as linhas passam pelo código, como passariam da produção para o servidor de teste (aqui os dois
// bancos estão no mesmo servidor local; a leitura é só leitura, como no db:ensaio). Só com TEST_DB_DRIVER=mysql e DB_TEST_SHADOW_NAME (o
// destino, que o teste esvazia). O servidor é sempre o de DB_TEST_HOST: configTeste recusa o da produção.
const mysql = process.env.TEST_DB_DRIVER === 'mysql' ? configTeste() : undefined;
// o destino é esvaziado: nunca o banco de teste (mysql.DB_NAME) nem o da produção (DB_NAME do .env), sem caixa como em configTeste
const roda = !!mysql?.DB_TEST_SHADOW_NAME && ![mysql.DB_NAME, process.env.DB_NAME].some((n) => n?.toLowerCase() === mysql.DB_TEST_SHADOW_NAME!.toLowerCase());

describe.runIf(roda)('clonarMysql com duas conexões', () => {
  const origem = mysql?.DB_NAME ?? '';
  const destino = mysql?.DB_TEST_SHADOW_NAME ?? '';
  const abrir = () =>
    mariadb.createConnection({
      host: mysql!.DB_HOST, port: mysql!.DB_PORT, user: mysql!.DB_USER, password: mysql!.DB_PASSWORD,
      multipleStatements: true, bigIntAsNumber: true, logParam: false,
    });
  const ler = (c: Connection, sql: string) => c.query({ sql, dateStrings: true, autoJsonMap: false }) as Promise<Record<string, unknown>[]>;
  let leitura: Connection;
  let escrita: Connection;
  beforeEach(async () => {
    [leitura, escrita] = await Promise.all([abrir(), abrir()]);
    await leitura.query('SET SESSION TRANSACTION READ ONLY'); // como a conexão da produção no db:ensaio: escrever por ela falha
  });
  afterEach(async () => {
    const tabelas = (await escrita.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?', [destino])) as { t: string }[];
    if (tabelas.length) await escrita.query(`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${tabelas.map((r) => `\`${destino}\`.\`${r.t}\``).join(', ')}; SET FOREIGN_KEY_CHECKS = 1`);
    leitura.destroy(); // sem end(): uma leitura travada por um fluxo aberto nunca responderia ao QUIT
    await escrita.end();
  });

  /** títulos que alternam NULL e valor nas colunas opcionais, no mesmo lote */
  const semear = async (n: number) => {
    const { db } = await novoBancoTeste();
    try {
      await db.title.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          kind: 'movie', name: `Filme ${i}`, nameFold: `filme ${i}`, year: i % 3 ? 1990 + (i % 30) : null, originalName: i % 2 ? `Original ${i} ç` : null,
          originalNameFold: i % 2 ? `original ${i} c` : null, ...agora(),
        })),
      });
    } finally {
      await db.$disconnect();
    }
  };

  it('a conexão de leitura do teste é só leitura (@@tx_read_only = 1) e recusa escrever', async () => {
    expect(Number((await ler(leitura, 'SELECT @@tx_read_only AS ro'))[0]!.ro)).toBe(1);
    await expect(leitura.query(`CREATE TABLE \`${destino}\`.\`nao_deve_existir\` (id INT)`)).rejects.toThrow();
  });

  it('copia estrutura, linhas (data e JSON iguais), gatilhos e migrações para o outro banco', async () => {
    const { db } = await novoBancoTeste();
    try {
      await db.title.create({ data: { kind: 'movie', name: 'Ação e Emoção', nameFold: 'acao e emocao', ...agora() } });
      await db.activity.create({
        data: { at: new Date('2026-12-07T10:20:30.123Z'), actor: 'Ana', entity: 'title', entityId: 1, action: 'create', before: { a: 1, nome: 'ç' }, summary: 'x', ...agora() },
      });
    } finally {
      await db.$disconnect();
    }
    const copiadas = await clonarMysql(leitura, origem, destino, escrita);
    expect(copiadas.titles).toBe(1);
    expect(copiadas.activity).toBe(1);
    expect(copiadas.genres).toBeGreaterThan(0); // a semente passa junto
    for (const consulta of [
      (b: string) => `SELECT * FROM \`${b}\`.titles ORDER BY id`,
      (b: string) => `SELECT * FROM \`${b}\`.activity ORDER BY id`,
      (b: string) => `SELECT * FROM \`${b}\`.genres ORDER BY id`,
      (b: string) => `SELECT migration_name FROM \`${b}\`._prisma_migrations ORDER BY migration_name`,
      (b: string) => `SELECT trigger_name, event_manipulation, action_statement FROM information_schema.triggers WHERE trigger_schema = '${b}' ORDER BY trigger_name`,
    ]) {
      const [a, b] = await Promise.all([ler(leitura, consulta(origem)), ler(leitura, consulta(destino))]);
      expect(b, consulta(destino)).toEqual(a);
      expect(a.length).toBeGreaterThan(0);
    }
    expect(JSON.parse(String((await ler(leitura, `SELECT \`before\` FROM \`${destino}\`.activity`))[0]!.before))).toEqual({ a: 1, nome: 'ç' });
  });

  it('passa de um lote para o seguinte sem perder linha, com NULL e valor misturados (1100 linhas: lotes de 500, 500 e 100)', async () => {
    await semear(1100);
    const copiadas = await clonarMysql(leitura, origem, destino, escrita);
    expect(copiadas.titles).toBe(1100);
    const [a, b] = await Promise.all([ler(leitura, `SELECT * FROM \`${origem}\`.titles ORDER BY id`), ler(leitura, `SELECT * FROM \`${destino}\`.titles ORDER BY id`)]);
    expect(b).toHaveLength(1100);
    expect(b).toEqual(a);
    expect(b.filter((t) => t.year === null).length).toBeGreaterThan(300); // os NULL de verdade passaram, não viraram 0 nem ''
  });

  it('se um lote falha no meio do fluxo, rejeita com o erro original e solta a conexão de leitura', async () => {
    await semear(1100);
    let lotes = 0;
    const lotesQueFalham = new Proxy(escrita, {
      get: (alvo, nome) => {
        if (nome === 'batch')
          return async (...args: Parameters<Connection['batch']>) => {
            if (/\.`titles` \(/.test(String((args[0] as { sql?: string }).sql ?? args[0])) && ++lotes === 2) throw new Error('lote recusado de propósito');
            return alvo.batch(...args);
          };
        const v = Reflect.get(alvo, nome) as unknown;
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
    await expect(clonarMysql(leitura, origem, destino, lotesQueFalham)).rejects.toThrow('lote recusado de propósito');
    // com o fluxo aberto, a conexão ficaria presa no SELECT da produção e esta consulta nunca voltaria
    const livre = await Promise.race([ler(leitura, 'SELECT 1 AS n'), new Promise((r) => setTimeout(() => r('presa'), 5000))]);
    expect(livre).not.toBe('presa');
  }, 20000);
});
