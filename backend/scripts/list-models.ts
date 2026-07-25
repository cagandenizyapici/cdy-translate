/** Anahtarın erişebildiği modelleri listeler. */
import { config } from '../src/config.js';

const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
  headers: { 'x-goog-api-key': config.geminiApiKey },
});
console.log(`HTTP ${res.status}`);
if (!res.ok) {
  console.log((await res.text()).slice(0, 500));
  process.exit(1);
}

const data = (await res.json()) as {
  models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
};

const usable = (data.models ?? []).filter((m) =>
  m.supportedGenerationMethods?.includes('generateContent'),
);
console.log(`generateContent destekleyen ${usable.length} model:\n`);
for (const m of usable) console.log(`  ${m.name.replace('models/', '')}`);
