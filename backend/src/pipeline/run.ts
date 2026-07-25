import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.js';
import { fetchVideoInfo, downloadCaptions } from './ytdlp.js';
import { buildSegments } from './segment.js';
import { translateSegments } from './translate.js';
import { resolveDomains } from './glossary.js';
import { transcribeFromAudio } from './transcribeAudio.js';
import type { DubManifest, DubSegment, JobStatus } from '../types.js';

export type ProgressFn = (patch: Partial<JobStatus>) => void;

function videoDir(videoId: string): string {
  return join(config.dataDir, videoId);
}

export function manifestPath(videoId: string): string {
  return join(videoDir(videoId), 'manifest.json');
}

export async function readManifest(videoId: string): Promise<DubManifest | null> {
  const path = manifestPath(videoId);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, 'utf8')) as DubManifest;
  } catch {
    return null;
  }
}

/**
 * Bir videoyu uçtan uca dublaj manifestine dönüştürür.
 *
 * Şu an metin kaynağı YouTube altyazısı. Whisper adımı aynı `Cue[]` arayüzünü
 * döndüreceği için buraya tek dosyalık bir ek olarak takılacak.
 */
export async function runPipeline(
  videoId: string,
  onProgress: ProgressFn,
): Promise<DubManifest> {
  const dir = videoDir(videoId);
  await mkdir(dir, { recursive: true });

  // Kullanıcıya gösterilen mesajlar bilerek üç aşamaya indirgendi: hazırlanıyor,
  // çevriliyor, hazır. Ara adımların teknik adları (segmentleme, manifest) bilgi
  // vermiyor, sadece kalabalık yapıyordu.
  onProgress({ stage: 'fetching-info', progress: 5, message: 'Çeviriye hazırlanıyor…' });
  const info = await fetchVideoInfo(videoId);

  onProgress({ stage: 'transcribing', progress: 15, message: 'Çeviriye hazırlanıyor…' });
  const captions = await downloadCaptions(info, 'en', dir);

  let cues;
  let transcriptSource: DubManifest['transcriptSource'];

  if (captions) {
    cues = captions.cues;
    transcriptSource = captions.auto ? 'captions-auto' : 'captions-manual';
  } else if (config.asrMode === 'off') {
    throw new Error(
      'Bu videoda İngilizce altyazı yok ve sesten metin çıkarma kapalı ' +
        '(.env → ASR_MODE=auto ile açabilirsin).',
    );
  } else {
    // Altyazı yoksa sesi dinleyerek metni kendimiz çıkarıyoruz. Altyazıdan
    // yavaş ve kota tüketiyor, o yüzden yalnızca gerektiğinde devreye giriyor.
    // Bu yol dakikalar sürebiliyor; kullanıcı neden beklediğini bilsin
    onProgress({ progress: 18, message: 'Altyazısı yok, ses dinleniyor…' });
    cues = await transcribeFromAudio(videoId, dir, {
      onProgress: (done, total) => {
        onProgress({
          progress: 18 + Math.round((done / total) * 12),
          message: 'Altyazısı yok, ses dinleniyor…',
        });
      },
    });
    transcriptSource = 'audio';
  }

  onProgress({ stage: 'segmenting', progress: 30, message: 'Çeviriye hazırlanıyor…' });
  const segments = buildSegments(cues);
  if (segments.length === 0) throw new Error('Hiç segment çıkarılamadı.');

  // Sözlük alanını videonun kendisinden çıkar: sanat videosunda yazılım
  // terimleri, yazılım videosunda sanat terimleri kaliteyi düşürüyor.
  const domains = await resolveDomains({
    title: info.title,
    description: info.description,
    tags: info.tags,
    categories: info.categories,
    channel: info.channel,
  });

  onProgress({ stage: 'translating', progress: 35, message: 'Çevriliyor…' });
  const translations = await translateSegments(segments, {
    domains,
    onProgress: (done, total) => {
      onProgress({
        progress: 35 + Math.round((done / total) * 60),
        message: 'Çevriliyor…',
      });
    },
  });

  const dubSegments: DubSegment[] = segments.map((cue, i) => ({
    id: i,
    start: cue.start,
    end: cue.end,
    source: cue.text,
    text: translations[i] ?? cue.text,
  }));

  const manifest: DubManifest = {
    version: 1,
    videoId,
    title: info.title,
    duration: info.duration,
    sourceLang: 'en',
    targetLang: 'tr',
    transcriptSource,
    glossaryDomains: domains,
    createdAt: new Date().toISOString(),
    segments: dubSegments,
  };

  await writeFile(manifestPath(videoId), JSON.stringify(manifest, null, 2), 'utf8');
  onProgress({ stage: 'done', progress: 100, message: 'Çeviri hazır' });
  return manifest;
}
