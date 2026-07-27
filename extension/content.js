/**
 * YouTube Türkçe Dublaj — içerik betiği.
 *
 * Backend'den zaman damgalı Türkçe segmentleri alır ve iki moddan biriyle sunar:
 *
 *   dub      → segmentleri seslendirir, orijinal sesi kısar
 *   subtitle → orijinal sesi bırakır, Türkçe altyazıyı video üstüne biner
 *
 * İkisi de aynı manifesti kullanır; fark yalnızca sunumda.
 *
 * Dublaj modundaki asıl zorluk senkron: Türkçe İngilizceden uzun sürdüğü için
 * ses sürekli geri kalmaya çalışır. Bunu üç kademede telafi ediyoruz — çeviride
 * karakter bütçesi (backend), konuşma hızı ayarı ve son çare olarak videoyu
 * hafifçe yavaşlatma.
 */
(() => {
  'use strict';

  const API = 'http://127.0.0.1:8787';
  const CHARS_PER_SECOND = 14; // Türkçe TTS'in 1.0x hızdaki kabaca temposu
  const TICK_MS = 120;
  const MODES = ['off', 'subtitle', 'dub'];

  const settings = {
    mode: 'off',
    duckVolume: 0.12, // dublaj konuşurken orijinal sesin seviyesi
    subtitleScale: 1, // altyazı boyutu çarpanı
    maxRate: 1.55,
    minRate: 0.95,
    slowVideoWhenBehind: true,
  };

  /**
   * Panelin durumu. Önceden yalnızca "manifest var mı" bakılıyordu; bu yüzden
   * çeviri sürerken buton tekrar basılabiliyor ve hata sonrası buton yine
   * "Bu videoyu çevir" diyip kullanıcıyı bir şeyin patladığından habersiz
   * bırakıyordu.
   *
   *   idle    → çeviri yok, başlatılabilir
   *   working → çeviri sürüyor, buton pasif
   *   ready   → çeviri hazır, mod seçilebilir
   *   error   → başarısız, "Tekrar dene" gösterilir
   *   offline → sunucuya ulaşılamıyor
   */
  let uiState = 'idle';
  let lastError = '';

  let manifest = null;
  let video = null;
  let currentVideoId = null;
  let nextIndex = 0;
  let speaking = false;
  let timer = null;
  let originalVolume = 1;
  let originalRate = 1;
  let turkishVoice = null;
  let panel = null;
  let subtitleBox = null;
  let shownSegmentId = -1;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------------------------------------------------------------- ses seçimi

  function pickTurkishVoice() {
    const voices = speechSynthesis.getVoices();
    if (!voices.length) return null;
    const tr = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('tr'));
    if (!tr.length) return null;
    // Google'ın ağ tabanlı sesi yerel SAPI seslerinden belirgin şekilde daha doğal
    return tr.find((v) => /google/i.test(v.name)) || tr[0];
  }

  function ensureVoice() {
    if (!turkishVoice) turkishVoice = pickTurkishVoice();
    return turkishVoice;
  }
  speechSynthesis.addEventListener('voiceschanged', () => {
    turkishVoice = pickTurkishVoice();
    render();
  });

  // ---------------------------------------------------------------- segment arama

  /** İlk index'i döndürür (start >= time). */
  function findIndexAt(time) {
    const segments = manifest.segments;
    let lo = 0;
    let hi = segments.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].start < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Verilen anda ekranda olması gereken segment; yoksa null. */
  function activeSegmentAt(time) {
    const index = findIndexAt(time) - 1;
    if (index < 0) return null;
    const segment = manifest.segments[index];
    const next = manifest.segments[index + 1];
    // Bir sonraki segmente kadar göster; boşluk uzunsa bitişten 1 sn sonra kaldır.
    const until = next ? Math.min(next.start, segment.end + 1) : segment.end + 1;
    return time < until ? segment : null;
  }

  // ---------------------------------------------------------------- altyazı katmanı

  function playerContainer() {
    return (
      document.querySelector('#movie_player') ||
      document.querySelector('.html5-video-player') ||
      null
    );
  }

  function ensureSubtitleBox() {
    if (subtitleBox && subtitleBox.isConnected) return subtitleBox;
    const container = playerContainer();
    if (!container) return null;

    subtitleBox = document.createElement('div');
    subtitleBox.id = 'ytdub-subtitle';
    // Tam ekranda da görünmesi için oynatıcının içine ekleniyor
    container.appendChild(subtitleBox);
    applySubtitleScale();
    return subtitleBox;
  }

  /**
   * Yazı boyutunu CSS değişkeniyle ayarlar.
   *
   * Doğrudan font-size yazmak yerine çarpan kullanmak, temel boyutun ekrana
   * göre ölçeklenmesini (clamp) koruyor: kullanıcı tercihi tam ekranda da
   * orantılı kalıyor.
   */
  function applySubtitleScale() {
    if (subtitleBox) subtitleBox.style.setProperty('--ytdub-scale', settings.subtitleScale);
  }

  function updateSubtitle() {
    const box = ensureSubtitleBox();
    if (!box) return;

    const segment = activeSegmentAt(video.currentTime);
    if (!segment) {
      if (shownSegmentId !== -1) {
        box.textContent = '';
        box.classList.remove('ytdub-visible');
        shownSegmentId = -1;
      }
      return;
    }
    if (segment.id === shownSegmentId) return;

    box.textContent = segment.text;
    box.classList.add('ytdub-visible');
    shownSegmentId = segment.id;
  }

  function clearSubtitle() {
    if (subtitleBox) {
      subtitleBox.textContent = '';
      subtitleBox.classList.remove('ytdub-visible');
    }
    shownSegmentId = -1;
  }

  function removeSubtitleBox() {
    if (subtitleBox && subtitleBox.isConnected) subtitleBox.remove();
    subtitleBox = null;
    shownSegmentId = -1;
  }

  // ---------------------------------------------------------------- dublaj

  function speak(segment, index) {
    const utterance = new SpeechSynthesisUtterance(segment.text);
    const voice = ensureVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = 'tr-TR';

    // Bu segment için gerçekte ne kadar süre var? Bir sonraki segmentin
    // başlangıcına kadar; yoksa kendi bitişine kadar.
    const next = manifest.segments[index + 1];
    const available = (next ? next.start : segment.end) - segment.start;
    const estimated = segment.text.length / CHARS_PER_SECOND;

    // Zaten geri kaldıysak farkı da hıza yansıt
    const lag = Math.max(0, video.currentTime - segment.start);
    const needed = estimated / Math.max(available - lag, 0.4);
    utterance.rate = clamp(needed, settings.minRate, settings.maxRate);

    // Hız sınırına dayandıysak ve hâlâ yetişemiyorsak videoyu biraz yavaşlat
    if (settings.slowVideoWhenBehind) {
      const stillShort = estimated / utterance.rate > available + 0.3;
      video.playbackRate = stillShort ? clamp(originalRate * 0.92, 0.7, 2) : originalRate;
    }

    utterance.onstart = () => {
      speaking = true;
      video.volume = settings.duckVolume;
      render();
    };
    utterance.onend = utterance.onerror = () => {
      speaking = false;
      video.volume = originalVolume;
      if (settings.slowVideoWhenBehind) video.playbackRate = originalRate;
      render();
    };

    speechSynthesis.speak(utterance);
  }

  function tickDub() {
    if (video.paused || speaking) return;

    const t = video.currentTime;
    const segment = manifest.segments[nextIndex];
    if (!segment) return;

    if (t >= segment.start) {
      // Çok geç kaldıysak (kullanıcı ileri sardı) o segmenti atla
      if (t - segment.start > 4) {
        nextIndex = findIndexAt(t);
        return;
      }
      nextIndex++;
      speak(segment, nextIndex - 1);
    }
  }

  // ---------------------------------------------------------------- mod yönetimi

  function tick() {
    if (!manifest || !video) return;
    if (settings.mode === 'dub') tickDub();
    else if (settings.mode === 'subtitle') updateSubtitle();
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;

    // Önceki modun izlerini temizle
    speechSynthesis.cancel();
    speaking = false;
    if (video) {
      video.volume = originalVolume;
      video.playbackRate = originalRate;
    }
    clearSubtitle();

    settings.mode = mode;
    chrome.storage?.local?.set({ ytdubMode: mode });

    if (mode === 'off') {
      removeSubtitleBox();
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      render();
      return;
    }

    if (video) {
      originalVolume = video.volume > settings.duckVolume ? video.volume : 1;
      originalRate = video.playbackRate;
      nextIndex = findIndexAt(video.currentTime);
    }
    if (!timer) timer = setInterval(tick, TICK_MS);
    render();
  }

  function resync() {
    speechSynthesis.cancel();
    speaking = false;
    clearSubtitle();
    if (manifest && video) {
      nextIndex = findIndexAt(video.currentTime);
      video.volume = settings.mode === 'dub' ? originalVolume : video.volume;
    }
    render();
  }

  // ---------------------------------------------------------------- backend

  /**
   * Videonun çeviri durumunu sorar.
   *
   * Sunucu, hazır çeviri yoksa 404 ile birlikte varsa süren işi de bildiriyor.
   * Bunu kullanmak önemli: kullanıcı sekmeyi yenilerse veya başka videoya gidip
   * dönerse, devam eden çeviriye yeniden bağlanıp kaldığı yeri gösterebiliyoruz.
   */
  async function fetchDubState(videoId) {
    try {
      const res = await fetch(`${API}/api/dub/${videoId}`);
      if (res.ok) return { manifest: await res.json() };

      const body = await res.json().catch(() => ({}));
      return { job: body.job ?? null };
    } catch {
      return { offline: true };
    }
  }

  function setState(next, statusText, detail) {
    uiState = next;
    if (statusText !== undefined) setStatus(statusText, detail);
    render();
  }

  async function requestDub(videoId) {
    setState('working', 'Çeviriye hazırlanıyor…');
    try {
      const res = await fetch(`${API}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}` }),
      });
      if (!res.ok) {
        lastError = 'Sunucu isteği reddetti.';
        return setState('error', 'Çeviri başlatılamadı', lastError);
      }
      const job = await res.json();
      pollJob(job.id, videoId);
    } catch {
      setState('offline', 'Sunucuya bağlanılamadı', 'BASLAT dosyası çalışıyor mu?');
    }
  }

  async function pollJob(jobId, videoId) {
    // Kullanıcı başka videoya geçtiyse bu yoklamayı bırak
    if (videoId !== currentVideoId) return;

    let job;
    try {
      const res = await fetch(`${API}/api/jobs/${jobId}`);
      if (!res.ok) {
        lastError = 'Çeviri işi sunucuda bulunamadı.';
        return setState('error', 'Çeviri kayboldu', lastError);
      }
      job = await res.json();
    } catch {
      return setState('offline', 'Sunucuya bağlanılamadı', 'BASLAT dosyası çalışıyor mu?');
    }

    if (job.stage === 'error') {
      lastError = job.error ?? 'Bilinmeyen hata';
      return setState('error', 'Çeviri yapılamadı', lastError);
    }

    if (job.stage === 'done') {
      const state = await fetchDubState(videoId);
      if (state.manifest) {
        manifest = state.manifest;
        return setState('ready', 'Çeviri hazır', manifestDetail());
      }
      lastError = 'Çeviri dosyası okunamadı.';
      return setState('error', 'Çeviri okunamadı', lastError);
    }

    // Yüzde mesajın parçası değil, ayrı: mesaj sabit kalınca göz yormuyor
    setState('working', `${job.message} %${job.progress}`);
    setTimeout(() => pollJob(jobId, videoId), 1500);
  }

  /** Teknik ayrıntı ana metni kalabalıklaştırmasın; ipucu olarak dursun. */
  function manifestDetail() {
    const kind = {
      'captions-auto': 'otomatik altyazıdan',
      'captions-manual': 'altyazıdan',
      audio: 'sesten',
    }[manifest.transcriptSource] ?? '';
    return `${manifest.segments.length} segment, ${kind} çıkarıldı`;
  }

  // ---------------------------------------------------------------- arayüz

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'ytdub-panel';
    panel.innerHTML = `
      <div class="ytdub-head">
        <span class="ytdub-dot"></span>
        <strong class="ytdub-name">CDY Translate</strong>
        <strong class="ytdub-short">CDY</strong>
        <button class="ytdub-min" title="Küçült">−</button>
      </div>
      <div class="ytdub-status">Yükleniyor…</div>
      <div class="ytdub-modes">
        <button data-mode="off">Kapalı</button>
        <button data-mode="subtitle">Altyazı</button>
        <button data-mode="dub">Dublaj</button>
      </div>
      <button class="ytdub-primary">Bu videoyu çevir</button>
      <label class="ytdub-row ytdub-row-size">
        Yazı boyutu
        <input class="ytdub-size" type="range" min="0.7" max="2" step="0.05">
      </label>
      <label class="ytdub-row ytdub-row-duck">
        Orijinal ses
        <input class="ytdub-duck" type="range" min="0" max="0.6" step="0.02">
      </label>
    `;
    document.body.appendChild(panel);

    panel.querySelector('.ytdub-min').onclick = (e) => {
      e.stopPropagation();
      setCollapsed(!panel.classList.contains('ytdub-collapsed'));
    };

    const duck = panel.querySelector('.ytdub-duck');
    duck.value = String(settings.duckVolume);
    duck.oninput = (e) => {
      settings.duckVolume = Number(e.target.value);
      if (speaking && video) video.volume = settings.duckVolume;
      chrome.storage?.local?.set({ ytdubDuck: settings.duckVolume });
    };

    const size = panel.querySelector('.ytdub-size');
    size.value = String(settings.subtitleScale);
    size.oninput = (e) => {
      settings.subtitleScale = Number(e.target.value);
      applySubtitleScale();
      chrome.storage?.local?.set({ ytdubSubtitleScale: settings.subtitleScale });
    };

    chrome.storage?.local?.get(['ytdubSubtitleScale', 'ytdubDuck'], (data) => {
      if (typeof data?.ytdubSubtitleScale === 'number') {
        settings.subtitleScale = data.ytdubSubtitleScale;
        size.value = String(settings.subtitleScale);
        applySubtitleScale();
      }
      if (typeof data?.ytdubDuck === 'number') {
        settings.duckVolume = data.ytdubDuck;
        duck.value = String(settings.duckVolume);
      }
    });

    for (const button of panel.querySelectorAll('.ytdub-modes button')) {
      button.onclick = () => setMode(button.dataset.mode);
    }

    panel.querySelector('.ytdub-primary').onclick = () => requestDub(currentVideoId);

    // Küçükken panele tıklamak geri açar. Sürüklemeyle karışmasın diye
    // makeDraggable yalnızca parmak/fare kayması eşiğin altındaysa haber veriyor.
    makeDraggable(panel, panel.querySelector('.ytdub-head'), () => {
      if (panel.classList.contains('ytdub-collapsed')) setCollapsed(false);
    });

    chrome.storage?.local?.get('ytdubCollapsed', (data) => {
      if (data?.ytdubCollapsed) setCollapsed(true);
    });
  }

  /**
   * Paneli rozete indirir veya geri açar.
   *
   * Eski "×" düğmesi paneli tamamen kaldırıyordu ve geri getirmenin tek yolu
   * sayfayı yenilemekti. Küçültme, dublaj çalışırken bile durumu koruyor.
   */
  function setCollapsed(collapsed) {
    if (!panel) return;
    panel.classList.toggle('ytdub-collapsed', collapsed);
    const button = panel.querySelector('.ytdub-min');
    button.textContent = collapsed ? '+' : '−';
    button.title = collapsed ? 'Büyüt' : 'Küçült';
    chrome.storage?.local?.set({ ytdubCollapsed: collapsed });
  }

  /**
   * Paneli başlık çubuğundan sürüklenebilir yapar ve konumu hatırlar.
   * Konum ekran dışında kalırsa (pencere küçüldü, monitör değişti) içeri çekilir.
   */
  function makeDraggable(element, handle, onTap) {
    let offsetX = 0;
    let offsetY = 0;
    let dragging = false;
    let startX = 0;
    let startY = 0;

    const place = (left, top) => {
      const maxLeft = window.innerWidth - element.offsetWidth;
      const maxTop = window.innerHeight - element.offsetHeight;
      element.style.left = `${clamp(left, 0, Math.max(0, maxLeft))}px`;
      element.style.top = `${clamp(top, 0, Math.max(0, maxTop))}px`;
      element.style.right = 'auto';
      element.style.bottom = 'auto';
    };

    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.ytdub-min')) return;
      const rect = element.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      startX = e.clientX;
      startY = e.clientY;
      dragging = true;
      handle.setPointerCapture(e.pointerId);
      element.classList.add('ytdub-dragging');
      e.preventDefault();
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      place(e.clientX - offsetX, e.clientY - offsetY);
    });

    const finish = (e) => {
      if (!dragging) return;
      dragging = false;
      handle.releasePointerCapture?.(e.pointerId);
      element.classList.remove('ytdub-dragging');

      // 5 pikselin altındaki hareket sürükleme değil tıklamadır
      const moved = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (moved < 5) {
        onTap?.();
        return;
      }
      chrome.storage?.local?.set({
        ytdubPanelPos: { left: element.style.left, top: element.style.top },
      });
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);

    chrome.storage?.local?.get('ytdubPanelPos', (data) => {
      const pos = data?.ytdubPanelPos;
      if (pos?.left && pos?.top) place(parseInt(pos.left, 10), parseInt(pos.top, 10));
    });

    // Pencere küçülürse panel görünür alanda kalsın
    window.addEventListener('resize', () => {
      if (element.style.left) place(parseInt(element.style.left, 10), parseInt(element.style.top, 10));
    });
  }

  function setStatus(text, detail) {
    if (!panel) return;
    const element = panel.querySelector('.ytdub-status');
    element.textContent = text;
    element.title = detail ?? '';
  }

  /** Duruma göre buton metni ve tıklanabilirliği. */
  const BUTTON_BY_STATE = {
    idle: { label: 'Bu videoyu çevir', enabled: true },
    working: { label: 'Çevriliyor…', enabled: false },
    error: { label: 'Tekrar dene', enabled: true },
    offline: { label: 'Tekrar dene', enabled: true },
    ready: { label: '', enabled: true },
  };

  function render() {
    if (!panel) return;

    const ready = uiState === 'ready' && manifest;
    const button = panel.querySelector('.ytdub-primary');
    const spec = BUTTON_BY_STATE[uiState] ?? BUTTON_BY_STATE.idle;

    button.style.display = ready ? 'none' : 'block';
    button.textContent = spec.label;
    button.disabled = !spec.enabled;
    button.classList.toggle('ytdub-retry', uiState === 'error' || uiState === 'offline');

    panel.querySelector('.ytdub-modes').style.display = ready ? 'grid' : 'none';
    // Her ayar yalnızca işe yaradığı modda görünsün
    panel.querySelector('.ytdub-row-size').style.display =
      ready && settings.mode === 'subtitle' ? 'flex' : 'none';
    panel.querySelector('.ytdub-row-duck').style.display =
      ready && settings.mode === 'dub' ? 'flex' : 'none';

    for (const modeButton of panel.querySelectorAll('.ytdub-modes button')) {
      modeButton.classList.toggle('ytdub-on', modeButton.dataset.mode === settings.mode);
    }

    panel.classList.toggle('ytdub-active', speaking || settings.mode === 'subtitle');
    panel.classList.toggle('ytdub-failed', uiState === 'error' || uiState === 'offline');

    if (ready && settings.mode === 'dub' && !ensureVoice()) {
      setStatus('Türkçe seslendirme sesi yok', 'Altyazı modu her zaman çalışır.');
    }
  }

  // ---------------------------------------------------------------- yaşam döngüsü

  async function onNavigate() {
    const videoId = new URL(location.href).searchParams.get('v');
    if (!videoId) {
      setMode('off');
      if (panel) panel.classList.add('ytdub-hidden');
      currentVideoId = null;
      return;
    }
    if (videoId === currentVideoId) return;

    setMode('off');
    removeSubtitleBox();
    currentVideoId = videoId;
    manifest = null;
    if (!panel) buildPanel();
    panel.classList.remove('ytdub-hidden');

    video = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (video && !video.dataset.ytdubBound) {
      video.dataset.ytdubBound = '1';
      video.addEventListener('seeking', resync);
      video.addEventListener('pause', () => speechSynthesis.pause());
      video.addEventListener('play', () => speechSynthesis.resume());
    }

    lastError = '';
    setState('working', 'Kontrol ediliyor…');

    const state = await fetchDubState(videoId);
    // Yanıt gelene kadar kullanıcı başka videoya geçmiş olabilir
    if (videoId !== currentVideoId) return;

    if (state.offline) {
      setState('offline', 'Sunucuya bağlanılamadı', 'BASLAT dosyası çalışıyor mu?');
      return;
    }

    if (state.manifest) {
      manifest = state.manifest;
      setState('ready', 'Çeviri hazır', manifestDetail());
      // Kullanıcının son tercihini geri yükle
      chrome.storage?.local?.get('ytdubMode', (data) => {
        if (data?.ytdubMode && data.ytdubMode !== 'off') setMode(data.ytdubMode);
      });
      return;
    }

    // Sunucuda bu video için bir iş varsa ona yeniden bağlan: sekme yenilendiğinde
    // veya videoya geri dönüldüğünde çeviri sıfırdan başlamış gibi görünmesin.
    if (state.job && state.job.stage === 'error') {
      lastError = state.job.error ?? 'Bilinmeyen hata';
      setState('error', 'Çeviri yapılamadı', lastError);
      return;
    }
    if (state.job) {
      setState('working', `${state.job.message} %${state.job.progress}`);
      pollJob(state.job.id, videoId);
      return;
    }

    setState('idle', 'Bu video henüz çevrilmedi');
  }

  window.addEventListener('yt-navigate-finish', onNavigate);
  document.addEventListener('DOMContentLoaded', onNavigate);
  onNavigate();
})();
