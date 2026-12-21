/** 一次识别独占一个短生命周期的浏览器 Worker。只传像素，不传文件名或文件元数据。 */
const MAX_PIXELS = 16_000_000;
const TIMEOUT_MS = 60_000;

function prepareImage(image: HTMLImageElement): Promise<Uint8Array> {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h || w * h > MAX_PIXELS || Math.max(w, h) > 12000) {
    throw new Error('图片尺寸过大或无法读取，请裁出订单部分后重试。');
  }
  // 放大小号屏幕文字；限制送入 WASM 的像素，避免长截屏占满手机内存。
  const scale = Math.min(Math.max(1, 960 / w), 2, 4096 / Math.max(w, h), Math.sqrt(4_000_000 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('此浏览器暂不能识别图片，请对照手填。');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (!blob) return reject(new Error('图片处理失败，请对照手填。'));
      blob.arrayBuffer().then(buf => resolve(new Uint8Array(buf)), reject);
    }, 'image/png');
  });
}

export async function recognizeReceipt(
  file: File,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
): Promise<string> {
  if (signal.aborted) throw new DOMException('已取消识别', 'AbortError');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error('请选择 10 MiB 以内的 PNG、JPEG 或 WebP 图片。');
  }
  const image = new Image();
  const src = URL.createObjectURL(file);
  let worker: Worker | undefined;
  let stopped = false;
  let interrupt!: (error: Error) => void;
  const cancelled = new Promise<never>((_, reject) => { interrupt = reject; });
  const cancel = () => interrupt(new DOMException('已取消识别', 'AbortError'));
  signal.addEventListener('abort', cancel, { once: true });
  const timer = window.setTimeout(() => interrupt(new Error('识别超时，请裁小图片后重试或对照手填。')), TIMEOUT_MS);
  const failure = () => new Error('本机识别未完成，请重试或对照手填。');
  const run = async () => {
    image.src = src;
    await image.decode().catch(() => { throw new Error('图片无法读取，请重新选择。'); });
    if (stopped) throw failure();
    const pixels = await prepareImage(image);
    if (stopped) throw failure();
    const path = new URL('/ocr/', window.location.origin).href;
    // 与锁定的 Tesseract.js 7 的 src/createWorker.js 保持一致。直接持有 Worker，
    // 使取消和超时在模型初始化前也能终止任务，包括资源加载失败的情形。
    const engine = new Worker(`${path}worker.min.js`);
    worker = engine;
    engine.onerror = event => { event.preventDefault(); interrupt(failure()); };
    engine.onmessageerror = () => interrupt(failure());
    function job(action: string, payload: object, start: number, span: number): Promise<{ text?: string }> {
      return new Promise((resolve, reject) => {
        engine.onmessage = ({ data }) => {
          if (stopped || data.action !== action) return;
          if (data.status === 'resolve') resolve(data.data);
          else if (data.status === 'reject') reject(failure());
          else if (data.status === 'progress') {
            const fraction = Number(data.data?.progress);
            if (Number.isFinite(fraction)) onProgress(start + span * Math.max(0, Math.min(1, fraction)));
          }
        };
        engine.postMessage({ workerId: 'local', jobId: action, action, payload });
      });
    }
    const langs = 'chi_sim';
    await job('load', { options: { lstmOnly: true, corePath: path } }, 0.03, 0.07);
    await job('loadLanguage', { langs, options: { langPath: path, cacheMethod: 'none', gzip: true, lstmOnly: true } }, 0.1, 0.13);
    await job('initialize', { langs, oem: 1, config: {} }, 0.23, 0.07);
    const result = await job('recognize', {
      image: pixels, options: { tessedit_pageseg_mode: '6', user_defined_dpi: '300' }, output: { text: true },
    }, 0.3, 0.69);
    // 简中模型常在相邻汉字间插空格。保留行界、数值和标点原样，不猜改金额、编号或店名。
    const text = (result.text ?? '').replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '$1').trim();
    if (!text) throw new Error('没有读到文字，请换一张清晰的截图或对照手填。');
    onProgress(1);
    return text;
  };
  try {
    return await Promise.race([run(), cancelled]);
  } finally {
    stopped = true;
    window.clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    worker?.terminate();
    image.removeAttribute('src');
    URL.revokeObjectURL(src);
  }
}
