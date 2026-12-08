import { GB } from '@friend-cine/shared';
import { describe, expect, it, vi } from 'vitest';
import { createDiskGate } from '../src/disk/gate.js';
import { AppError } from '../src/errors.js';

const gate = (free: number, reserve: number, total = 100 * GB) =>
  createDiskGate({
    dataDir: '.', reserveBytes: reserve,
    statfs: async () => ({ bsize: 1, blocks: total, bavail: free }),
  });

describe('portão de disco', () => {
  it('check passa na igualdade exata e recusa com 1 byte a mais', async () => {
    const g = gate(20 * GB, 10 * GB);
    g.addCommitment(async () => 5 * GB);
    await expect(g.check(5 * GB)).resolves.toBeUndefined();
    const err = await g.check(5 * GB + 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 507, code: 'INSUFFICIENT_STORAGE' });
  });

  it('a mensagem diz quanto falta e qual é a reserva', async () => {
    const g = gate(20 * GB, 10 * GB);
    g.addCommitment(async () => 5 * GB);
    await expect(g.check(8.2 * GB)).rejects.toThrow('Sem espaço no servidor: faltam 3,2 GB (o servidor guarda 10 GB de reserva)');
  });

  it('vários compromissos somam', async () => {
    const g = gate(20 * GB, 10 * GB);
    g.addCommitment(async () => 2 * GB);
    g.addCommitment(async () => 3 * GB);
    expect((await g.snapshot()).committed).toBe(5 * GB);
    await expect(g.check(5 * GB)).resolves.toBeUndefined();
    await expect(g.check(5 * GB + 1)).rejects.toBeInstanceOf(AppError);
  });

  it('snapshot devolve livre, total, reserva e compromisso', async () => {
    const g = gate(20 * GB, 10 * GB, 80 * GB);
    g.addCommitment(async () => 1);
    expect(await g.snapshot()).toEqual({ free: 20 * GB, total: 80 * GB, reserve: 10 * GB, committed: 1 });
  });

  it('statfs que falha: livre nulo, check passa e isLow é falso', async () => {
    const g = createDiskGate({ dataDir: '.', reserveBytes: 10 * GB, statfs: async () => { throw new Error('sem leitura'); } });
    expect((await g.snapshot()).free).toBeNull();
    await expect(g.check(1000 * GB)).resolves.toBeUndefined();
    expect(await g.isLow()).toBe(false);
  });

  it('isLow ignora o compromisso', async () => {
    expect(await gate(9 * GB, 10 * GB).isLow()).toBe(true);
    const g = gate(10 * GB, 10 * GB);
    g.addCommitment(async () => 5 * GB);
    expect(await g.isLow()).toBe(false);
  });
});

describe('config nos testes', () => {
  it('a reserva vem zerada (setup-disco.ts), mas o valor explícito vale', async () => {
    const { loadConfig } = await import('../src/config.js');
    expect(loadConfig({}).DISK_RESERVE_GB).toBe(0);
    expect(loadConfig({ DISK_RESERVE_GB: '5' }).DISK_RESERVE_GB).toBe(5);
  });
});

describe('DISK_RESERVE_GB do config de verdade (sem o zero do setup-disco.ts)', () => {
  const real = async () => (await vi.importActual<typeof import('../src/config.js')>('../src/config.js')).loadConfig;

  it('sem a variável vale o padrão de 10 GB', async () => {
    expect((await real())({}).DISK_RESERVE_GB).toBe(10);
  });

  it('vazio ou só espaços não desliga a reserva: vale o padrão', async () => {
    for (const v of ['', ' ', '   ', '\t']) expect((await real())({ DISK_RESERVE_GB: v }).DISK_RESERVE_GB, JSON.stringify(v)).toBe(10);
  });

  it('valor explícito vale, inclusive 0 (desligar é legítimo) e com espaços em volta', async () => {
    expect((await real())({ DISK_RESERVE_GB: '5' }).DISK_RESERVE_GB).toBe(5);
    expect((await real())({ DISK_RESERVE_GB: ' 5 ' }).DISK_RESERVE_GB).toBe(5);
    expect((await real())({ DISK_RESERVE_GB: '0' }).DISK_RESERVE_GB).toBe(0);
  });
});
