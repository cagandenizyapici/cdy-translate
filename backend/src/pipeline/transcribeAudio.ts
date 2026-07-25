import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { callGeminiWithRetry, TruncatedError } from './gemini.js';
import { downloadAudio, splitAudio, extractRange, audioDuration, CHUNK_SECONDS } from './audio.js';
import type { Cue } from '../types.js';

/**
 * Sesten zaman damgalı metin çıkarır.
 *
 * Altyazısı olmayan videolar için tek çözüm bu. Yan faydası da var: YouTube'un
 * otomatik altyazısı teknik terimleri bozuyor ("useState" → "UST state"),
 * modele sesi doğrudan dinletmek belirgin şekilde daha doğru sonuç veriyor.
 *
 * Zayıf noktası zaman damgaları: model bunları yaklaşık veriyor. Parçaları kısa
 * tutmak ve çıktıyı doğrulamak kaymayı sınırlıyor.
 */

const SYSTEM_PROMPT = `Sen bir konuşma çözümleme motorusun. Sana verilen ses kaydını KAYNAK DİLİNDE (çevirmeden) zaman damgalarıyla yazıya dök.

KURALLAR
1. Konuşmayı olduğu gibi yaz. ÇEVİRME. Ses İngilizceyse çıktı da İngilizce olsun.
2. Zaman damgaları saniye cinsinden ve BU SES KAYDININ BAŞINDAN itibaren olsun. Kayıt her zaman 0.0 saniyeden başlar.
3. Konuşmayı 3-8 saniyelik doğal ifadelere böl. Cümle ortasında bölmen gerekirse anlamlı bir yerden böl.
4. Noktalama kullan. Cümle sonlarını nokta, soru işareti veya ünlem ile bitir.
5. Teknik terimleri, ürün adlarını, marka adlarını ve program adlarını DOĞRU yaz. Telaffuzdan tahmin etme, bağlamdan doğrusunu çıkar. Bu görevin en önemli kısmı.
6. Müzik, sessizlik, alkış gibi konuşma olmayan bölümleri atla. Onlar için segment üretme.
7. Doldurma seslerini ("um", "uh") yazma.
8. Emin olmadığın bir kelimeyi bağlamdan en olası haliyle yaz, boş bırakma.

ÇIKTI BİÇİMİ
Sadece şu şemada JSON döndür, başka hiçbir şey yazma:
{"segments":[{"start":<saniye>,"end":<saniye>,"text":"<konuşulan metin>"}]}`;

interface RawSegment {
  start?: number;
  end?: number;
  text?: string;
}

/** Kesilen yanıttan tamamlanmış kayıtları tek tek toplar. */
function salvage(raw: string): RawSegment[] {
  const pattern =
    /\{\s*"start"\s*:\s*([\d.]+)\s*,\s*"end"\s*:\s*([\d.]+)\s*,\s*"text"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;

  const found: RawSegment[] = [];
  for (const match of raw.matchAll(pattern)) {
    try {
      found.push({
        start: Number(match[1]),
        end: Number(match[2]),
        text: JSON.parse(match[3]!) as string,
      });
    } catch {
      // Bozuk tek kayıt tüm kurtarmayı engellemesin
    }
  }
  return found;
}

function parse(raw: string): RawSegment[] {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    const data = JSON.parse(cleaned) as { segments?: RawSegment[] };
    return data.segments ?? [];
  } catch {
    return salvage(cleaned);
  }
}

/**
 * Model çıktısını güvenli hale getirir.
 *
 * Zaman damgaları yaklaşık geldiği için ham haliyle kullanmak riskli: sıra
 * bozulabiliyor, parça sınırını aşabiliyor veya bitiş başlangıçtan önce
 * gelebiliyor. Bunlar dublajda senkronu bozar, o yüzden burada düzeltiliyor.
 */
