const API = 'http://127.0.0.1:8787';

const healthEl = document.getElementById('health');
const urlEl = document.getElementById('url');
const logEl = document.getElementById('log');

async function checkHealth() {
  try {
    const res = await fetch(`${API}/health`);
    const data = await res.json();
    if (!data.translatorReady) {
      healthEl.className = 'health bad';
      healthEl.textContent = 'Backend açık ama çeviri anahtarı yok (.env → GEMINI_API_KEY).';
      return;
    }
    healthEl.className = 'health ok';
    healthEl.textContent = `Backend hazır — ${data.translateProvider}`;
  } catch {
    healthEl.className = 'health bad';
    healthEl.textContent = 'Backend kapalı. backend klasöründe "npm run dev" çalıştır.';
  }
}

// Aktif sekme bir video sayfasıysa linki hazır getir
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (tab?.url?.includes('youtube.com/watch')) urlEl.value = tab.url;
});

document.getElementById('go').addEventListener('click', async () => {
  const url = urlEl.value.trim();
  if (!url) return;
  logEl.textContent = 'Gönderiliyor…';

  try {
    const res = await fetch(`${API}/api/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const job = await res.json();
    if (!res.ok) {
      logEl.textContent = `Hata: ${job.error}`;
      return;
    }
    poll(job.id);
  } catch {
    logEl.textContent = 'Backend\'e ulaşılamadı.';
  }
});

async function poll(jobId) {
  const res = await fetch(`${API}/api/jobs/${jobId}`);
  const job = await res.json();

  if (job.stage === 'error') {
    logEl.textContent = `Hata: ${job.error}`;
    return;
  }
  logEl.textContent = `${job.message} (%${job.progress})`;
  if (job.stage === 'done') {
    logEl.textContent = 'Hazır! Video sayfasını yenile ve dublajı başlat.';
    return;
  }
  setTimeout(() => poll(jobId), 1500);
}

checkHealth();
