import { serveMedia } from '../../../../lib/catalog-media.js';
export const onRequestGet = context => serveMedia(context, true);
