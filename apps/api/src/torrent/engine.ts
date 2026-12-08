export type EngineState = 'metadata' | 'queued' | 'downloading' | 'paused' | 'complete' | 'error';

export type EngineStatus = {
  hash: string;
  name: string | null;
  state: EngineState;
  /** nulo até haver metadados */
  files: { index: number; path: string; size: number }[] | null;
  /** só dos arquivos escolhidos */
  downloaded: number;
  rate: number;
  peers: number;
  etaSeconds: number | null;
  error: string | null;
};

export type FileChoice = { wanted: number[]; unwanted: number[] };

/** Falha do motor: a mensagem é fixa ou do motor, nunca leva URL nem credencial. */
export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

export interface TorrentEngine {
  readonly available: boolean;
  /** Busca os metadados de um magnet; devolve o info hash em hex minúsculo. */
  fetchMetadata(magnet: string, downloadDir: string): Promise<string>;
  /** Adiciona o conteúdo de um .torrent já com a escolha de arquivos; devolve o info hash em hex minúsculo. */
  addAndStart(metainfo: Buffer, downloadDir: string, choice: FileChoice): Promise<string>;
  startWanted(hash: string, choice: FileChoice): Promise<void>;
  pause(hash: string): Promise<void>;
  resume(hash: string): Promise<void>;
  remove(hash: string, deleteData: boolean): Promise<void>;
  /** Omite os hashes que o motor não tem. */
  status(hashes: string[]): Promise<EngineStatus[]>;
}

const NOT_AVAILABLE = 'O torrent não está disponível neste servidor';
const no = async (): Promise<never> => {
  throw new EngineError(NOT_AVAILABLE);
};

export const unavailableEngine: TorrentEngine = {
  available: false,
  fetchMetadata: no,
  addAndStart: no,
  startWanted: no,
  pause: no,
  resume: no,
  remove: no,
  status: no,
};
