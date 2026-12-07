import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testDb } from '../db.helpers.js';

let db: Awaited<ReturnType<typeof testDb>>;
beforeEach(async () => {
  db = await testDb();
});
afterEach(async () => {
  await db.$disconnect();
});

const agora = new Date();
const atividade = (entity: string) => ({ at: agora, createdAt: agora, updatedAt: agora, actor: 'Ana', entity, entityId: 1, action: 'create', summary: 's' });

describe('tabelas de tags e coleções', () => {
  it('nome dobrado de tag é único por idioma', async () => {
    const nome = (lang: string, name: string) => ({ data: { createdAt: agora, names: { create: { lang, name, nameFold: 'distopia' } } } });
    await db.tag.create(nome('pt-BR', 'Distopia'));
    await expect(db.tag.create(nome('pt-BR', 'distopia'))).rejects.toThrow();
    await db.tag.create(nome('en', 'distopia'));
  });

  it('atividade aceita a entidade collection e recusa outra', async () => {
    await db.activity.create({ data: atividade('collection') });
    await expect(db.activity.create({ data: atividade('colecao') })).rejects.toThrow();
  });

  it('apagar título apaga ligações de tag, coleção e recusa', async () => {
    const title = await db.title.create({ data: { kind: 'movie', name: 'A', nameFold: 'a', createdAt: agora, updatedAt: agora } });
    const tag = await db.tag.create({ data: { createdAt: agora, names: { create: { lang: 'pt-BR', name: 'T', nameFold: 't' } } } });
    const col = await db.collection.create({ data: { names: { create: { lang: 'pt-BR', name: 'C', nameFold: 'c' } }, createdAt: agora, updatedAt: agora } });
    await db.titleTag.create({ data: { titleId: title.id, tagId: tag.id } });
    await db.collectionItem.create({ data: { collectionId: col.id, titleId: title.id, position: 0 } });
    await db.collectionRefusal.create({ data: { collectionId: col.id, titleId: title.id } });
    await db.title.delete({ where: { id: title.id } });
    expect(await db.titleTag.count()).toBe(0);
    expect(await db.collectionItem.count()).toBe(0);
    expect(await db.collectionRefusal.count()).toBe(0);
    expect(await db.tag.count()).toBe(1); // a tag em si fica; quem apaga a órfã é a API
  });
});
