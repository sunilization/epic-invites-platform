import { cp, mkdir } from 'node:fs/promises';

const paths = [
  '_routes.json', 'admin-assets', 'assets', 'templates', 'index.html', 'editor.html',
  'preview.html', 'heritage-scroll.html', 'robots.txt', 'sitemap.xml', 'favicon.ico',
  'Mangal-Rang-Ramayana-320-Kbps.mp3',
];
const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all(paths.map(path => cp(new URL('../' + path, import.meta.url), new URL(path, output), { recursive: true })));
