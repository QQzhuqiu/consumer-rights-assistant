import type { LocalMaterial } from '@/types/extraction';

export const EVIDENCE_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const TYPE_LABELS: Record<string, string> = {
  'image/jpeg': 'JPEG 图片',
  'image/png': 'PNG 图片',
  'image/webp': 'WebP 图片',
  'application/pdf': 'PDF 文档',
};

export type LoadedEvidence = {
  file: File;
  objectUrl: string;
  kind: 'image' | 'pdf';
  typeLabel: string;
  material: LocalMaterial;
};

type EvidenceLoadOutcome =
  | { status: 'success'; generation: number; evidence: LoadedEvidence }
  | { status: 'error'; generation: number; message: string }
  | { status: 'cancelled'; generation: number };

type EvidenceFileDependencies = {
  createObjectURL: (file: File) => string;
  revokeObjectURL: (url: string) => void;
  decodeImage: (url: string, signal: AbortSignal) => Promise<void>;
  readPdfHeader: (file: File) => Promise<string>;
  createId: () => string;
};

export function validateEvidenceFile(file: File): string | null {
  if (file.size === 0) return '文件内容为空，请选择有内容的凭证。';
  if (!Object.hasOwn(TYPE_LABELS, file.type)) {
    return '无法预览该文件类型，请选择 JPEG、PNG、WebP 图片或 PDF。';
  }
  if (file.size > MAX_FILE_SIZE) return '文件超过 10 MiB 上限，请选择更小的凭证。';
  return null;
}

/** 在独立 Image 中完成解码；对象地址仍由 loader 统一回收。 */
function decodeLocalImage(url: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      image.onload = null;
      image.onerror = null;
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      finish(new DOMException('本地文件检查已取消', 'AbortError'));
      image.src = '';
    };
    signal.addEventListener('abort', abort, { once: true });
    image.onerror = () => finish(new Error('图片无法解码，可能已损坏，请选择可正常打开的图片。'));
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        finish(new Error('图片没有可读取的图像内容。'));
        return;
      }
      if (typeof image.decode === 'function') {
        void image.decode().then(
          () => finish(),
          () => finish(new Error('图片无法解码，可能已损坏，请重新选择。')),
        );
      } else finish();
    };
    image.src = url;
    if (signal.aborted) abort();
  });
}

/**
 * 一个已选文件和最多一个待验证文件。验证完成前不撤销当前预览，
 * 新尝试、移除或卸载立即回收待验证地址，并使迟到结果失效。
 */
export function createEvidenceFileLoader(overrides: Partial<EvidenceFileDependencies> = {}) {
  const dependencies: EvidenceFileDependencies = {
    createObjectURL: (file) => URL.createObjectURL(file),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    decodeImage: decodeLocalImage,
    readPdfHeader: (file) => file.slice(0, 1024).text(),
    createId: () => crypto.randomUUID(),
    ...overrides,
  };
  let generation = 0;
  let disposed = false;
  let current: LoadedEvidence | null = null;
  let pending: { controller: AbortController; objectUrl: string | null } | null = null;

  const releasePending = () => {
    if (!pending) return;
    const previous = pending;
    pending = null;
    previous.controller.abort();
    if (previous.objectUrl !== null) {
      dependencies.revokeObjectURL(previous.objectUrl);
      previous.objectUrl = null;
    }
  };
  const cancelPending = () => {
    generation += 1;
    releasePending();
  };
  const isLatest = (attempt: number) => !disposed && generation === attempt;
  const clear = () => {
    cancelPending();
    if (current) dependencies.revokeObjectURL(current.objectUrl);
    current = null;
  };

  return {
    isLatest,
    cancelPending,
    clear,
    getCurrent: () => current,
    dispose: () => {
      disposed = true;
      clear();
    },
    async select(file: File): Promise<EvidenceLoadOutcome> {
      cancelPending();
      const attempt = generation;
      if (disposed) return { status: 'cancelled', generation: attempt };
      const validationMessage = validateEvidenceFile(file);
      if (validationMessage) {
        return { status: 'error', generation: attempt, message: validationMessage };
      }

      const job = { controller: new AbortController(), objectUrl: null as string | null };
      pending = job;
      const isPdf = file.type === 'application/pdf';
      try {
        if (isPdf) {
          const header = await dependencies.readPdfHeader(file);
          if (!isLatest(attempt)) return { status: 'cancelled', generation: attempt };
          if (!header.includes('%PDF-')) {
            throw new Error('未找到 PDF 文件标识，不能将这份内容作为 PDF 预览。');
          }
        }
        job.objectUrl = dependencies.createObjectURL(file);
        if (!isPdf) await dependencies.decodeImage(job.objectUrl, job.controller.signal);
        if (!isLatest(attempt)) return { status: 'cancelled', generation: attempt };

        const evidence: LoadedEvidence = {
          file,
          objectUrl: job.objectUrl,
          kind: isPdf ? 'pdf' : 'image',
          typeLabel: TYPE_LABELS[file.type],
          material: { id: dependencies.createId(), name: file.name, kind: isPdf ? 'pdf' : 'image' },
        };
        const previous = current;
        current = evidence;
        job.objectUrl = null;
        if (previous) dependencies.revokeObjectURL(previous.objectUrl);
        return { status: 'success', generation: attempt, evidence };
      } catch (error) {
        if (!isLatest(attempt)) return { status: 'cancelled', generation: attempt };
        return {
          status: 'error',
          generation: attempt,
          message: error instanceof Error
            ? error.message
            : '无法建立本地预览，请重新选择文件。',
        };
      } finally {
        if (pending === job) pending = null;
        if (job.objectUrl !== null) {
          dependencies.revokeObjectURL(job.objectUrl);
          job.objectUrl = null;
        }
      }
    },
  };
}
