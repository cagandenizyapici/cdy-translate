# Geliştirme notları

Kullanıcı kurulumu için [README.md](README.md). Bu dosya kodun nasıl çalıştığını
ve neden öyle olduğunu anlatır.

## Mimari

```
YouTube URL
   ↓  backend
[1] yt-dlp        → video bilgisi + altyazı (json3)
    altyazı yoksa → sesi indir, parçala, Gemini'ye dinlet
[2] segmentleme   → 4-8 sn'lik cümlelere birleştir
[3] alan tespiti  → başlık/etiketten sözlük alanını seç
[4] çeviri        → LLM, terim sözlüğü + karakter bütçesiyle
[5] manifest.json → zaman damgalı Türkçe segmentler
   ↓  extension
[6] sunum         → altyazı katmanı veya video.currentTime'a kilitli TTS
```

Backend ile extension arasındaki tek sözleşme `manifest.json` — sadece "ne zaman
ne söylenecek" bilgisi. Seslendirme tamamen tarayıcıda yapılır, sunucu hiç ses
dosyası üretmez.

### Tasarım kısıtları

Bilinçli tercihler, geri alınmamalı:

- **Ücretli altyapı yok.** Sunucu yok, herkes kendi makinesinde çalıştırır.
- **Her kullanıcı kendi ücretsiz Gemini anahtarını kullanır.**
- **Donanım bağımlılığı yok** — GPU, CUDA, Python gerekmez.

## Kurulum (geliştirici)

```bash
cd backend
npm install
cp .env.example .env      # GEMINI_API_KEY'i doldur
npm run dev               # tsx watch
```

Gereksinim: **Node 20+**. `yt-dlp` ilk çalıştırmada tek dosyalık binary olarak
otomatik iner (`backend/bin/`). `ffmpeg` yalnızca altyazısız videolar için gerekir.

Sunucu kayıtları varsayılan olarak `warn` seviyesinde — son kullanıcı penceresini
kirletmesin diye. Hata ayıklarken `LOG_LEVEL=info`.

## Senkronizasyon

Türkçe İngilizceden ~%15-25 uzun sürüyor; dublaj sürekli geri kalmaya çalışıyor.
Tek yerde çözmek kırılgan olduğu için üç kademeye dağıtıldı:

1. **Karakter bütçesi** (backend) — her segmente `süre × 14 karakter` bütçesi
   verilir, model kısa tutar. En etkili katman: sorunu kaynağında çözer.
2. **TTS hız ayarı** (extension) — 0.95x–1.55x arası, birikmiş gecikmeyi de sayar.
3. **Video yavaşlatma** — sadece ilk ikisi yetmezse 0.92x.

Ölçüm: 163 segmentlik testte bütçe aşımı 0, ortalama doluluk %76.

## Metin kaynağı

| Kaynak | Ne zaman | Kalite |
|---|---|---|
| Elle girilmiş altyazı | Yükleyici eklemişse | En iyi |
| Otomatik altyazı | Çoğu videoda | Orta — noktalama yok, terimler bozuk |
| Ses çözümleme | Altyazı hiç yoksa | İyi — noktalama var, terimler doğru |

`ASR_MODE=off` ile ses yolu kapatılır.

**Parça süresi neden 240 saniye:** 600 saniye denendi ve model kaydın sonunu
sessizce düşürdü — nerede bıraktığı her çalıştırmada değişti (552, 523, 499 sn).
240 saniyede kapsama tam (%101). İstek sayısı artıyor ama ses token maliyeti
süreye bağlı olduğu için toplam kota tüketimi değişmiyor.

## Kota yönetimi

Ücretsiz katmanda iki ayrı 429 var ve ayrımı önemli:

- **Dakikalık hız sınırı** — kısa beklemeyle geçer
- **Günlük istek kotası** — beklemekle geçmez, model değiştirmek gerekir

`gemini.ts` bunları ayırt ediyor: aynı modelde bir kez 6 sn bekleyip tekrar
dener, ikinci 429'da modeli kalıcı eler ve zincirdeki sıradakine geçer.

Model adları sabit yazılmıyor: `gemini-2.5-flash` geliştirme sırasında "yeni
kullanıcılara kapalı" hale gelip 404 dönmeye başladı. Yedek zincir olmasa proje
aylar sonra herkeste sessizce bozulurdu.

Parça başına 120 segment: kota tüketimini üçte bire indiriyor. Yanıt çıktı
sınırında kesilirse (`finishReason: MAX_TOKENS`) parça ikiye bölünüp yeniden
denenir; kesilene kadar üretilen çeviriler düzenli ifadeyle kurtarılır.

