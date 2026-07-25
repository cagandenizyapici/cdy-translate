/**
 * Altyazı indirme + ayrıştırma + segmentleme adımlarını LLM'e dokunmadan dener.
 *   npx tsx scripts/try-captions.ts <youtube-url-veya-id>
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVideoId, fetchVideoInfo, downloadCaptions } from '../src/pipeline/ytdlp.js';
import { buildSegments, charBudget } from '../src/pipeline/segment.js';

const input = process.argv[2];
if (!input) {
  console.error('Kullanım: npx tsx scripts/try-captions.ts <url>');
  process.exit(1);
}

const videoId = parseVideoId(input);
if (!videoId) {
  console.error('Video kimliği çözülemedi.');
  process.exit(1);
}

const dir = await mkdtemp(join(tmpdir(), 'ytdub-'));
try {
  const info = await fetchVideoInfo(videoId);
  console.log(`Başlık   : ${info.title}`);
  console.log(`Süre     : ${Math.round(info.duration / 60)} dk`);
  console.log(`Elle     : ${info.manualSubs.slice(0, 6).join(', ') || '(yok)'}`);
  console.log(`Otomatik : ${info.autoSubs.slice(0, 6).join(', ') || '(yok)'}`);

  const captions = await downloadCaptions(info, 'en', dir);
  if (!captions) {
    console.log('\nİngilizce altyazı yok.');
    process.exit(0);
  }

  console.log(`\nHam cue sayısı : ${captions.cues.length} (${captions.auto ? 'otomatik' : 'elle'})`);
  const segments = buildSegments(captions.cues);
  console.log(`Segment sayısı : ${segments.length}`);
  console.log(
    `Ortalama süre  : ${(segments.reduce((s, x) => s + (x.end - x.start), 0) / segments.length).toFixed(1)} sn\n`,
  );

  for (const seg of segments.slice(2, 12)) {
    const dur = (seg.end - seg.start).toFixed(1);
    console.log(`[${seg.start.toFixed(1)}s +${dur}s | bütçe ${charBudget(seg.end - seg.start)}]`);
    console.log(`  ${seg.text}\n`);
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
