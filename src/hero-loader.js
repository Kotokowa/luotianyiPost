import { raceImageSources, decodeImage, mirrorFor } from './image-sources.js';

async function loadNativeLayer(image, signal) {
  const source = image.currentSrc || image.src;
  const mirror = mirrorFor(source);
  const selected = await raceImageSources(source, async (candidate, attemptSignal) => {
    if (candidate === source) {
      if (image.complete && !image.naturalWidth) image.src = image.src;
      await image.decode();
      return source;
    }
    return (await decodeImage(candidate, attemptSignal)).src;
  }, { signal, sources: mirror ? [source, mirror] : [source] });
  if (selected !== source) {
    image.removeAttribute('srcset');
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.src = selected;
  }
}

export async function loadHeroImages(images, onProgress, { signal, request = fetch, urls = URL } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const totals = images.map(image => Number(image.dataset.bytes) || 1);
  const received = images.map(() => 0);
  const objectURLs = [];
  let previous = 0;
  function progress() {
    const value = Math.max(previous, Math.min(99, received.reduce((a, b) => a + b, 0) / totals.reduce((a, b) => a + b, 0) * 100));
    if (!controller.signal.aborted) { previous = value;onProgress(value); }
  }
  try {
    onProgress(0);
    const layers = await Promise.all(images.map(async (image, index) => {
      if (!image.dataset.src) {
        await loadNativeLayer(image, controller.signal);
        received[index] = totals[index];
        progress();
        return null;
      }
      return raceImageSources(image.dataset.src, async (source, attemptSignal) => {
        let bytesReceived = 0;
        const response = await request(source, { signal: attemptSignal, priority: 'high', credentials: 'same-origin', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error(`Image request failed: ${response.status}`);
        const length = Number(response.headers.get('Content-Length'));
        if (length > 0 && !response.headers.get('Content-Encoding')) totals[index] = length;
        const chunks = [];
        if (response.body) {
          const reader = response.body.getReader();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
              bytesReceived += value.byteLength;received[index] = bytesReceived;
              progress();
            }
          } finally { reader.releaseLock(); }
        } else {
          const bytes = await response.arrayBuffer();
          chunks.push(bytes);bytesReceived = bytes.byteLength;received[index] = bytesReceived;progress();
        }
        attemptSignal.throwIfAborted();
        if (!bytesReceived) throw new Error('Empty image response');
        const blob = new Blob(chunks, { type: response.headers.get('Content-Type') || 'image/webp' });
        if (typeof Image !== 'undefined') {
          const url = urls.createObjectURL(blob);
          objectURLs.push(url);
          await decodeImage(url, attemptSignal);
          return url;
        }
        return blob;
      }, { signal: controller.signal });
    }));
    controller.signal.throwIfAborted();
    for (const [index, image] of images.entries()) {
      const layer = layers[index];
      if (!layer) continue;
      if (typeof layer === 'string') image.src = layer;
      else {
        const url = urls.createObjectURL(layer);
        objectURLs.push(url);image.src = url;
      }
    }
    const decoded = await Promise.allSettled(images.map(image => image.decode()));
    controller.signal.throwIfAborted();
    const failed = decoded.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    onProgress(100);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    for (const url of objectURLs) urls.revokeObjectURL(url);
    signal?.removeEventListener('abort', abort);
  }
}
