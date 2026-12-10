export const json = (value, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const validId = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);

export async function listCatalog(db, admin = false) {
  const [categories, templates, settings] = await db.batch([
    db.prepare('SELECT * FROM epic_categories ORDER BY position, id'),
    db.prepare(admin ? 'SELECT * FROM epic_templates ORDER BY id' :
      'SELECT id, published FROM epic_templates WHERE archived=0 AND published IS NOT NULL'),
    db.prepare('SELECT revision, value FROM epic_settings WHERE id=1'),
  ]);
  const records = templates.results.map(row => ({
    id: row.id,
    published: row.published ? JSON.parse(row.published) : null,
    ...(admin ? { draft: JSON.parse(row.draft), archived: Boolean(row.archived), revision: row.revision } : {}),
  }));
  if (!admin) {
    for (const { published } of records) {
      published.thumbnail = Boolean(published.thumbnail);
      delete published.html;
    }
  }
  const setting = settings.results[0];
  return {
    categories: categories.results,
    templates: records,
    settings: JSON.parse(setting.value),
    ...(admin ? { settingsRevision: setting.revision } : {}),
  };
}

export async function readLimited(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new InputError('File or request is too large.', 413);
  if (!request.body) throw new InputError('A request body is required.');
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw new InputError('File or request is too large.', 413);
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export function frameDocument(source) {
  const escaped = source.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; frame-src about:; base-uri \'none\'; form-action \'none\'">' +
    '<title>Invitation</title><style>body{margin:0}iframe{width:100%;height:100dvh;border:0;display:block}</style>' +
    '<iframe title="Invitation" sandbox srcdoc="' + escaped + '"></iframe></html>';
}
