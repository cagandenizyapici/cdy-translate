/**
 * Sözlük alanı tespitini ağa çıkmadan dener.
 * Gerçek video denemek için: npx tsx scripts/try-detect.ts <youtube-url>
 */
import { detectDomains } from '../src/pipeline/glossary.js';
import { parseVideoId, fetchVideoInfo } from '../src/pipeline/ytdlp.js';

const empty = { title: '', description: '', tags: [] as string[], categories: [] as string[], channel: '' };

const cases = [
  {
    name: 'Suluboya eğitimi',
    signals: { ...empty, title: 'Easy Watercolor Painting for Beginners', tags: ['watercolor', 'art'], channel: 'Art Studio' },
    expect: 'art',
  },
  {
    name: 'React dersi',
    signals: { ...empty, title: 'ALL React Hooks Explained in 12 Minutes', tags: ['react', 'javascript'], channel: 'Code Academy' },
    expect: 'software',
  },
  {
    name: 'Dijital çizim',
    signals: { ...empty, title: 'How I Draw Characters in Procreate', tags: ['digital art', 'illustration'] },
    expect: 'art',
  },
  {
    name: 'Alakasız içerik',
    signals: { ...empty, title: 'My Morning Routine 2026', tags: ['vlog', 'lifestyle'] },
    expect: 'general',
  },
  {
    name: 'Tuzak: "start" içinde "art" geçiyor',
    signals: { ...empty, title: 'Getting Started With Your Startup', tags: ['business'] },
    expect: 'general',
  },
  // --- Alanlar arası çakışma: aynı kelimeler birden fazla sözlükte geçiyor ---
  {
    name: 'Çakışma: portre + fotoğraf',
    signals: { ...empty, title: 'Portrait Photography Lighting Tips', tags: ['photography', 'camera'] },
    expect: 'photography',
  },
  {
    name: 'Çakışma: manzara + resim',
    signals: { ...empty, title: 'Watercolor Landscape Painting Tutorial', tags: ['watercolor'] },
    expect: 'art',
  },
  {
    name: 'Çakışma: color grading her ikisinde',
    signals: { ...empty, title: 'Color Grading in DaVinci Resolve', tags: ['video editing'] },
    expect: 'video-editing',
  },
  {
    name: 'Kurgu yazılımı',
    signals: { ...empty, title: 'How I Edit My Videos in Premiere Pro', tags: ['filmmaking'] },
    expect: 'video-editing',
  },
];

const url = process.argv[2];
if (url) {
  const videoId = parseVideoId(url);
  if (!videoId) {
    console.error('Geçerli bir YouTube linki değil.');
    process.exit(1);
  }
  const info = await fetchVideoInfo(videoId);
  const domains = await detectDomains({
    title: info.title,
    description: info.description,
    tags: info.tags,
    categories: info.categories,
    channel: info.channel,
  });
  console.log(`Başlık   : ${info.title}`);
  console.log(`Etiketler: ${info.tags.slice(0, 8).join(', ') || '(yok)'}`);
  console.log(`Seçilen  : ${domains.join(' + ')}`);
} else {
  let failed = 0;
  for (const testCase of cases) {
    const domains = await detectDomains(testCase.signals);
    const ok = domains[0] === testCase.expect;
    if (!ok) failed++;
    console.log(
      `${ok ? '✓' : '✗'} ${testCase.name.padEnd(38)} → ${domains.join(' + ').padEnd(18)} (beklenen: ${testCase.expect})`,
    );
  }
  console.log(failed === 0 ? '\nHepsi geçti.' : `\n${failed} test başarısız.`);
  process.exit(failed === 0 ? 0 : 1);
}
