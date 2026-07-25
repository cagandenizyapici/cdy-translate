# CDY Translate

İngilizce eğitim videolarını **Türkçe altyazı** veya **Türkçe seslendirme** ile
izlemeni sağlayan Chrome eklentisi.

Sanat, fotoğrafçılık, kurgu ve yazılım videolarındaki terimleri doğru çeviren bir
sözlüğü var — "shutter speed" *enstantane* olur, "charcoal" *füzen* olur.

Kullanımı ücretsizdir.

---

## Kurulum

Toplam 10 dakika sürer ve bir kez yaparsın. Sırayla gidersen takılmazsın.

### 1. Node.js kur

Eklentinin çeviri yapabilmesi için gereken küçük bir program.

1. [nodejs.org](https://nodejs.org) adresine git
2. Yeşil **LTS** yazan butondan indir
3. İndirdiğin dosyayı çalıştır, hep **Next** de
4. Bilgisayarı yeniden başlat

> Zaten kuruluysa bu adımı atla.

### 2. CDY Translate'i indir

1. Bu sayfanın üstündeki yeşil **Code** butonuna bas
2. **Download ZIP** seç
3. İnen dosyayı sağ tıkla → **Tümünü ayıkla**

**Önemli:** Çıkan klasörü kalıcı bir yere koy (örneğin Belgeler). Sonradan
silersen veya taşırsan eklenti çalışmaz.

### 3. Başlat

Klasörün içindeki dosyaya çift tıkla:

- **Windows:** `BASLAT.bat`
- **Mac:** `baslat.command`

Siyah bir pencere açılır ve senden bir **anahtar** ister. Bir sonraki adım o.

> Windows "bilgisayarınız korundu" uyarısı verirse: **Ek bilgi** → **Yine de
> çalıştır**. Bu uyarı, dosya internetten indiği için çıkar.

### 4. Ücretsiz Google anahtarı al

Çeviriyi Google'ın yapay zekâsı yapıyor. Kendi anahtarını kullanman gerekiyor —
ücretsiz ve kredi kartı istemiyor.

1. [aistudio.google.com/apikey](https://aistudio.google.com/apikey) adresine git
2. Google hesabınla giriş yap
3. **Create API key** butonuna bas
4. Çıkan uzun yazıyı kopyala
5. Siyah pencereye **sağ tıkla** (yapıştırmak için) ve **Enter**'a bas

Anahtar bir daha sorulmaz. Pencerede "CDY Translate çalışıyor" yazacak.

**Bu pencereyi kapatma.** Kapatırsan çeviri durur. Video izlerken açık kalsın.

### 5. Eklentiyi Chrome'a ekle

1. Chrome'da adres çubuğuna yaz: `chrome://extensions`
2. Sağ üstteki **Geliştirici modu** düğmesini aç
3. Sol üstte çıkan **Paketlenmemiş öğe yükle** butonuna bas
4. İndirdiğin klasörün içindeki **`extension`** klasörünü seç

Bitti.

---

## Kullanım

Bir YouTube videosu aç. Sağ altta küçük bir panel çıkar.

1. **Bu videoyu çevir** butonuna bas
2. Bekle — panelde "Çeviriye hazırlanıyor" sonra "Çevriliyor" yazacak
3. "Çeviri hazır" yazınca modu seç:

| Mod | Ne yapar |
|---|---|
| **Altyazı** | Orijinal sesi duyarsın, altta Türkçe altyazı çıkar |
| **Dublaj** | Orijinal ses kısılır, üstüne Türkçe seslendirme biner |
| **Kapalı** | Normal YouTube |

Çoğu kişi **Altyazı** modunu tercih ediyor — eğitmenin sesini duymak,
özellikle bir şey gösterirken, faydalı oluyor.

Paneli başlığından tutup istediğin yere sürükleyebilirsin. **−** ile küçültürsün,
tekrar tıklayınca açılır. Küçültmek çeviriyi durdurmaz.

### Ne kadar sürer

Altyazısı olan videolarda 1-2 dakika. Altyazısı olmayan videolarda daha uzun,
çünkü sesin kendisi dinleniyor.

Bir videoyu bir kez çevirirsin, sonra hep hazır gelir.

---

## Sorun mu var

**Panel hiç çıkmıyor**
Sayfayı yenile (F5). Eklenti kurulmadan önce açılmış sekmelerde çalışmaz.

**"Sunucuya bağlanılamadı"**
`BASLAT.bat` penceresi kapanmış. Tekrar çift tıkla.

**"Türkçe TTS sesi yok"**
Bilgisayarında Türkçe konuşma paketi yok. Altyazı modunu kullanabilirsin, o
her zaman çalışır.

**"Tüm modellerin kotası doldu"**
Google'ın ücretsiz günlük hakkı bitti. Ertesi gün sıfırlanır.

**Çeviri bir terimi yanlış çevirdi**
`glossary` klasöründeki dosyalara doğrusunu ekleyebilirsin. Alan alan ayrılmış:
`art.json`, `photography.json`, `video-editing.json`, `software.json`.

---

## Bilinmesi gerekenler

- Videolar **indirilmez**, bilgisayarında saklanmaz. Sadece metin işlenir.
- Anahtarın sadece senin bilgisayarında durur, hiçbir yere gönderilmez.
- Çeviriler bilgisayarında saklanır, aynı videoyu ikinci kez beklemezsin.
- Altyazı modu her videoda çalışır. Dublaj modu, bilgisayarında Türkçe konuşma
  sesi varsa çalışır.

---

Teknik ayrıntılar ve geliştirme için: [GELISTIRME.md](GELISTIRME.md)
