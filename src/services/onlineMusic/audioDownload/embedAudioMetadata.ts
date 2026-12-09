import { AudioDownloadMetadataError, type AudioDownloadMetadata } from './metadataTypes';

// Owns one short-lived worker per download, including startup failures and stalled processing.
export const embedAudioMetadata = async (blob: Blob, metadata: AudioDownloadMetadata): Promise<Blob> => {
    let activeWorker: Worker | undefined;
    try {
        const audio = await blob.arrayBuffer();
        const worker = new Worker(new URL('./metadata.worker.ts', import.meta.url), { type: 'module' });
        activeWorker = worker;
        const result = await new Promise<ArrayBuffer>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Audio metadata worker timed out')), 120_000);
            const finish = (callback: () => void) => {
                clearTimeout(timer);
                callback();
            };
            worker.onmessage = (event: MessageEvent<{ audio?: ArrayBuffer; error?: string }>) => finish(() => {
                if (event.data.audio?.byteLength) resolve(event.data.audio);
                else reject(new Error(event.data.error || 'Audio metadata worker returned no audio'));
            });
            worker.onerror = event => finish(() => reject(new Error(event.message || 'Audio metadata worker failed')));
            worker.onmessageerror = () => finish(() => reject(new Error('Invalid audio metadata worker response')));
            try {
                // A song without artwork has no cover buffer to hand over, so only transfer what exists.
                const transfer = metadata.cover ? [audio, metadata.cover.data] : [audio];
                worker.postMessage({ audio, metadata }, transfer);
            } catch (error) {
                finish(() => reject(error instanceof Error ? error : new Error('Audio metadata worker could not start')));
            }
        });
        return new Blob([result], { type: blob.type });
    } catch (error) {
        throw new AudioDownloadMetadataError('embedding', { cause: error });
    } finally {
        activeWorker?.terminate();
    }
};
