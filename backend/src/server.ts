import { mkdir } from 'node:fs/promises';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import { startJob, getJob, getJobForVideo } from './jobs.js';
import { readManifest } from './pipeline/run.js';
import { parseVideoId } from './pipeline/ytdlp.js';

// Varsayılan seviye 'warn': bu pencereyi son kullanıcı görüyor ve her istek için
// ham JSON kaydı basmak onu endişelendiriyor. Hata ayıklarken LOG_LEVEL=info ver.
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' } });

await app.register(cors, { origin: true });

await mkdir(config.dataDir, { recursive: true });

app.get('/health', async () => ({
  ok: true,
  translateProvider: config.translateProvider,
  translatorReady:
    config.translateProvider === 'gemini' ? Boolean(config.geminiApiKey) : Boolean(config.openaiApiKey),
}));

app.post<{ Body: { url?: string; force?: boolean } }>('/api/jobs', async (req, reply) => {
  const url = req.body?.url;
  if (!url) return reply.code(400).send({ error: 'url alanı gerekli.' });

  const videoId = parseVideoId(url);
  if (!videoId) return reply.code(400).send({ error: 'Geçerli bir YouTube URL/ID değil.' });

  return startJob(videoId, req.body?.force === true);
});

app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
  const job = getJob(req.params.id);
  if (!job) return reply.code(404).send({ error: 'İş bulunamadı.' });
  return job;
});

/** Extension videoyu açtığında hazır dublaj var mı diye buraya sorar. */
app.get<{ Params: { videoId: string } }>('/api/dub/:videoId', async (req, reply) => {
  const manifest = await readManifest(req.params.videoId);
  if (manifest) return manifest;

  const job = getJobForVideo(req.params.videoId);
  return reply.code(404).send({ error: 'Dublaj yok.', job: job ?? null });
});

await app.listen({ port: config.port, host: '127.0.0.1' });
