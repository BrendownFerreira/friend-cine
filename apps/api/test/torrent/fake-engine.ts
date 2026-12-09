import { parseTorrentFile } from '../../src/torrent/bencode.js';
import { EngineError, type Added, type EngineStatus, type FileChoice, type TorrentEngine } from '../../src/torrent/engine.js';

type Entry = {
  dir: string;
  name: string | null;
  state: EngineStatus['state'];
  files: EngineStatus['files'];
  downloaded: number;
  rate: number;
  peers: number;
  error: string | null;
  choice: FileChoice | null;
};

/** Motor falso: guarda o que cada torrent "tem" e deixa o teste empurrar o estado. */
export class FakeEngine implements TorrentEngine {
  available = true;
  calls: { method: string; args: unknown[] }[] = [];
  private torrents = new Map<string, Entry>();
  private failing = new Set<string>();
  private holds = new Map<string, Promise<void>>();

  private async enter(method: string, args: unknown[]) {
    this.calls.push({ method, args });
    const gate = this.holds.get(method);
    if (gate) {
      this.holds.delete(method);
      await gate;
    }
    if (this.failing.delete(method)) throw new EngineError('Falha simulada do motor');
  }
  private must(hash: string): Entry {
    const t = this.torrents.get(hash);
    if (!t) throw new EngineError('Torrent desconhecido do motor');
    return t;
  }
  // como o Transmission: um hash que o motor já tem fica como está (pasta, escolha e estado de antes) e a resposta é torrent-duplicate
  private add(hash: string, e: Partial<Entry> & { dir: string }): Added {
    if (this.torrents.has(hash)) return { hash, duplicate: true };
    this.torrents.set(hash, { name: null, state: 'metadata', files: null, downloaded: 0, rate: 0, peers: 0, error: null, choice: null, ...e });
    return { hash, duplicate: false };
  }

  async fetchMetadata(magnet: string, downloadDir: string): Promise<Added> {
    await this.enter('fetchMetadata', [magnet, downloadDir]);
    const hash = /xt=urn:btih:([0-9a-f]{40})/i.exec(magnet)![1]!.toLowerCase();
    return this.add(hash, { dir: downloadDir });
  }
  async addAndStart(metainfo: Buffer, downloadDir: string, choice: FileChoice): Promise<Added> {
    await this.enter('addAndStart', [metainfo, downloadDir, choice]);
    const p = parseTorrentFile(metainfo);
    return this.add(p.infoHash, { dir: downloadDir, name: p.name, files: p.files, state: 'queued', choice });
  }
  async startWanted(hash: string, choice: FileChoice): Promise<void> {
    await this.enter('startWanted', [hash, choice]);
    const t = this.must(hash);
    t.choice = choice;
    t.state = 'queued';
  }
  async pause(hash: string): Promise<void> {
    await this.enter('pause', [hash]);
    this.must(hash).state = 'paused';
  }
  async resume(hash: string): Promise<void> {
    await this.enter('resume', [hash]);
    this.must(hash).state = 'queued';
  }
  async remove(hash: string, deleteData: boolean): Promise<void> {
    await this.enter('remove', [hash, deleteData]);
    this.torrents.delete(hash);
  }
  async status(hashes: string[]): Promise<EngineStatus[]> {
    // a leitura é tirada antes de esperar: um `holdNext('status')` devolve o retrato de quando a chamada começou
    const out = hashes.flatMap((hash) => {
      const t = this.torrents.get(hash);
      return t ? [{ hash, name: t.name, state: t.state, files: t.files, downloaded: t.downloaded, rate: t.rate, peers: t.peers, etaSeconds: null, error: t.error, downloadDir: t.dir }] : [];
    });
    await this.enter('status', [hashes]);
    return out;
  }

  /** Os metadados de um magnet chegaram. */
  setMetadata(hash: string, name: string, files: { index: number; path: string; size: number }[]) {
    const t = this.must(hash);
    t.name = name;
    t.files = files;
    t.state = 'queued';
  }
  advance(hash: string, bytes: number, rate = 1000, peers = 3) {
    const t = this.must(hash);
    t.downloaded += bytes;
    t.rate = rate;
    t.peers = peers;
    t.state = 'downloading';
  }
  complete(hash: string) {
    this.must(hash).state = 'complete';
  }
  fail(hash: string, message: string) {
    const t = this.must(hash);
    t.state = 'error';
    t.error = message;
  }
  /** A pasta onde o motor grava este torrent. */
  downloadDir(hash: string): string {
    return this.must(hash).dir;
  }
  /** A escolha de arquivos que o motor aplica a este torrent. */
  choiceOf(hash: string): FileChoice | null {
    return this.must(hash).choice;
  }
  /** O motor "perde" o torrent. */
  drop(hash: string) {
    this.torrents.delete(hash);
  }
  /** A próxima chamada deste método lança EngineError. */
  failNext(method: string) {
    this.failing.add(method);
  }
  /** A próxima chamada deste método fica presa até o `release()` devolvido (a chamada já consta em `calls`). */
  holdNext(method: string): () => void {
    let release!: () => void;
    this.holds.set(method, new Promise<void>((r) => (release = r)));
    return () => release();
  }
}
