import { vi } from 'vitest';

// Reserva de disco zerada em todo teste: o padrão de produção (10 GB) faria o resultado depender do disco da máquina.
// Os testes da reserva passam DISK_RESERVE_GB ou diskStatfs explícitos, que valem sobre este padrão.
vi.mock('../src/config.js', async (original) => {
  const real = await original<typeof import('../src/config.js')>();
  return { ...real, loadConfig: (env: Record<string, string | undefined> = process.env) => real.loadConfig({ DISK_RESERVE_GB: '0', ...env }) };
});
