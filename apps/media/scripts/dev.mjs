// Sobe o servidor de mídia no desenvolvimento (npm run dev:media): go run com um .env.dev só de desenvolvimento.
// O .env.dev nasce na primeira vez, do .env.example, com segredos novos; fica fora do git e nunca serve à produção.
import { spawn } from 'node:child_process';
import console from 'node:console';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const peca = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arquivo = join(peca, '.env.dev');
// a mesma pasta que a API usa no dev (DATA_DIR ./data, a partir da raiz)
const midia = resolve(peca, '..', '..', 'data', 'media');
mkdirSync(midia, { recursive: true });

if (!existsSync(arquivo)) {
  const troca = {
    MEDIA_DIR: midia.split(sep).join('/'),
    MEDIA_SIGNING_KEY: randomBytes(32).toString('hex'),
    MEDIA_CONTROL_TOKEN: randomBytes(32).toString('hex'),
  };
  const texto = readFileSync(join(peca, '.env.example'), 'utf8')
    .split(/\r?\n/)
    .map((linha) => {
      const chave = linha.split('=')[0];
      return Object.hasOwn(troca, chave) ? `${chave}=${troca[chave]}` : linha;
    })
    .join('\n');
  writeFileSync(arquivo, texto, { mode: 0o600 });
  console.log('Criei apps/media/.env.dev (segredos só de desenvolvimento, fora do git).');
  console.log(
    'A API no dev precisa de MEDIA_SIGNING_KEY, MEDIA_SIGNING_KEY_ID e MEDIA_CONTROL_TOKEN com os mesmos valores, copiados de lá.',
  );
}

const filho = spawn('go', ['run', './cmd/friend-cine-media', '--env', '.env.dev'], {
  cwd: peca,
  stdio: 'inherit',
});
filho.on('error', (e) => {
  console.error(e.code === 'ENOENT' ? 'Go não encontrado no PATH (precisa do Go 1.27).' : e.message);
  process.exit(1);
});
filho.on('exit', (codigo) => process.exit(codigo ?? 1));
