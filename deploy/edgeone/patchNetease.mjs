import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

// Disable upstream error dumps that can contain response cookies; fail closed if pinned source changes.
const require = createRequire(import.meta.url);
const path = require.resolve('@neteasecloudmusicapienhanced/api/util/request.js');
let source = readFileSync(path, 'utf8');
const marker = "console.log('[ERR]', answer)";
if (source.includes(marker)) {
    source = source.replaceAll(marker, "console.log('[Netease API] upstream request failed')");
    writeFileSync(path, source);
} else if (!source.includes("console.log('[Netease API] upstream request failed')")) {
    throw new Error('Unexpected NetEase request implementation; review log redaction');
}
