import { serveKugouMedia } from '../../sources/kugou/core/kugouMediaRelay.mjs';

// Edge streaming avoids Cloud Functions' buffered response-size limit for complete FLAC files.
export const onRequest = ({ request }) => serveKugouMedia(request);
