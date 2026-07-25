import type { Cue } from '../types.js';

/**
 * Altyazı parçalarını seslendirilebilir cümlelere birleştirir.
 *
 * Bu adım kalite için kritik: ham altyazı satırları ("and then we're going to",
 * "add a new component") tek başına çevrilirse anlamsız Türkçe çıkar. Cümle
 * bütünlüğü hem çeviriyi hem de TTS tonlamasını belirgin şekilde düzeltir.
 *
 * Otomatik altyazılarda noktalama olmadığı için sessizlik boşlukları ve süre
 * sınırları ikincil bölme sinyali olarak kullanılır.
 */
export interface SegmentOptions {
  /** Bu süreyi aşan segment zorla bölünür (saniye) */
  maxDuration: number;
  /** Bu kadar sessizlik cümle sonu sayılır (saniye) */
  gapThreshold: number;
  /** Bundan kısa segmentler bir sonrakiyle birleştirilir (saniye) */
  minDuration: number;
}

const DEFAULTS: SegmentOptions = {
  // Dublajda 4-8 sn'lik parçalar en iyi sonucu veriyor: TTS tonlaması doğal
  // kalıyor ve ileri sarmada senkron hızlı toparlanıyor.
  maxDuration: 8,
  gapThreshold: 0.8,
  minDuration: 1.2,
};

const SENTENCE_END = /[.!?]["')\]]?\s*$/;

export function buildSegments(cues: Cue[], options: Partial<SegmentOptions> = {}): Cue[] {
  const opts = { ...DEFAULTS, ...options };
  if (cues.length === 0) return [];

  const segments: Cue[] = [];
  let current: Cue | null = null;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]!;

    // Sınırı aşacaksa cue'yu EKLEMEDEN önce kapat. Sonradan kontrol etmek
    // segmentlerin maxDuration'ı bir cue boyu aşmasına yol açıyordu.
    if (current && cue.end - current.start > opts.maxDuration) {
      segments.push(current);
      current = null;
    }

    if (!current) {
      current = { start: cue.start, end: cue.end, text: cue.text };
    } else {
      current.text = `${current.text} ${cue.text}`.replace(/\s+/g, ' ').trim();
      current.end = cue.end;
    }

    const next = cues[i + 1];
    const gapToNext = next ? next.start - current.end : Infinity;
    const duration = current.end - current.start;

    const shouldBreak =
      !next ||
      SENTENCE_END.test(current.text) ||
      gapToNext >= opts.gapThreshold ||
      duration >= opts.maxDuration;

    if (shouldBreak && duration >= opts.minDuration) {
      segments.push(current);
      current = null;
    } else if (shouldBreak && !next) {
      // Son parça çok kısa: öncekine yapıştır, tek başına bırakma
      const prev = segments[segments.length - 1];
      if (prev) {
        prev.text = `${prev.text} ${current.text}`.trim();
        prev.end = current.end;
      } else {
        segments.push(current);
      }
      current = null;
    }
  }

  return segments;
}

/**
 * Bir segmentin Türkçe karşılığı için karakter bütçesi.
 *
 * Türkçe konuşma hızı doğal tempoda ~14 karakter/saniye. Çeviri motoruna bu
 * bütçeyi vermek, dublajın videonun gerisine düşmesini kaynağında engeller —
 * sonradan hız oynamaktan çok daha iyi sonuç verir.
 */
export function charBudget(durationSeconds: number, charsPerSecond = 14): number {
  return Math.max(20, Math.round(durationSeconds * charsPerSecond));
}
