/**
 * Aday modelleri gerçek bir istekle dener. Listeleme yanıltıcı olabiliyor:
 * bir model listede görünüp yine de "yeni kullanıcılara kapalı" olabiliyor.
 * Ayrıca JSON modunu da test eder — çeviri boru hattı buna bağlı.
 */
import { config } from '../src/config.js';

const candidates = [
  'gemini-flash-latest',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-2.0-flash',
];

for (const model of candidates) {
  const started = Date.now();
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiApiKey },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: 'Şu şemada JSON döndür: {"segments":[{"i":0,"tr":"merhaba"}]}' }],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }),
      },
    );

    const ms = Date.now() - started;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      console.log(`✗ ${model.padEnd(26)} ${res.status}  ${body.error?.message?.slice(0, 70) ?? ''}`);
      continue;
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const jsonOk = (() => {
      try {
        JSON.parse(text);
        return true;
      } catch {
        return false;
      }
    })();
    console.log(`✓ ${model.padEnd(26)} ${String(ms).padStart(5)}ms  JSON:${jsonOk ? 'OK' : 'BOZUK'}`);
  } catch (err) {
    console.log(`✗ ${model.padEnd(26)} ${err instanceof Error ? err.message : String(err)}`);
  }
}
