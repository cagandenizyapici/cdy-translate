/**
 * Backend ile extension arasındaki tek sözleşme.
 *
 * Seslendirme tamamen tarayıcıda (Web Speech API) yapılır; backend hiç ses
 * dosyası üretmez. Bu, projeyi ücretsiz ve kurulumu hafif tutan bilinçli
 * bir tercih — manifest sadece "ne zaman ne söylenecek" bilgisini taşır.
 */

export interface Cue {
  /** Saniye cinsinden, video zaman çizgisine göre */
  start: number;
  end: number;
  text: string;
}

export interface DubSegment {
  id: number;
  start: number;
  end: number;
  /** Kaynak dildeki orijinal metin — hata ayıklama ve altyazı gösterimi için */
  source: string;
  /** Türkçe çeviri */
  text: string;
}

export type JobStage =
  | 'queued'
  | 'fetching-info'
  | 'transcribing'
  | 'segmenting'
  | 'translating'
  | 'done'
  | 'error';

export interface DubManifest {
  version: 1;
  videoId: string;
  title: string;
  duration: number;
  sourceLang: string;
  targetLang: 'tr';
  /** Metin nereden geldi — kaliteyi kullanıcıya göstermek için */
  transcriptSource: 'captions-manual' | 'captions-auto' | 'audio';
  /** Çeviride kullanılan sözlük alanları — kaliteyi denetlemek için görünür olsun */
  glossaryDomains: string[];
  createdAt: string;
  segments: DubSegment[];
}

export interface JobStatus {
  id: string;
  videoId: string;
  stage: JobStage;
  /** 0-100 */
  progress: number;
  message: string;
  error?: string;
  manifestUrl?: string;
}
