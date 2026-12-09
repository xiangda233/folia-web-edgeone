import { createSafeObjectUrl } from './blobGuards';

// src/utils/downloadBlob.ts
// Hands a completed Blob to the browser as a named download.
export const triggerBlobDownload = (blob: Blob, fileName: string): void => {
    const url = createSafeObjectUrl(blob);
    if (!url) throw new TypeError('File download must produce a Blob');
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
};
