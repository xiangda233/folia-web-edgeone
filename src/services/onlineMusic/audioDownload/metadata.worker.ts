import { errorMessage } from '../../../utils/errorText';
import type { AudioDownloadMetadata } from './metadataTypes';
import { writeAudioMetadata } from './writeAudioMetadata';

// A dedicated worker keeps whole-song tag writing off the player UI thread.
// TagLib 2.5 exposes no WASM subpath; this static asset URL lets Vite bundle its local binary.
const wasmUrl = new URL('../../../../node_modules/taglib-wasm/dist/taglib-web.wasm', import.meta.url).href;
self.onmessage = (event: MessageEvent<{ audio: ArrayBuffer; metadata: AudioDownloadMetadata }>) => {
    void writeAudioMetadata(event.data.audio, event.data.metadata, { wasmUrl, forceWasmType: 'emscripten' })
        .then(audio => self.postMessage({ audio }, { transfer: [audio] }))
        .catch((error: unknown) => self.postMessage({ error: errorMessage(error) }));
};
