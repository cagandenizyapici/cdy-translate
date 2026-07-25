import { config, assertTranslatorConfigured } from '../config.js';
import { charBudget } from './segment.js';
import { loadGlossary, type Glossary } from './glossary.js';
import { callGeminiWithRetry, HttpError, TruncatedError } from './gemini.js';
import type { Cue } from '../types.js';

function buildSystemPrompt(g: Glossary): string {
  const list = (entries: Record<string, string>) =>
    Object.entries(entries)
      .map(([from, to]) => `  "${from}" → "${to}"`)
      .join('\n');

  // Boş bölümler prompt'a hiç girmesin: kuralsız başlık modeli kafası karıştırıyor
  const sections: string[] = [];

  if (g.keepInEnglish.length) {
    sections.push(
      `TERİMLER — ÇEVİRME, İNGİLİZCE BIRAK\n` +
        `Türkçe ekleri kesme işaretiyle ekle ("layer'ı", "glaze'ler", "render aldık").\n` +
        g.keepInEnglish.join(', '),
    );
  }

  if (Object.keys(g.phrases).length) {
    sections.push(
      `TERİMLER — BU KARŞILIKLARI KULLAN\n` +
        `Bunlar alanın yerleşik Türkçe karşılıkları. Kelimesi kelimesine çeviri YAPMA,\n` +
        `aşağıdaki karşılığı kullan. Ekleri Türkçe dilbilgisine göre çek.\n` +
        list(g.phrases),
    );
  }

  if (Object.keys(g.asrFixes).length) {
    sections.push(
      `OTOMATİK ALTYAZI HATALARI\n` +
        `Kaynak metin konuşma tanımadan gelmiş olabilir ve terimleri bozuk yazmış olabilir.\n` +
        `Bağlamdan doğrusunu çıkar ve düzelt. Aynı mantığı listede olmayan benzer\n` +
        `bozulmalara da uygula:\n` +
        list(g.asrFixes),
    );
  }

  return `Sen eğitim videolarını İngilizceden Türkçeye çeviren profesyonel bir dublaj çevirmenisin.

TEMEL KURALLAR
1. Çıktı SESLENDİRİLECEK. Yazı dili değil, akıcı konuşma Türkçesi kullan. Bir eğitmenin ağzından doğal çıkacak cümleler kur.
2. Her segmentin bir karakter bütçesi var. Türkçe İngilizceden uzundur; bütçeyi aşarsan dublaj videonun gerisine düşer. Gereksiz kelimeleri at, anlamı koru. Bütçe bir üst sınırdır, kısa olması sorun değil.
3. Sayıları, marka ve ürün adlarını, dosya adlarını ve URL'leri olduğu gibi bırak.
4. Segment sayısını ASLA değiştirme. Her girdi segmenti için tam olarak bir çıktı üret, aynı sırayla.
5. Bir segment yarım cümleyle bitiyorsa Türkçesini de yarım bırak — sonraki segment devam ettirecek. Cümleyi tamamlamaya çalışma.
6. Konuşmacının tonunu koru: samimi ve öğretici. İzleyiciye "siz" diye hitap et.
7. Doldurma seslerini ("um", "uh", "you know") at.
8. Kaynak metinde noktalama yoksa cümle sınırlarını sen çıkar ve Türkçe çeviriyi doğru noktalamayla yaz. Noktalama TTS tonlamasını belirler.

${sections.join('\n\n')}

ÇIKTI BİÇİMİ
Sadece şu şemada JSON döndür, başka hiçbir şey yazma:
{"segments":[{"i":<girdideki id>,"tr":"<Türkçe çeviri>"}]}`;
}

interface Chunk {
  items: Cue[];
  startIndex: number;
}

function chunkSegments(segments: Cue[], size: number): Chunk[] {
  const chunks: Chunk[] = [];
  for (let i = 0; i < segments.length; i += size) {
    chunks.push({ items: segments.slice(i, i + size), startIndex: i });
  }
  return chunks;
}

function buildUserPrompt(chunk: Chunk, previousTranslations: string[]): string {
  const context = previousTranslations.slice(-3);
  const contextBlock = context.length
    ? `ÖNCEKİ SEGMENTLERİN ÇEVİRİSİ (yalnızca bağlam için, tekrar çevirme):\n${context.map((t) => `- ${t}`).join('\n')}\n\n`
    : '';

  const lines = chunk.items.map((cue, offset) => {
    const id = chunk.startIndex + offset;
    const budget = charBudget(cue.end - cue.start);
    return `[${id}] (bütçe: ${budget} karakter) ${cue.text}`;
  });

  return `${contextBlock}ÇEVİRİLECEK SEGMENTLER:\n${lines.join('\n')}`;
}

