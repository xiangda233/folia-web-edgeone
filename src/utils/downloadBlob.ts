import { createSafeObjectUrl } from './blobGuards';

// src/utils/downloadBlob.ts
// Hands a completed Blob to the browser as a named download.
// The object URL owns the bytes until the download has read them: a master FLAC can take a while
// to be picked up, and revoking at once makes some browsers (Firefox in particular) fail instead
// of save. The URL is released after the transfer has had time to start and run out of the page.
const REVOKE_DELAY_MS = 60_000;
export const triggerBlobDownload = (blob: Blob, fileName: string): void => {
    const url = createSafeObjectUrl(blob);
    if (!url) throw new TypeError('File download must produce a Blob');
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
};
