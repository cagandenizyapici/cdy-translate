/** Tail dosyasını gerçek transcribeChunk yolundan geçirir ve nerede kaybolduğunu gösterir. */
import { transcribeChunk } from '../src/pipeline/transcribeAudio.js';
import { audioDuration } from '../src/pipeline/audio.js';

const path = process.argv[2];
if (!path) {
  console.error('Kullanım: npx tsx scripts/debug-tail.ts <mp3-yolu>');
  process.exit(1);
}

const duration = await audioDuration(path);
console.log(`audioDuration() → ${duration.toFixed(2)} sn`);
if (!duration) console.log('  !! süre okunamadı, sanitize limiti yanlış olacak');

const cues = await transcribeChunk(path, 0, false);
console.log(`transcribeChunk() → ${cues.length} segment`);

for (const cue of cues.slice(0, 4)) {
  console.log(`  [${cue.start.toFixed(1)} → ${cue.end.toFixed(1)}] ${cue.text.slice(0, 60)}`);
}
