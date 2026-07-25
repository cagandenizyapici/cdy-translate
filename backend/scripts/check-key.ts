/** Gemini anahtarının geçerli olup olmadığını hızlıca doğrular. */
import { config } from '../src/config.js';

if (!config.geminiApiKey) {
  console.error('GEMINI_API_KEY .env içinde yok.');
  process.exit(1);
}
console.log(`Anahtar : ${config.geminiApiKey.slice(0, 6)}… (${config.geminiApiKey.length} karakter)`);
console.log(`Model   : ${config.geminiModel}\n`);

const res = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiApiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Sadece "tamam" yaz.' }] }],
    }),
  },
);

console.log(`HTTP ${res.status}`);
const text = await res.text();
console.log(text.slice(0, 800));
