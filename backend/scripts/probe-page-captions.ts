/**
 * Altyazıya yt-dlp OLMADAN, doğrudan sayfa üzerinden ulaşılabiliyor mu?
 *
 * Ulaşılabiliyorsa eklenti tek başına çalışabilir: ne Node, ne Python, ne yt-dlp.
 * Bu test sunucu tarafından yapıldığı için tarayıcı içinden daha zor koşullarda;
 * burada çalışıyorsa sayfa içinde kesinlikle çalışır.
 */
const videoId = process.argv[2] ?? 'LOH1l-MP_9k';

const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
  headers: {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'accept-language': 'en-US,en;q=0.9',
  },
});
const html = await res.text();
console.log(`Sayfa       : ${res.status}, ${html.length} karakter`);

const match = html.match(/"captionTracks":(\[.*?\])/s);
if (!match?.[1]) {
  console.log('captionTracks : BULUNAMADI (bot kontrolü veya biçim değişikliği)');
  process.exit(0);
}

const tracks = JSON.parse(match[1]) as Array<{
  baseUrl: string;
  languageCode: string;
  kind?: string;
}>;
console.log(`captionTracks : ${tracks.length} parça`);
for (const t of tracks.slice(0, 4)) {
  console.log(`  ${t.languageCode}${t.kind === 'asr' ? ' (otomatik)' : ''}`);
}

const en = tracks.find((t) => t.languageCode.startsWith('en'));
if (!en) process.exit(0);

// baseUrl doğrudan çekilebiliyor mu? Asıl soru bu.
const subRes = await fetch(`${en.baseUrl}&fmt=json3`, {
  headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.youtube.com/' },
});
const body = await subRes.text();
console.log(`\nbaseUrl çekimi : ${subRes.status}, ${body.length} karakter`);

if (subRes.ok && body.length > 100) {
  const data = JSON.parse(body) as { events?: unknown[] };
  console.log(`SONUÇ : ÇALIŞIYOR — ${data.events?.length ?? 0} olay. Backend'siz mümkün.`);
} else {
  console.log('SONUÇ : ENGELLENDİ — yt-dlp (veya sayfa içi istek) gerekiyor.');
}
