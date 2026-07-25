import { randomUUID } from 'node:crypto';
import { runPipeline, readManifest } from './pipeline/run.js';
import type { JobStatus } from './types.js';

/**
 * Basit bellek içi iş kuyruğu. Tek kullanıcı / küçük grup için yeterli;
 * çok kullanıcıya çıkarsak buranın yerini kalıcı bir kuyruk alacak.
 */
const jobs = new Map<string, JobStatus>();
const byVideo = new Map<string, string>();

export function getJob(id: string): JobStatus | undefined {
  return jobs.get(id);
}

export function getJobForVideo(videoId: string): JobStatus | undefined {
  const id = byVideo.get(videoId);
  return id ? jobs.get(id) : undefined;
}

export async function startJob(videoId: string, force = false): Promise<JobStatus> {
  const existing = getJobForVideo(videoId);
  if (existing && !force && existing.stage !== 'error') return existing;

  // Zaten üretilmiş manifest varsa yeniden işleme
  if (!force) {
    const cached = await readManifest(videoId);
    if (cached) {
      const done: JobStatus = {
        id: randomUUID(),
        videoId,
        stage: 'done',
        progress: 100,
        message: 'Çeviri hazır',
        manifestUrl: `/api/dub/${videoId}`,
      };
      jobs.set(done.id, done);
      byVideo.set(videoId, done.id);
      return done;
    }
  }

  const job: JobStatus = {
    id: randomUUID(),
    videoId,
    stage: 'queued',
    progress: 0,
    message: 'Çeviriye hazırlanıyor…',
  };
  jobs.set(job.id, job);
  byVideo.set(videoId, job.id);

  // Bilerek await edilmiyor: istemci durumu yoklayarak takip ediyor
  void runPipeline(videoId, (patch) => Object.assign(job, patch))
    .then(() => {
      job.manifestUrl = `/api/dub/${videoId}`;
    })
    .catch((err: unknown) => {
      job.stage = 'error';
      job.error = err instanceof Error ? err.message : String(err);
      job.message = 'Hata oluştu.';
      // Hatayı sunucu kaydına da yaz: yalnızca iş nesnesinde tutmak, sorunu
      // tarayıcıdaki küçük durum metnine hapsediyordu.
      console.error(`\n[iş ${job.id}] ${videoId} başarısız:\n`, err);
    });

  return job;
}
