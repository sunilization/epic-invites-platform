import { recordHeritageDownload } from '../lib/heritage-notifications.js';

export const onRequestPost = context => recordHeritageDownload(context);
