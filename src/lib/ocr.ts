import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Worker } from 'tesseract.js';
import { Errors } from './errors.js';

const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve('@tesseract.js-data/eng')), '4.0.0_best_int');
let busy = false;

export async function runOcr<T>(
  prepareImage: () => Promise<Buffer>,
  recognize: (worker: Worker, image: Buffer) => Promise<T>,
): Promise<T> {
  if (busy) throw Errors.tooManyRequests('Another image is being scanned. Try again in a moment.');
  busy = true;

  const timeoutError = Errors.serviceUnavailable('The image scan timed out. Try again with a clearer image.');
  let expired = false;
  let startingWorker: Promise<Worker> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const job = async () => {
    const image = await prepareImage();
    const { createWorker, OEM } = await import('tesseract.js');
    if (expired) throw timeoutError;
    startingWorker = createWorker('eng', OEM.LSTM_ONLY, {
      langPath,
      cacheMethod: 'none',
      // Recognition errors are handled by the rejected job promise.
      errorHandler: () => undefined,
    });
    const worker = await startingWorker;
    if (expired) throw timeoutError;
    return recognize(worker, image);
  };
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(timeoutError);
    }, 25_000);
  });

  const runningJob = job();
  try {
    return await Promise.race([runningJob, deadline]);
  } finally {
    clearTimeout(timer);
    if (startingWorker) {
      // Keep the slot reserved until a worker that is still starting can be stopped.
      const cleanup = startingWorker
        .then(worker => worker.terminate())
        .catch(() => undefined)
        .finally(() => { busy = false; });
      if (!expired) await cleanup;
    } else if (expired) {
      // Sharp may still be finishing image preparation after the response timed out.
      void runningJob.catch(() => undefined).finally(() => { busy = false; });
    } else {
      busy = false;
    }
  }
}
