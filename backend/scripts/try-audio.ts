/**
 * Ses → metin adımını tek parçayla dener (kotayı korumak için).
 *   npx tsx scripts/try-audio.ts <youtube-url>
 */
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../src/config.js';
import { parseVideoId } from '../src/pipeline/ytdlp.js';
import { hasFfmpeg, downloadAudio, splitAudio, CHUNK_SECONDS } from '../src/pipeline/audio.js';
import { transcribeChunk } from '../src/pipeline/transcribeAudio.js';

const videoId = parseVideoId(process.argv[2] ?? '');
if (!videoId) {
  console.error('Kullanım: npx tsx scripts/try-audio.ts <youtube-url>');
  process.exit(1);
}

console.log(`ffmpeg: ${(await hasFfmpeg()) ? 'var' : 'YOK'}`);

const dir = join(config.dataDir, `${videoId}-audiotest`);
await mkdir(dir, { recursive: true });

console.log('Ses indiriliyor…');
const started = Date.now();
const audioPath = await downloadAudio(videoId, dir);
const size = (await stat(audioPath)).size;
console.log(`Ses hazır: ${(size / 1024 / 1024).toFixed(1)} MB (${((Date.now() - started) / 1000).toFixed(0)} sn)`);

const chunks = await splitAudio(audioPath, dir);
console.log(`${chunks.length} parça (${CHUNK_SECONDS / 60} dk/parça)\n`);

console.log('İlk parça çözümleniyor…');
const t0 = Date.now();
const cues = await transcribeChunk(chunks[0]!, 0);
console.log(`${cues.length} segment, ${((Date.now() - t0) / 1000).toFixed(0)} sn\n`);

// Zaman damgaları tutarlı mı? Dublaj senkronu buna bağlı.
let disordered = 0;
for (let i = 1; i < cues.length; i++) {
  if (cues[i]!.start < cues[i - 1]!.start) disordered++;
}
const avg = cues.reduce((s, c) => s + (c.end - c.start), 0) / cues.length;
const covered = cues[cues.length - 1]?.end ?? 0;
const ratio = (covered / CHUNK_SECONDS) * 100;
console.log(`Sıra bozukluğu : ${disordered}`);
console.log(`Ortalama süre  : ${avg.toFixed(1)} sn`);
console.log(`KAPSAMA        : ${covered.toFixed(0)}/${CHUNK_SECONDS} sn (%${ratio.toFixed(0)})\n`);

for (const cue of cues.slice(0, 8)) {
  console.log(`[${cue.start.toFixed(1)} → ${cue.end.toFixed(1)}] ${cue.text}`);
}
