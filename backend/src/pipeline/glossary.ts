import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { config, ROOT } from '../config.js';

export interface Glossary {
  /** İngilizce bırakılacak terimler */
  keepInEnglish: string[];
  /** Belirli bir Türkçe karşılığı dayatılan terimler ve kalıplar */
  phrases: Record<string, string>;
  /** Otomatik altyazının bozduğu terimler ve doğruları */
  asrFixes: Record<string, string>;
}

interface DomainFile extends Partial<Glossary> {
  detect?: { keywords?: string[] };
}

const GLOSSARY_DIR = resolve(ROOT, '..', 'glossary');

/** Alan adı → dosya içeriği. Disk okumasını tekrarlamamak için. */
const fileCache = new Map<string, DomainFile>();

async function readDomain(domain: string): Promise<DomainFile | null> {
  const cached = fileCache.get(domain);
  if (cached) return cached;
  try {
    const parsed = JSON.parse(
      await readFile(join(GLOSSARY_DIR, `${domain}.json`), 'utf8'),
    ) as DomainFile;
    fileCache.set(domain, parsed);
    return parsed;
  } catch {
    return null;
  }
}

async function listDomains(): Promise<string[]> {
  try {
    const files = await readdir(GLOSSARY_DIR);
    return files.filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  } catch {
    return [];
  }
}

/* -------------------------------------------------------------------------- */
/* Alan tespiti                                                                */
/* -------------------------------------------------------------------------- */

export interface DetectionSignals {
  title: string;
  description: string;
  tags: string[];
  categories: string[];
  channel: string;
}

/**
 * Anahtar kelimeyi kelime sınırıyla arar.
 * Sınırsız arama "art" kelimesini "start" içinde bulup yanlış alan seçtiriyordu.
 */
function countMatches(haystack: string, keywords: string[]): number {
  let score = 0;
  for (const keyword of keywords) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(haystack)) score++;
  }
  return score;
}

/**
 * Video meta verisinden hangi sözlük alanının kullanılacağını çıkarır.
 *
 * Başlık ve etiketler açıklamadan çok daha güvenilir sinyal: açıklamalar sponsor
 * metinleri, sosyal medya linkleri ve ilgisiz gürültüyle dolu oluyor. Bu yüzden
 * ağırlıklandırıyoruz.
 */
export async function detectDomains(signals: DetectionSignals): Promise<string[]> {
  const domains = (await listDomains()).filter((d) => d !== 'general');

  const scores: Array<{ domain: string; score: number }> = [];
  for (const domain of domains) {
    const file = await readDomain(domain);
    const keywords = file?.detect?.keywords;
    if (!keywords?.length) continue;

    const score =
      countMatches(signals.title, keywords) * 3 +
      countMatches(signals.tags.join(' '), keywords) * 2 +
      countMatches(signals.categories.join(' '), keywords) * 2 +
      countMatches(signals.channel, keywords) * 2 +
      countMatches(signals.description.slice(0, 1500), keywords);

    scores.push({ domain, score });
  }

  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];

  // Eşiğin altındaki eşleşmeler tesadüf olabilir; yanlış alan yüklemektense
  // yalnızca genel sözlükle çevirmek daha güvenli.
  if (!best || best.score < 3) return ['general'];
  return [best.domain, 'general'];
}

/** config.glossaryDomains "auto" ise tespit eder, değilse yazılana uyar. */
export async function resolveDomains(signals: DetectionSignals): Promise<string[]> {
  const configured = config.glossaryDomains;
  if (configured.length === 1 && configured[0] === 'auto') {
    return detectDomains(signals);
  }
  return configured;
}

/* -------------------------------------------------------------------------- */
/* Yükleme                                                                     */
/* -------------------------------------------------------------------------- */

const mergedCache = new Map<string, Glossary>();

/**
 * Verilen alanların sözlüklerini birleştirir.
 *
 * Alanlar ayrı tutuluyor çünkü kuralları birbirinin tersi: yazılımda terimler
 * İngilizce bırakılır ("component"), sanatta doğru Türkçe karşılık dayatılır
 * ("value" → "ton değeri"). Hepsini tek listede toplamak modeli şaşırtıyor ve
 * ilgisiz terimler prompt'u boş yere şişiriyor.
 */
export async function loadGlossary(domains: string[]): Promise<Glossary> {
  const key = [...domains].sort().join(',');
  const cached = mergedCache.get(key);
  if (cached) return cached;

  const merged: Glossary = { keepInEnglish: [], phrases: {}, asrFixes: {} };

  for (const domain of domains) {
    const file = await readDomain(domain);
    if (!file) {
      console.warn(`[sözlük] "${domain}" alanı bulunamadı, atlanıyor.`);
      continue;
    }
    merged.keepInEnglish.push(...(file.keepInEnglish ?? []));
    Object.assign(merged.phrases, file.phrases ?? {});
    Object.assign(merged.asrFixes, file.asrFixes ?? {});
  }

  merged.keepInEnglish = [...new Set(merged.keepInEnglish)];
  mergedCache.set(key, merged);
  return merged;
}
