import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

// Use the SDK's native Node network path for Cloud Functions' bounded media reads.
/**
 * @param {string | URL} url
 * @param {{ headers?: import('node:http').OutgoingHttpHeaders, signal?: AbortSignal }} [options]
 * @returns {Promise<Response>}
 */
export function fetchBodianMedia(url, { headers = {}, signal } = {}) {
    return new Promise((resolve, reject) => {
        const target = new URL(url);
        const request = target.protocol === 'https:' ? httpsRequest : target.protocol === 'http:' ? httpRequest : null;
        if (!request) { reject(new TypeError('Invalid media protocol')); return; }
        const upstream = request(target, { method: 'GET', headers, signal, family: 4 }, response => {
            try {
                const outgoing = new Headers();
                for (const [name, value] of Object.entries(response.headers)) {
                    if (value !== undefined) outgoing.set(name, Array.isArray(value) ? value.join(', ') : value);
                }
                const empty = [204, 205, 304].includes(response.statusCode);
                resolve(new Response(empty ? null : Readable.toWeb(response), { status: response.statusCode, headers: outgoing }));
                if (empty) response.destroy();
            } catch (error) {
                response.destroy();
                reject(error);
            }
        });
        upstream.on('error', reject);
        upstream.end();
    });
}
