import { config } from '../config.js';

/**
 * Gemini çağrılarının ortak katmanı: model seçimi, kota duvarında yedek modele
 * geçiş ve kesilen yanıtın tespiti. Hem çeviri hem ses transkripsiyonu buradan
 * geçiyor — ücretsiz katmanın kota davranışı ikisi için de aynı.
 */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Model çıktı sınırına dayandı: yanıt eksik geldi. */
export class TruncatedError extends Error {
  constructor(readonly partial: string) {
    super('Model yanıtı çıktı sınırında kesildi.');
  }
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface GeminiRequest {
  system?: string;
  parts: GeminiPart[];
  temperature?: number;
  maxOutputTokens?: number;
  /** JSON modu; kapatmak için false ver */
  json?: boolean;
}

const MODEL_FALLBACKS = [
  'gemini-flash-latest',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  // Lite modeller ücretsiz katmanda daha cömert kotalıdır; ana modellerin
  // günlük hakkı bitince iş durmasın diye zincirin sonunda duruyorlar.
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

let activeModel: string | null = null;
/** Günlük kotası dolmuş modeller — aynı sürece tekrar sorulmaz. */
const exhausted = new Set<string>();

function modelCandidates(): string[] {
  const preferred = config.geminiModel;
  const all = [preferred, ...MODEL_FALLBACKS.filter((m) => m !== preferred)];
  return all.filter((m) => !exhausted.has(m));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function request(model: string, req: GeminiRequest): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': config.geminiApiKey,
      },
      body: JSON.stringify({
        ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
        contents: [{ role: 'user', parts: req.parts }],
        generationConfig: {
          ...(req.json === false ? {} : { responseMimeType: 'application/json' }),
          temperature: req.temperature ?? 0.3,
          // Varsayılan çıktı sınırı uzun yanıtlar için yetmiyor ve JSON tam
          // ortasından kesiliyordu. Açıkça yükseltmek kök nedeni ortadan kaldırıyor.
          maxOutputTokens: req.maxOutputTokens ?? 32768,
        },
      }),
    },
  );

  if (!res.ok) {
    throw new HttpError(res.status, `Gemini ${res.status}: ${(await res.text()).slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const candidate = data.candidates?.[0];
  const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text) throw new Error('Gemini boş yanıt döndürdü.');

  if (candidate?.finishReason === 'MAX_TOKENS') throw new TruncatedError(text);
  return text;
}

/**
 * Modeli seçer ve kota duvarına çarpınca sıradakine geçer.
 *
 * Ücretsiz katmanda iki ayrı 429 var: dakikalık hız sınırı (kısa beklemeyle
 * geçer) ve günlük istek kotası (beklemekle geçmez, model değiştirmek gerekir).
 * Ayırt etmek için aynı modelde bir kez kısa bekleyip tekrar deniyoruz; ikinci
 * 429 günlük kota sayılıp model kalıcı olarak eleniyor.
 */
export async function callGemini(req: GeminiRequest): Promise<string> {
  if (activeModel) {
    try {
      return await request(activeModel, req);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 429) throw err;
      await sleep(6000);
      try {
        return await request(activeModel, req);
      } catch (retryErr) {
        if (!(retryErr instanceof HttpError) || retryErr.status !== 429) throw retryErr;
        console.warn(`[gemini] ${activeModel} günlük kotası doldu, başka model deneniyor.`);
        exhausted.add(activeModel);
        activeModel = null;
      }
    }
  }

  let lastError: unknown;
  for (const model of modelCandidates()) {
    try {
      const text = await request(model, req);
      activeModel = model;
      if (model !== config.geminiModel) console.warn(`[gemini] ${model} modeline geçildi.`);
      return text;
    } catch (err) {
      if (err instanceof HttpError && [404, 403, 429].includes(err.status)) {
        if (err.status === 429) exhausted.add(model);
        lastError = err;
        continue;
      }
      throw err;
    }
  }

  throw new Error(
    'Tüm Gemini modellerinin ücretsiz kotası doldu. Kota günlük olarak sıfırlanır — ' +
      `yarın tekrar dene. Son hata: ${
        lastError instanceof Error ? lastError.message.slice(0, 200) : String(lastError)
      }`,
  );
}

/** Ağ ve sunucu hatalarında geri çekilerek yeniden dener. */
export async function callGeminiWithRetry(req: GeminiRequest, attempts = 3): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await callGemini(req);
    } catch (err) {
      lastError = err;
      // Kesilen yanıtı aynı istekle tekrarlamak aynı sonucu verir; 429'u da
      // callGemini yönetiyor. Sadece geçici sunucu/ağ hataları yeniden denenir.
      if (err instanceof TruncatedError) break;
      const retryable = err instanceof HttpError ? err.status >= 500 : true;
      if (!retryable || attempt === attempts - 1) break;
      await sleep(2000 * 2 ** attempt);
    }
  }
  throw lastError;
}
