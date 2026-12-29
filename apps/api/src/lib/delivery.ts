import type { Delivery } from '@sofiflix/shared';

export const deliveryOf = (url: string): Delivery => (new URL(url).pathname.toLowerCase().endsWith('.m3u8') ? 'hls' : 'progressive');
