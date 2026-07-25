/**
 * Önbellekteki altyazıyı kullanarak yalnızca çeviri katmanını dener.
 * YouTube'a hiç istek gitmez — hız sınırına takılmadan tekrar tekrar test edilebilir.
 *
 *   npx tsx scripts/try-translate-cached.ts <videoId>
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../src/config.js';
import { parseJson3 } from '../src/pipeline/ytdlp.js';
import { buildSegments, charBudget } from '../src/pipeline/segment.js';
import { translateSegments } from '../src/pipeline/translate.js';

const videoId = process.argv[2];
if (!videoId) {
  console.error('Kullanım: npx tsx scripts/try-translate-cached.ts <videoId>');
  process.exit(1);
}

const dir = join(config.dataDir, videoId);
const files = await readdir(dir);
const subFile = files.find((f) => f.endsWith('.json3'));
if (!subFile) {
  console.error(`${dir} içinde .json3 altyazı yok.`);
  process.exit(1);
}

const cues = parseJson3(await readFile(join(dir, subFile), 'utf8'));
const segments = buildSegments(cues);
console.log(`${cues.length} cue → ${segments.length} segment\n`);

const started = Date.now();
const domains = (process.argv[3] ?? 'general').split(',');
console.log(`sözlük: ${domains.join(' + ')}\n`);

const translations = await translateSegments(segments, {
  domains,
  onProgress: (done, total) => console.log(`  çeviri: ${done}/${total}`),
});
console.log(`\nSüre: ${((Date.now() - started) / 1000).toFixed(1)} sn`);

// Çevrilmeden kalan segmentler kaynak metinle aynı kalır — kaçak var mı bak
let untouched = 0;
let over = 0;
for (let i = 0; i < segments.length; i++) {
  if (translations[i] === segments[i]!.text) untouched++;
  const budget = charBudget(segments[i]!.end - segments[i]!.start);
  if ((translations[i]?.length ?? 0) > budget * 1.15) over++;
}

console.log(`Çevrilmemiş : ${untouched}/${segments.length}`);
console.log(`Bütçe aşımı : ${over}/${segments.length}\n`);

for (let i = 4; i < Math.min(8, segments.length); i++) {
  console.log(`TR: ${translations[i]}`);
}
