import { serveBodianMedia } from '../../sources/bodian/core/bodianMediaRelay.mjs';

// Audio is streamed by the edge runtime; Node Cloud Functions keep the SDK and sealed account.
export const onRequest = ({ request, env }) => serveBodianMedia(request, env);
