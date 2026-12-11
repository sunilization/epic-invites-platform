import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const paths = [
  '_headers', '_routes.json', 'admin-assets', 'assets', 'templates', 'index.html', 'editor.html',
  'preview.html', 'heritage-scroll.html', 'robots.txt', 'sitemap.xml', 'favicon.ico',
  'Mangal-Rang-Ramayana-320-Kbps.mp3',
];
const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all(paths.map(path => cp(new URL('../' + path, import.meta.url), new URL(path, output), { recursive: true })));

const adminScript = await readFile(new URL('../admin-assets/admin.js', import.meta.url));
const scriptHash = createHash('sha256').update(adminScript).digest('hex');
const versionedAssets = new URL('admin-assets/versioned/', output);
const scriptName = `admin.${scriptHash}.js`;
await mkdir(versionedAssets, { recursive: true });
await writeFile(new URL(scriptName, versionedAssets), adminScript);
await writeFile(new URL('../functions/lib/admin-script.generated.js', import.meta.url),
  `export const adminScriptUrl = '/admin-assets/versioned/${scriptName}';\n`);
