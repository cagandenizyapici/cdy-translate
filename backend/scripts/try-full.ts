/**
 * Tam boru hattını çalıştırır ve kalite kontrolü için örnek çıktı basar.
 *   npx tsx scripts/try-full.ts <youtube-url>
 */
import { runPipeline } from '../src/pipeline/run.js';
import { parseVideoId } from '../src/pipeline/ytdlp.js';
import { charBudget } from '../src/pipeline/segment.js';

const videoId = parseVideoId(process.argv[2] ?? '');
if (!videoId) {
  console.error('Kullanım: npx tsx scripts/try-full.ts <youtube-url>');
  process.exit(1);
}

const started = Date.now();
const manifest = await runPipeline(videoId, (patch) => {
  if (patch.message) console.log(`  [${patch.progress ?? '..'}%] ${patch.message}`);
});

const elapsed = ((Date.now() - started) / 1000).toFixed(1);
console.log(`\nSüre: ${elapsed} sn | ${manifest.segments.length} segment\n`);

// --- Bütçe uyumu: dublajın senkron kalıp kalmayacağının ölçüsü ---
let over = 0;
let totalRatio = 0;
for (const s of manifest.segments) {
  const budget = charBudget(s.end - s.start);
  const ratio = s.text.length / budget;
  totalRatio += ratio;
  if (ratio > 1.15) over++;
}
console.log(`Bütçe aşımı : ${over}/${manifest.segments.length} segment (%${Math.round((over / manifest.segments.length) * 100)})`);
console.log(`Ortalama doluluk : %${Math.round((totalRatio / manifest.segments.length) * 100)}\n`);

console.log('--- ÖRNEK ÇEVİRİLER ---\n');
for (const s of manifest.segments.slice(6, 13)) {
  const budget = charBudget(s.end - s.start);
  console.log(`[${s.start.toFixed(1)}s]  EN: ${s.source}`);
  console.log(`         TR: ${s.text}`);
  console.log(`         ${s.text.length}/${budget} karakter\n`);
}
