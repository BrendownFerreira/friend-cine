import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Recorded = { method: string; arguments: Record<string, unknown>; headers: IncomingHttpHeaders };
type Answer = Record<string, unknown> | ((args: Record<string, unknown>) => Record<string, unknown>);

/** Transmission falso: handshake do session id, autenticação opcional e respostas programadas. */
export class FakeTransmission {
  url = '';
  /** toda requisição que chegou, inclusive as recusadas (401/409) */
  all: Recorded[] = [];
  /** só as que passaram pelo handshake e pela autenticação */
  calls: Recorded[] = [];
  issued: string[] = [];
  private server!: Server;
  private answers = new Map<string, Answer>();
  private results = new Map<string, string>();
  private mode: { kind: 'normal' | 'status' | 'hang' | 'redirect' | 'raw' | 'conflict'; value: string | number } = { kind: 'normal', value: '' };
  private hold = 0;
  private held: (() => void)[] = [];

  static async start(opts: { user?: string; password?: string } = {}): Promise<FakeTransmission> {
    const f = new FakeTransmission();
    f.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let body: { method?: string; arguments?: Record<string, unknown> } = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          /* corpo inválido: vazio */
        }
        const rec: Recorded = { method: String(body.method), arguments: body.arguments ?? {}, headers: req.headers };
        f.all.push(rec);
        if (opts.user !== undefined) {
          const want = `Basic ${Buffer.from(`${opts.user}:${opts.password ?? ''}`).toString('base64')}`;
          if (req.headers.authorization !== want) {
            res.writeHead(401).end();
            return;
          }
        }
        const conflict = () => {
          const sid = `sid-${f.issued.length + 1}`;
          f.issued.push(sid);
          res.writeHead(409, { 'X-Transmission-Session-Id': sid }).end('conflict');
        };
        if (f.mode.kind === 'conflict') return conflict();
        const sid = req.headers['x-transmission-session-id'];
        if (typeof sid !== 'string' || !f.issued.includes(sid)) {
          if (f.hold > 0) {
            f.held.push(conflict);
            if (f.held.length >= f.hold) {
              f.hold = 0;
              for (const go of f.held.splice(0)) go();
            }
            return;
          }
          return conflict();
        }
        f.calls.push(rec);
        const m = f.mode;
        if (m.kind === 'hang') return;
        if (m.kind === 'status') return void res.writeHead(Number(m.value)).end('erro');
        if (m.kind === 'redirect') return void res.writeHead(302, { Location: String(m.value) }).end();
        if (m.kind === 'raw') return void res.writeHead(200).end(m.value);
        const result = f.results.get(rec.method) ?? 'success';
        const a = f.answers.get(rec.method);
        const args = typeof a === 'function' ? a(rec.arguments) : (a ?? {});
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result, arguments: args }));
      });
    });
    await new Promise<void>((ok) => f.server.listen(0, '127.0.0.1', ok));
    f.url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}/transmission/rpc`;
    return f;
  }

  respond(method: string, args: Answer) {
    this.answers.set(method, args);
  }
  respondResult(method: string, result: string) {
    this.results.set(method, result);
  }
  fail(status: number) {
    this.mode = { kind: 'status', value: status };
  }
  hang() {
    this.mode = { kind: 'hang', value: '' };
  }
  redirect(to: string) {
    this.mode = { kind: 'redirect', value: to };
  }
  raw(text: string) {
    this.mode = { kind: 'raw', value: text };
  }
  alwaysConflict() {
    this.mode = { kind: 'conflict', value: '' };
  }
  /** segura os n primeiros 409 até todos terem chegado (para duas chamadas simultâneas) */
  holdHandshake(n: number) {
    this.hold = n;
  }
  async close() {
    this.server.closeAllConnections();
    await new Promise<void>((ok) => this.server.close(() => ok()));
  }
}