function sanitize(segments: RawSegment[], offset: number, limit: number): Cue[] {
  const cues: Cue[] = [];

  for (const segment of segments) {
    const text = segment.text?.trim();
    if (!text) continue;
    if (typeof segment.start !== 'number' || !Number.isFinite(segment.start)) continue;

    const start = Math.max(0, Math.min(segment.start, limit));
    let end =
      typeof segment.end === 'number' && Number.isFinite(segment.end)
        ? Math.min(segment.end, limit)
        : start + 3;
    if (end <= start) end = start + 2;

    const previous = cues[cues.length - 1];
    // Örtüşme: önceki segmenti kısalt, sırayı koru
    if (previous && start < previous.end) previous.end = Math.max(previous.start + 0.3, start);
    if (previous && start < previous.start) continue;

    cues.push({ start: offset + start, end: offset + end, text });
  }

  return cues;
}

/** Kuyruğun tamamlanmamış sayılması için gereken en küçük boşluk (saniye). */
const TAIL_GAP_THRESHOLD = 15;

async function askModel(chunkPath: string): Promise<string> {
  const data = await readFile(chunkPath);
  try {
    return await callGeminiWithRetry({
      system: SYSTEM_PROMPT,
      parts: [
        { inlineData: { mimeType: 'audio/mpeg', data: data.toString('base64') } },
        { text: 'Bu ses kaydını yukarıdaki kurallara göre yazıya dök.' },
      ],
      temperature: 0.1,
    });
  } catch (err) {
    // Kesilme olsa bile parçanın başındaki metin sağlam; onu kurtar
    if (!(err instanceof TruncatedError)) throw err;
    console.warn(`[ses] ${basename(chunkPath)} yanıtı kesildi, kısmi sonuç kullanılıyor.`);
    return err.partial;
  }
}

/**
 * Tek bir ses parçasını zaman damgalı metne çevirir.
 *
 * Model uzun kayıtlarda sonu sessizce düşürebiliyor: 600 saniyelik bir parçada
 * 552. saniyede durup hata vermeden bitirdiği görüldü. Bu, videonun bir
 * bölümünün hiç konuşmaması demek. Kapsanmayan kuyruğu ayrı bir dosyaya kesip
 * bir kez daha soruyoruz.
 */
export async function transcribeChunk(
  chunkPath: string,
  offset: number,
  allowTailRetry = true,
): Promise<Cue[]> {
  const duration = (await audioDuration(chunkPath)) || CHUNK_SECONDS;
  const cues = sanitize(parse(await askModel(chunkPath)), offset, duration);

  if (!allowTailRetry || !cues.length) return cues;

  const covered = cues[cues.length - 1]!.end - offset;
  const gap = duration - covered;
  if (gap < TAIL_GAP_THRESHOLD) return cues;

  console.warn(
    `[ses] ${basename(chunkPath)}: son ${gap.toFixed(0)} sn çözümlenmemiş, kuyruk tekrar deneniyor.`,
  );

  const tailPath = chunkPath.replace(/\.mp3$/, '-tail.mp3');
  await extractRange(chunkPath, covered, gap, tailPath);
  // Kuyruk için tekrar denemeye izin verme: sonsuz zincire dönüşmesin
  const tailCues = await transcribeChunk(tailPath, offset + covered, false);

  // Boş dönmesi içerik kaybı demek; sessizce yutulmasın
  if (!tailCues.length) {
    console.warn(`[ses] ${basename(chunkPath)}: kuyruk denemesi de boş döndü, ${gap.toFixed(0)} sn kayıp.`);
  } else {
    console.warn(`[ses] ${basename(chunkPath)}: kuyruktan ${tailCues.length} segment kurtarıldı.`);
  }

  return [...cues, ...tailCues];
}

export interface TranscribeOptions {
  onProgress?: (done: number, total: number) => void;
}

/** Videonun sesini indirip zaman damgalı metne çevirir. */
export async function transcribeFromAudio(
  videoId: string,
  workDir: string,
  options: TranscribeOptions = {},
): Promise<Cue[]> {
  const audioPath = await downloadAudio(videoId, workDir);
  const chunks = await splitAudio(audioPath, workDir);

  const cues: Cue[] = [];

  for (let i = 0; i < chunks.length; i++) {
    cues.push(...(await transcribeChunk(chunks[i]!, i * CHUNK_SECONDS)));
    options.onProgress?.(i + 1, chunks.length);
  }

  if (!cues.length) throw new Error('Sesten hiç konuşma çıkarılamadı.');
  return cues;
}
