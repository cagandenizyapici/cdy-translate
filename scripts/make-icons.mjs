/**
 * Tek bir kaynak görselden Chrome'un istediği tüm ikon boyutlarını üretir.
 *
 *   node scripts/make-icons.mjs [kaynak.png]
 *
 * Varsayılan kaynak: icon-source.png (proje kökünde, 512x512 önerilir).
 * Çıktılar: extension/icons/icon16.png, icon32.png, icon48.png, icon128.png
 *
 * Logoyu değiştirdiğinde kaynağı güncelleyip bunu tekrar çalıştırman yeterli.
 */
import { spawn } from 'node:child_process';
import { mkdir, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT_DIR = join(ROOT, 'extension', 'icons');

/**
 * Küçük boyutlarda logonun tamamı okunmuyor.
 *
 * Logo ince dış çizgilerden oluşuyor ve içi boş; 16 piksele inince siyah
 * çizgiler beyaz iç alanla ortalanıp tek düze griye dönüşüyor — tanınmaz bir
 * leke kalıyor. Bu her ince çizgili logoda olur, ölçekleme kalitesiyle
 * çözülmez.
 *
 * Çözüm: 16 ve 32'de logonun en güçlü siluetine (bere) yakınlaşmak. Daha az
 * detay, daha okunaklı form. 48 ve 128'de tam logo rahatça okunuyor.
 *
 * crop: genişlik:yükseklik:x:y — kaynak 4167x4167 varsayılarak ayarlandı.
 */
const CROP_SMALL = 'crop=2700:2700:700:350';

const SIZES = [
  { size: 16, crop: CROP_SMALL },
  { size: 32, crop: CROP_SMALL },
  { size: 48, crop: null },
  { size: 128, crop: null },
];

const source = resolve(ROOT, process.argv[2] ?? 'icon-source.png');

function run(commandLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, { stdio: 'inherit', shell: true });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`çıkış ${code}`))));
  });
}

try {
  await access(source);
} catch {
  console.error(`Kaynak görsel bulunamadı: ${source}`);
  console.error('512x512 bir PNG koyup tekrar çalıştır.');
  process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });

for (const { size, crop } of SIZES) {
  const out = join(OUT_DIR, `icon${size}.png`);
  // lanczos: küçültmede en net sonucu veren ölçekleme; 16px'te fark ediliyor.
  // Şeffaflığın korunması için format rgba zorlanıyor.
  const filters = [crop, `scale=${size}:${size}:flags=lanczos`, 'format=rgba']
    .filter(Boolean)
    .join(',');

  await run(
    `ffmpeg -hide_banner -loglevel error -y -i "${source}" -vf "${filters}" "${out}"`,
  );
  console.log(`  ${size}x${size}${crop ? ' (kırpılmış)' : ''} → extension/icons/icon${size}.png`);
}

console.log('\nİkonlar hazır.');
console.log('manifest.json içinde "icons" alanı yoksa eklemeyi unutma —');
console.log('var olmayan bir ikona işaret eden manifest eklentiyi yüklenmez yapar.');
