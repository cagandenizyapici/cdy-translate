/**
 * CDY Translate kurulum ve başlatma sihirbazı.
 *
 * Neden Node betiği? Windows'ta .bat dosyaları eski kod sayfasıyla ayrıştırılıyor
 * ve Türkçe karakterler satırları bozuyor ("çeviri" is not recognized...).
 * Batch tarafı saf ASCII kalıp işi buraya devrediyor; Node UTF-8'i sorunsuz basıyor.
 *
 * Yalnızca Node'un yerleşik modüllerini kullanır — npm install'dan ÖNCE de çalışır.
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stdin, stdout } from 'node:process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BACKEND = join(ROOT, 'backend');
const isWindows = process.platform === 'win32';

const line = '  ' + '─'.repeat(42);
const say = (text = '') => console.log(text);

/**
 * Komutu tek dize olarak, kabuk üzerinden çalıştırır.
 *
 * Windows'ta npm bir .cmd dosyası ve kabuk olmadan çağrılınca `spawn EINVAL`
 * veriyor. Kabuk açıkken argümanları ayrı dizi olarak geçmek ise Node'un
 * güvenlik uyarısını tetikliyor. İkisinden de kaçınmanın yolu komutu tek dize
 * vermek — buradaki komutlar sabit, kullanıcı girdisi içermiyor.
 */
function run(commandLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, {
      cwd: BACKEND,
      stdio: 'inherit',
      shell: true,
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`çıkış kodu ${code}`))));
  });
}

async function askForKey() {
  say('  Çeviri için ücretsiz bir Google Gemini anahtarı gerekiyor.');
  say('  Ücretsizdir, kredi kartı istemez.');
  say();
  say('    1) Tarayıcıda şu adresi aç:');
  say('       https://aistudio.google.com/apikey');
  say();
  say('    2) "Create API key" butonuna bas');
  say();
  say('    3) Çıkan uzun yazıyı kopyala');
  say();
  say('    4) Buraya sağ tıkla (yapıştırmak için) ve Enter\'a bas');
  say();

  const rl = createInterface({ input: stdin, output: stdout });
  const key = (await rl.question('  Anahtar: ')).trim();
  rl.close();
  return key;
}

function writeEnv(key) {
  const contents = [
    'TRANSLATE_PROVIDER=gemini',
    `GEMINI_API_KEY=${key}`,
    'GEMINI_MODEL=gemini-3.6-flash',
    'GLOSSARY_DOMAINS=auto',
    'ASR_MODE=auto',
    'PORT=8787',
    'DATA_DIR=./data',
    'YTDLP_CMD=auto',
    '',
  ].join('\n');
  writeFileSync(join(BACKEND, '.env'), contents, 'utf8');
}

async function main() {
  say();
  say('  CDY Translate');
  say(line);
  say();

  if (!existsSync(join(BACKEND, 'node_modules'))) {
    say('  İlk kurulum yapılıyor. Birkaç dakika sürebilir,');
    say('  bu sadece bir kez olacak...');
    say();
    try {
      await run('npm install --no-fund --no-audit --loglevel=error');
    } catch {
      say();
      say('  Kurulum başarısız oldu.');
      say('  İnternet bağlantını kontrol edip tekrar dene.');
      return 1;
    }
    say('  Kurulum tamamlandı.');
    say();
  }

  if (!existsSync(join(BACKEND, '.env'))) {
    const key = await askForKey();
    if (!key) {
      say();
      say('  Anahtar girilmedi. Dosyayı tekrar çalıştır.');
      return 1;
    }
    writeEnv(key);
    say();
    say('  Anahtar kaydedildi. Bir daha sormayacak.');
    say();
  }

  say(line);
  say('  CDY Translate çalışıyor.');
  say();
  say('  BU PENCEREYİ KAPATMA.');
  say('  Kapatırsan çeviri özelliği durur.');
  say();
  say('  Artık Chrome\'da YouTube videolarını çevirebilirsin.');
  say('  İşin bitince bu pencereyi kapatabilirsin.');
  say(line);
  say();

  await run('npm start');
  return 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  say();
  say(`  Beklenmeyen hata: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
