import { chmod, mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from '../config.js';
import { run } from './proc.js';

/**
 * yt-dlp'yi taşınabilir biçimde bulur.
 *
 * Python kurulu olmasını şart koşmuyoruz: yt-dlp'nin her platform için tek
 * dosyalık, bağımsız bir binary'si var. Kullanıcının tek yapması gereken
 * depoyu klonlayıp `npm install` demek.
 *
 * Sıra: .env'deki açık ayar → PATH → indirilmiş binary → Python modülü.
 */

const RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

function assetForPlatform(): { asset: string; file: string } {
  switch (process.platform) {
    case 'win32':
      return { asset: 'yt-dlp.exe', file: 'yt-dlp.exe' };
    case 'darwin':
      return { asset: 'yt-dlp_macos', file: 'yt-dlp' };
    default:
      return { asset: 'yt-dlp_linux', file: 'yt-dlp' };
  }
}

async function works(command: string): Promise<boolean> {
  try {
    const result = await run(command, ['--version']);
    return result.code === 0;
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function download(target: string, asset: string): Promise<void> {
  const url = `${RELEASE_BASE}/${asset}`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`yt-dlp indirilemedi (${res.status}): ${url}`);

  await writeFile(target, Buffer.from(await res.arrayBuffer()));
  if (process.platform !== 'win32') await chmod(target, 0o755);
}

let cached: string | null = null;

export async function resolveYtdlp(
  explicit: string,
  log: (message: string) => void = console.log,
): Promise<string> {
  if (cached) return cached;

  // 1) Kullanıcı .env'de açıkça belirtmişse ona saygı duy
  if (explicit && explicit !== 'auto' && (await works(explicit))) {
    return (cached = explicit);
  }

  // 2) Sistemde kurulu mu?
  if (await works('yt-dlp')) return (cached = 'yt-dlp');

  // 3) Daha önce indirdiğimiz binary
  const binDir = join(ROOT, 'bin');
  const { asset, file } = assetForPlatform();
  const local = join(binDir, file);
  if ((await exists(local)) && (await works(local))) return (cached = local);

  // 4) İndir
  log(`yt-dlp bulunamadı, indiriliyor (${asset})…`);
  await mkdir(binDir, { recursive: true });
  await download(local, asset);
  if (await works(local)) {
    log('yt-dlp hazır.');
    return (cached = local);
  }

  // 5) Son çare: Python modülü
  if (await works('python -m yt_dlp')) return (cached = 'python -m yt_dlp');

  throw new Error(
    'yt-dlp bulunamadı ve indirilemedi. İnternet bağlantını kontrol et veya ' +
      'elle kurup .env içinde YTDLP_CMD ayarla.',
  );
}
