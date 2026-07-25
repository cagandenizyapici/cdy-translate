import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config.js';
import { run, runOrThrow } from '../util/proc.js';
import { execYtdlp } from './ytdlp.js';

/**
 * Altyazısı olmayan videolar için sesi indirir ve parçalara böler.
 *
 * Ses kasıtlı olarak agresif sıkıştırılıyor (16 kHz, mono, 32 kbps): konuşma
 * tanıma için fazlasıyla yeterli ama dosya boyutunu ~20 kat düşürüyor. Bu,
 * sesin istek gövdesine gömülebilmesini sağlıyor ve dosya yükleme API'sine
 * ihtiyaç bırakmıyor.
 */

/**
 * Bir parçanın süresi.
 *
 * 600 saniye denendi ve güvenilmez çıktı: model kaydın sonunu sessizce
 * düşürüyordu ve nerede bıraktığı her çalıştırmada değişiyordu (552, 523, 499).
 * Yani videonun son dakikaları hiç konuşmuyordu. 240 saniye kapsamayı tam
 * tutuyor. İstek sayısı artıyor ama ses token maliyeti süreye bağlı olduğu için
 * toplam kota tüketimi aynı kalıyor — sadece istek sayısı bölünüyor.
 */
export const CHUNK_SECONDS = 240;

let ffmpegChecked: boolean | null = null;

export async function hasFfmpeg(): Promise<boolean> {
  if (ffmpegChecked !== null) return ffmpegChecked;
  try {
    const result = await run(config.ffmpegCmd, ['-version']);
    ffmpegChecked = result.code === 0;
  } catch {
    ffmpegChecked = false;
  }
  return ffmpegChecked;
}

export class FfmpegMissingError extends Error {
  constructor() {
    super(
      'Bu videoda altyazı yok, sesten metin çıkarmak gerekiyor ama ffmpeg kurulu değil.\n' +
        'Kurulum: Windows → "winget install Gyan.FFmpeg", macOS → "brew install ffmpeg",\n' +
        'Linux → "sudo apt install ffmpeg". Kurduktan sonra sunucuyu yeniden başlat.',
    );
  }
}

/** Videonun sesini indirip konuşma tanımaya uygun tek bir mp3'e dönüştürür. */
export async function downloadAudio(videoId: string, workDir: string): Promise<string> {
  if (!(await hasFfmpeg())) throw new FfmpegMissingError();

  await execYtdlp([
    '-f',
    'bestaudio/best',
    '--extract-audio',
    '--audio-format',
    'mp3',
    // Konuşma için 16 kHz mono fazlasıyla yeterli; boyutu dramatik düşürüyor
    '--postprocessor-args',
    'ffmpeg:-ac 1 -ar 16000 -b:a 32k',
    '-o',
    join(workDir, 'audio.%(ext)s'),
    `https://www.youtube.com/watch?v=${videoId}`,
  ]);

  const path = join(workDir, 'audio.mp3');
  const info = await stat(path).catch(() => null);
  if (!info?.size) throw new Error('Ses indirilemedi.');
  return path;
}

/**
 * Sesi sabit süreli parçalara böler.
 *
 * Bölmenin iki nedeni var: uzun ses tek istekte hem boyut hem çıktı sınırını
 * zorluyor, ayrıca model uzun kayıtlarda zaman damgalarını kaydırıyor. Kısa
 * parçalarda kayma birikmiyor çünkü her parça sıfırdan başlıyor.
 */
export async function splitAudio(
  audioPath: string,
  workDir: string,
  chunkSeconds = CHUNK_SECONDS,
): Promise<string[]> {
  const pattern = join(workDir, 'chunk%03d.mp3');

  await runOrThrow(config.ffmpegCmd, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    audioPath,
    '-f',
    'segment',
    '-segment_time',
    String(chunkSeconds),
    '-c',
    'copy',
    pattern,
  ]);

  const files = (await readdir(workDir))
    .filter((f) => /^chunk\d+\.mp3$/.test(f))
    .sort();

  if (!files.length) throw new Error('Ses parçalara bölünemedi.');
  return files.map((f) => join(workDir, f));
}

/** Ses dosyasından belirli bir aralığı ayrı dosyaya çıkarır. */
export async function extractRange(
  audioPath: string,
  start: number,
  duration: number,
  outPath: string,
): Promise<string> {
  await runOrThrow(config.ffmpegCmd, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-ss',
    start.toFixed(2),
    '-i',
    audioPath,
    '-t',
    duration.toFixed(2),
    '-c',
    'copy',
    outPath,
  ]);
  return outPath;
}

/** Ses dosyasının süresini saniye cinsinden döndürür. */
export async function audioDuration(audioPath: string): Promise<number> {
  const result = await run(config.ffmpegCmd, ['-hide_banner', '-i', audioPath]);
  // ffmpeg süreyi stderr'e "Duration: 00:12:20.35" biçiminde yazar
  const match = /Duration:\s*(\d+):(\d+):(\d+\.?\d*)/.exec(result.stderr);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
