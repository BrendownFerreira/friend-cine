import { spawn, spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';

export interface Progress {
  /** 0–1; nulo sem duração conhecida */
  progress: number | null;
  fps: number | null;
  etaSeconds: number | null;
}

export interface RunOptions {
  /** duração da mídia em segundos, para progresso e ETA */
  duration?: number | null;
  onProgress?: (p: Progress) => void;
  onSpawn?: (pid: number) => void;
  signal?: AbortSignal;
}

export class FfmpegError extends Error {
  constructor(
    message: string,
    readonly stderrTail: string,
  ) {
    super(message);
    this.name = 'FfmpegError';
  }
}

export class CanceledError extends Error {
  constructor() {
    super('Cancelado');
    this.name = 'CanceledError';
  }
}

/** Lê um bloco de `-progress pipe:1` (chave=valor, termina em progress=continue|end). */
export function parseProgress(block: Record<string, string>, duration: number | null | undefined): Progress {
  const us = Number(block.out_time_us ?? block.out_time_ms);
  const outTime = Number.isFinite(us) && us >= 0 ? us / 1e6 : null;
  const fpsN = Number(block.fps);
  const speed = Number.parseFloat(block.speed ?? '');
  const progress =
    block.progress === 'end' ? 1 : duration && outTime !== null ? Math.min(1, Math.max(0, outTime / duration)) : null;
  const etaSeconds =
    duration && outTime !== null && speed > 0 ? Math.max(0, (duration - outTime) / speed) : progress === 1 ? 0 : null;
  return { progress, fps: Number.isFinite(fpsN) && fpsN > 0 ? fpsN : null, etaSeconds };
}

const tail = (s: string, n = 2000) => (s.length > n ? s.slice(-n) : s);

/**
 * Roda o binário com argumentos em array (nunca shell). Rejeita com FfmpegError (fim do stderr) ou CanceledError.
 * Cancelar pelo `signal` mata a árvore e só resolve depois que o processo saiu.
 */
export function runTool(bin: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new CanceledError());
    // no Unix o filho vira líder de grupo para matar a árvore inteira; no Windows detached (DETACHED_PROCESS)
    // faz o FFmpeg sair com erro sem stderr, então ele fica no console do Node (ver onSignal na fila)
    const child = spawn(bin, args, { windowsHide: true, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let block: Record<string, string> = {};
    const onAbort = () => child.pid !== undefined && killTree(child.pid);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (child.pid !== undefined) opts.onSpawn?.(child.pid);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (!opts.onProgress) {
        stdout += chunk;
        return;
      }
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const eq = line.indexOf('=');
        if (eq < 0) continue;
        const key = line.slice(0, eq).trim();
        block[key] = line.slice(eq + 1).trim();
        if (key === 'progress') {
          opts.onProgress(parseProgress(block, opts.duration));
          block = {};
        }
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = tail(stderr + chunk, 8000);
    });
    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new FfmpegError(`Não foi possível executar ${bin}: ${err.message}`, ''));
    });
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return reject(new CanceledError());
      if (code === 0) return resolve(stdout);
      reject(new FfmpegError(`${bin} terminou com código ${code}`, tail(stderr.trim())));
    });
  });
}

const BASE = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error'];

export const runFfmpeg = (args: string[], opts: RunOptions = {}) =>
  runTool('ffmpeg', [...BASE, ...(opts.onProgress ? ['-progress', 'pipe:1', '-nostats'] : []), ...args], opts);

export async function ffprobeJson(file: string, extra: string[] = [], signal?: AbortSignal): Promise<unknown> {
  const out = await runTool(
    'ffprobe',
    // só arquivo local: uma "fonte" que seja playlist não pode puxar rede
    ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', ...extra, file],
    { signal },
  );
  return JSON.parse(out) as unknown;
}

/** Mata o processo e seus filhos, sem lançar se ele já saiu. */
export function killTree(pid: number): void {
  if (isWin) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, 'SIGKILL');
      return;
    } catch {
      /* grupo inexistente: tenta o próprio pid */
    }
  }
}

/** O PID ainda é um ffmpeg/ffprobe? (o SO reaproveita PIDs: nunca matar outro programa) */
export function isMediaProcess(pid: number): boolean {
  const r = isWin
    ? spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' })
    : spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
  return /\bff(mpeg|probe)(\.exe)?\b/i.test(r.stdout ?? '');
}