## Terim sözlüğü

Çeviri kalitesine en çok dokunan yer. `glossary/` altında her alan kendi dosyasında:

| Alan | Kapsam |
|---|---|
| `art` | Resim, çizim, dijital sanat |
| `photography` | Fotoğrafçılık, ışık, çekim |
| `video-editing` | Kurgu, post prodüksiyon, VFX |
| `software` | Programlama, web geliştirme |
| `general` | Alandan bağımsız kalıplar, her zaman yüklenir |

Alanlar bilerek ayrı, çünkü kuralları birbirinin tersi: yazılımda terimler
İngilizce kalır (`component`), sanatta doğru Türkçe karşılık dayatılır
(`value` → `ton değeri`). Tek dosyada toplamak modeli şaşırtıyor.

Bölümler:

- `keepInEnglish` — çevrilmeyecek terimler
- `phrases` — belirli bir Türkçe karşılığı zorunlu tutulanlar
- `asrFixes` — otomatik altyazının bozdukları (`gwash` → `gouache`)
- `detect.keywords` — alanın otomatik seçilmesini sağlayan kelimeler

### Alan seçimi

`GLOSSARY_DOMAINS=auto` (varsayılan): başlık (×3), etiket/kategori/kanal (×2) ve
açıklama (×1) puanlanır. Eşiği geçen yoksa yalnızca `general` yüklenir — yanlış
alan yüklemek hiç yüklememekten kötüdür.

Eşleşme kelime sınırıyla yapılıyor: düz metin araması "Startup" içindeki "art"ı
bulup videoyu sanat sanıyordu.

Elle sabitlemek: `GLOSSARY_DOMAINS=art,general`.

### Yeni alan eklemek

`glossary/` klasörüne JSON dosyası koymak yeterli, kod değişikliği gerekmez.
`detect.keywords` varsa otomatik seçime dahil olur.

## Test araçları

Hepsi `backend/` içinden çalışır.

```bash
# Altyazı + segmentleme kalitesi (LLM'e dokunmaz)
npx tsx scripts/try-captions.ts <url>

# Tam boru hattı
npx tsx scripts/try-full.ts <url>

# Sadece çeviri, önbellekteki altyazıyla (YouTube'a istek gitmez)
npx tsx scripts/try-translate-cached.ts <videoId> art,general

# Ses → metin, tek parça (kotayı korur)
npx tsx scripts/try-audio.ts <url>

# Alan tespiti (ağa çıkmaz)
npx tsx scripts/try-detect.ts
npx tsx scripts/try-detect.ts <url>

# Anahtar ve model durumu
npx tsx scripts/check-key.ts
npx tsx scripts/probe-models.ts
```

## Tuzaklar

- **`.bat` dosyalarına Türkçe karakter koyma.** cmd.exe toplu iş dosyalarını
  eski kod sayfasıyla ayrıştırıyor; `chcp 65001` dosya okunduktan sonra devreye
  giriyor. Türkçe karakterler bayt kaymasına yol açıp satırları kelime ortasından
  bölüyor. Kullanıcıya gösterilen tüm metin `scripts/setup.mjs` içinde.
- **Windows'ta `npm.cmd`** kabuk olmadan çağrılınca `spawn EINVAL` veriyor;
  kabuk açıkken argüman dizisi geçmek ise Node güvenlik uyarısı bastırıyor.
  Çözüm: komutu tek dize olarak `shell: true` ile vermek.
- **YouTube 429**: altyazı indirmeleri hız sınırlı. `ytdlp.ts` çağrıları sıraya
  alıyor, aralarına 1.5 sn koyuyor ve üstel geri çekilmeyle yeniden deniyor.
- **Altyazı `baseUrl`'i sayfa dışından çekilemiyor** (PO token). 200 dönüp 0 bayt
  geliyor. Bu yüzden yt-dlp gerekli, eklenti tek başına yetmiyor.

## Bilinen sınırlar

- **Türkçe devrik yapı**: uzun cümleler segment sınırını aştığında fiil geç
  geliyor. Dublajdaki en zayıf nokta; altyazıda çok daha az hissediliyor.
- Otomatik altyazı teknik terimleri bozuyor; `asrFixes` onarıyor ama tam çözüm
  ses yolundan geçiyor.
- Türkçe TTS sesi işletim sistemine bağlı.
- Tarayıcı TTS'i sekme arka plana alınınca duraklayabilir (Chrome davranışı).
- yt-dlp kullanımı YouTube ToS'a aykırı. Kişisel kullanımda pratik sorun
  çıkarmıyor, ancak Chrome Web Store'da yayınlamak riski görünür kılar.
