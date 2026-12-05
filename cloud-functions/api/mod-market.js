import { createModMarketRelay } from '../_shared/modMarket.mjs';

// Fetch only allowlisted public resources from the official Folium market.
const relay = createModMarketRelay();
export const onRequest = ({ request }) => relay(request);
