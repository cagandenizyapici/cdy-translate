import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config.js';
import { run, type RunResult } from '../util/proc.js';
import { resolveYtdlp } from '../util/ytdlpBin.js';
import type { Cue } from '../types.js';

export interface VideoInfo {
  id: string;
  title: string;
  duration: number;
  /** Sözlük alanı tespitinde kullanılan sinyaller */
  description: string;
  tags: string[];
  categories: string[];
  channel: string;
  /** Yükleyicinin elle girdiği altyazı dilleri */
  manualSubs: string[];
  /** YouTube'un otomatik ürettiği altyazı dilleri */
  autoSubs: string[];
}

/* -------------------------------------------------------------------------- */
/* yt-dlp çağrı yönetimi                                                       */
/* -------------------------------------------------------------------------- */

/*
 * YouTube altyazı indirmelerini hız sınırlıyor ve arka arkaya birkaç video
 * çevirmeye çalışınca "HTTP Error 429" ile kapıyı kapatıyor. Üç önlem:
 *
 *   1. Çağrıları sıraya alıyoruz — aynı anda birden çok istek gitmiyor.
 *   2. Ardışık çağrılar arasında en az MIN_GAP_MS bekliyoruz.
 *   3. 429 gelirse üstel geri çekilmeyle tekrar deniyoruz.
 *
 * Ayrıca yt-dlp'nin kendi --retries / --sleep-requests bayraklarını da açıyoruz.
 */

const MIN_GAP_MS = 1500;
const MAX_ATTEMPTS = 3;
const BASE_ARGS = ['--no-warnings', '--retries', '3', '--retry-sleep', '5'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastRunAt = 0;
let tail: Promise<unknown> = Promise.resolve();

/** Çağrıları tek sıraya dizer, böylece paralel işler YouTube'u yormaz. */
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const result = tail.then(fn, fn);
  tail = result.catch(() => undefined);
  return result;
}

function isRateLimited(result: RunResult): boolean {
  return /HTTP Error 429|Too Many Requests/i.test(result.stderr + result.stdout);
}

export async function execYtdlp(args: string[]): Promise<RunResult> {
  const bin = await resolveYtdlp(config.ytdlpCmd);

  return serialize(async () => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const wait = MIN_GAP_MS - (Date.now() - lastRunAt);
      if (wait > 0) await sleep(wait);

      const result = await run(bin, [...BASE_ARGS, ...args]);
      lastRunAt = Date.now();

      if (result.code === 0) return result;

      if (isRateLimited(result) && attempt < MAX_ATTEMPTS - 1) {
        await sleep(8000 * 2 ** attempt);
        continue;
      }

      if (isRateLimited(result)) {
        throw new Error(
          'YouTube istekleri geçici olarak sınırladı (429). Birkaç dakika bekleyip ' +
            'tekrar dene — arka arkaya çok fazla video çevirmek bu sınırı tetikliyor.',
        );
      }

      const detail = (result.stderr || result.stdout).trim().split('\n').slice(-4).join('\n');
      throw new Error(`yt-dlp başarısız (çıkış ${result.code}):\n${detail}`);
    }
    throw new Error('yt-dlp: beklenmeyen durum.');
  });
}

/* -------------------------------------------------------------------------- */

/** Her türlü YouTube URL biçiminden 11 karakterlik video kimliğini çıkarır. */
export function parseVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[\w-]{11}$/.test(trimmed)) return trimmed;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const host = url.hostname.replace(/^www\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }
  if (host.endsWith('youtube.com')) {
    const v = url.searchParams.get('v');
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    if (m?.[1]) return m[1];
  }
  return null;
}

export async function fetchVideoInfo(videoId: string): Promise<VideoInfo> {
  const { stdout } = await execYtdlp([
    '--dump-single-json',
    '--skip-download',
    `https://www.youtube.com/watch?v=${videoId}`,
  ]);

  const data = JSON.parse(stdout) as {
    id: string;
    title: string;
    duration?: number;
    description?: string;
    tags?: string[];
    categories?: string[];
    channel?: string;
    uploader?: string;
    subtitles?: Record<string, unknown>;
    automatic_captions?: Record<string, unknown>;
  };

  return {
    id: data.id,
    title: data.title,
    duration: data.duration ?? 0,
    description: data.description ?? '',
    tags: data.tags ?? [],
    categories: data.categories ?? [],
    channel: data.channel ?? data.uploader ?? '',
    manualSubs: Object.keys(data.subtitles ?? {}),
    autoSubs: Object.keys(data.automatic_captions ?? {}),
  };
}

/**
 * Altyazıyı json3 biçiminde indirir. Elle girilmiş altyazı varsa onu tercih eder.
 *
 * `info` dışarıdan veriliyor: daha önce burada yeniden çekiliyordu ve bu, her iş
 * için YouTube'a gereksiz bir üçüncü istek gönderip 429 sınırını hızlandırıyordu.
 */
export async function downloadCaptions(
  info: VideoInfo,
  lang: string,
  workDir: string,
): Promise<{ cues: Cue[]; auto: boolean } | null> {
  const pickLang = (available: string[]): string | null =>
    available.find((l) => l === lang) ?? available.find((l) => l.startsWith(`${lang}-`)) ?? null;

  const manual = pickLang(info.manualSubs);
  const auto = manual ? null : pickLang(info.autoSubs);
  const chosen = manual ?? auto;
  if (!chosen) return null;

  await execYtdlp([
    '--skip-download',
    manual ? '--write-subs' : '--write-auto-subs',
    '--sub-langs',
    chosen,
    '--sub-format',
    'json3',
    '--sleep-requests',
    '1',
    '-o',
    join(workDir, '%(id)s.%(ext)s'),
    `https://www.youtube.com/watch?v=${info.id}`,
  ]);

  const files = await readdir(workDir);
  const subFile = files.find((f) => f.endsWith('.json3'));
  if (!subFile) return null;

  const cues = parseJson3(await readFile(join(workDir, subFile), 'utf8'));
  return cues.length ? { cues, auto: !manual } : null;
}

/**
 * YouTube'un json3 altyazı biçimini ayrıştırır.
 *
 * Otomatik altyazılarda "kayan pencere" etkisi vardır: aynı cümle, kelime kelime
 * büyüyerek birden çok kez tekrarlanır. Bu olayların `aAppend: 1` bayrağı olur;
 * onları atlamak gerçek satırları bırakır.
 */
export function parseJson3(raw: string): Cue[] {
  const data = JSON.parse(raw) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      aAppend?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };

  const cues: Cue[] = [];
  for (const event of data.events ?? []) {
    if (event.aAppend === 1 || !event.segs) continue;

    const text = event.segs
      .map((s) => s.utf8 ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;

    const start = (event.tStartMs ?? 0) / 1000;
    const end = start + (event.dDurationMs ?? 0) / 1000;

    // Güvenlik ağı: bayrak eksikse aynı metnin arka arkaya tekrarını ele
    const prev = cues[cues.length - 1];
    if (prev && prev.text === text) {
      prev.end = Math.max(prev.end, end);
      continue;
    }
    cues.push({ start, end, text });
  }
  return cues;
}
