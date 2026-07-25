import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '..');

// Bağımlılık eklememek için minimal .env okuyucu.
function loadEnv(): void {
  const file = resolve(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnv();

const env = (key: string, fallback = ''): string => process.env[key]?.trim() || fallback;

export const config = {
  port: Number(env('PORT', '8787')),
  dataDir: resolve(ROOT, env('DATA_DIR', './data')),
  // "auto" = sistemde ara, yoksa tek dosyalık binary'yi indir (Python gerekmez)
  ytdlpCmd: env('YTDLP_CMD', 'auto'),
  ffmpegCmd: env('FFMPEG_CMD', 'ffmpeg'),

  // Altyazısı olmayan videolarda sesten metin çıkarılsın mı?
  // auto = altyazı yoksa sese düş, off = sadece altyazı
  asrMode: env('ASR_MODE', 'auto') as 'auto' | 'off',

  // Yüklenecek sözlük alanları (glossary/<ad>.json). Alan karıştırmak kaliteyi
  // düşürüyor: sanat videosunda yazılım terimleri gürültü, tersi de öyle.
  // "auto" = videonun başlık/etiket/açıklamasından alanı kendisi seçsin.
  glossaryDomains: env('GLOSSARY_DOMAINS', 'auto')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean),

  translateProvider: env('TRANSLATE_PROVIDER', 'gemini') as 'gemini' | 'openai',
  geminiApiKey: env('GEMINI_API_KEY'),
  geminiModel: env('GEMINI_MODEL', 'gemini-2.5-flash'),
  openaiApiKey: env('OPENAI_API_KEY'),
  openaiBaseUrl: env('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
  openaiModel: env('OPENAI_MODEL', 'gpt-4o-mini'),
} as const;

export function assertTranslatorConfigured(): void {
  if (config.translateProvider === 'gemini' && !config.geminiApiKey) {
    throw new Error(
      'GEMINI_API_KEY tanımlı değil. backend/.env dosyasına ekle ' +
        '(ücretsiz anahtar: https://aistudio.google.com/apikey).',
    );
  }
  if (config.translateProvider === 'openai' && !config.openaiApiKey) {
    throw new Error('OPENAI_API_KEY tanımlı değil. backend/.env dosyasına ekle.');
  }
}