async function callOpenAI(system: string, user: string): Promise<string> {
  const res = await fetch(`${config.openaiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.openaiApiKey}`,
    },
    body: JSON.stringify({
      model: config.openaiModel,
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });

  if (!res.ok) {
    throw new HttpError(res.status, `OpenAI ${res.status}: ${(await res.text()).slice(0, 400)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error('OpenAI boş yanıt döndürdü.');
  return text;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sağlayıcıya göre doğru çağrıyı yapar; Gemini tarafını ortak katman yönetiyor. */
async function callWithRetry(system: string, user: string, attempts = 3): Promise<string> {
  if (config.translateProvider === 'gemini') {
    return callGeminiWithRetry({ system, parts: [{ text: user }] });
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await callOpenAI(system, user);
    } catch (err) {
      lastError = err;
      const retryable = err instanceof HttpError ? err.status >= 500 : true;
      if (!retryable || attempt === attempts - 1) break;
      await sleep(2000 * 2 ** attempt);
    }
  }
  throw lastError;
}

/**
 * Eksik/bozuk JSON'dan tamamlanmış kayıtları tek tek toplar.
 *
 * Yanıt kesildiğinde JSON.parse tüm parçayı çöpe atıyor — oysa kesilme noktasına
 * kadarki yüzlerce çeviri sapasağlam. Bunları kurtarmak, yeniden istek atmayı
 * (dolayısıyla kota harcamayı) gereksiz kılıyor.
 */
function salvageResponse(raw: string): Map<number, string> {
  const map = new Map<number, string>();
  const pattern = /\{\s*"i"\s*:\s*(\d+)\s*,\s*"tr"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;

  for (const match of raw.matchAll(pattern)) {
    const id = Number(match[1]);
    try {
      const text = JSON.parse(match[2]!) as string;
      if (text.trim()) map.set(id, text.trim());
    } catch {
      // Tek bir bozuk kayıt tüm kurtarmayı engellemesin
    }
  }
  return map;
}

function parseResponse(raw: string): Map<number, string> {
  // Model bazen JSON'u kod bloğuna sarar
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');

  try {
    const data = JSON.parse(cleaned) as { segments?: Array<{ i?: number; tr?: string }> };
    const map = new Map<number, string>();
    for (const item of data.segments ?? []) {
      if (typeof item.i === 'number' && typeof item.tr === 'string') {
        map.set(item.i, item.tr.trim());
      }
    }
    return map;
  } catch {
    return salvageResponse(cleaned);
  }
}

/** Bu boyutun altında bölmeye devam etmek anlamsız; kurtarılanla yetiniriz. */
const MIN_CHUNK = 15;

/**
 * Bir parçayı çevirir; model çıktı sınırında kesilirse parçayı ikiye bölüp
 * yeniden dener. Kesilene kadar üretilmiş çeviriler korunur, böylece bölme
 * yalnızca eksik kalan kısmın maliyetini doğurur.
 */
async function translateChunk(
  chunk: Chunk,
  system: string,
  recent: string[],
): Promise<Map<number, string>> {
  try {
    const raw = await callWithRetry(system, buildUserPrompt(chunk, recent));
    return parseResponse(raw);
  } catch (err) {
    if (!(err instanceof TruncatedError)) throw err;

    const salvaged = salvageResponse(err.partial);
    if (chunk.items.length <= MIN_CHUNK) return salvaged;

    console.warn(
      `[çeviri] yanıt kesildi; ${salvaged.size}/${chunk.items.length} çeviri kurtarıldı, ` +
        'parça ikiye bölünüyor.',
    );

    const mid = Math.ceil(chunk.items.length / 2);
    const first = await translateChunk(
      { items: chunk.items.slice(0, mid), startIndex: chunk.startIndex },
      system,
      recent,
    );
    const second = await translateChunk(
      { items: chunk.items.slice(mid), startIndex: chunk.startIndex + mid },
      system,
      recent,
    );
    // Tam çeviriler kurtarılan kısmi sonuçların üzerine yazar
    return new Map([...salvaged, ...first, ...second]);
  }
}

export interface TranslateOptions {
  /** Yüklenecek sözlük alanları; verilmezse yalnızca genel sözlük kullanılır. */
  domains?: string[];
  chunkSize?: number;
  onProgress?: (done: number, total: number) => void;
}

export async function translateSegments(
  segments: Cue[],
  options: TranslateOptions = {},
): Promise<string[]> {
  assertTranslatorConfigured();

  const glossary = await loadGlossary(options.domains ?? ['general']);
  const system = buildSystemPrompt(glossary);
  // Parça başına segment sayısı doğrudan kota tüketimini belirliyor: ücretsiz
  // katmanda günlük istek hakkı çok kısıtlı (bir modelde 20/gün). 120'lik
  // parçalar istek sayısını üçte bire indiriyor ve modeller bu uzunlukta
  // çıktıyı rahat üretiyor.
  const chunks = chunkSegments(segments, options.chunkSize ?? 120);

  const results: string[] = new Array(segments.length).fill('');
  const recent: string[] = [];

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c]!;
    const translations = await translateChunk(chunk, system, recent);

    let missing = 0;
    for (let offset = 0; offset < chunk.items.length; offset++) {
      const id = chunk.startIndex + offset;
      // Model bir segmenti atlarsa kaynak metni koru — boş dublaj deliği bırakmaktan iyidir
      const translated = translations.get(id);
      if (!translated) missing++;
      const text = translated ?? chunk.items[offset]!.text;
      results[id] = text;
      recent.push(text);
    }
    // Parça büyüdükçe modelin segment atlama riski artıyor; sessizce
    // İngilizce bırakmak yerine görünür olsun.
    if (missing > 0) {
      console.warn(
        `[çeviri] ${c + 1}. parçada ${missing}/${chunk.items.length} segment çevrilmedi, ` +
          'kaynak metin korundu.',
      );
    }

    options.onProgress?.(Math.min(chunk.startIndex + chunk.items.length, segments.length), segments.length);
  }

  return results;
}
