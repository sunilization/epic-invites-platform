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

export function invitationPolicy(interactive = false) {
  const media = interactive ? " script-src 'unsafe-inline'; worker-src blob:; media-src data: blob:; font-src data:; img-src data: blob:;" : ' img-src data:;';
  return "default-src 'none'; style-src 'unsafe-inline'; frame-src about:; base-uri 'none'; form-action 'none';" + media;
}

function escapeFrameSource(source) {
  return source.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function frameDocument(source, { interactive = false, downloads = false, branded = false, sharePreview = false,
  guestUrl, qrImage, cover } = {}) {
  const flags = interactive ? 'allow-scripts allow-forms' + (downloads ? ' allow-downloads' : '') : '';
  const policy = invitationPolicy(interactive);
  const preview = sharePreview ?
    '<meta property="og:title" content="You are invited"><meta property="og:type" content="website">' +
    '<meta property="og:description" content="Open to view your invitation.">' +
    '<meta property="og:image" content="' + escapeFrameSource(cover || 'https://epicinvites.co.in/assets/invitation-share.jpg') + '">' +
    '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' +
    (guestUrl ? '<meta property="og:url" content="' + escapeFrameSource(guestUrl) + '">' : '') : '';
  const credit = branded && !guestUrl ? '<footer style="padding:12px;text-align:center;background:#451321;color:#f4d899;font:12px Georgia;letter-spacing:2px">EPIC INVITES</footer>' : branded ? '<footer style="padding:16px;text-align:center;background:#451321;color:#f4d899;font:12px Georgia;letter-spacing:2px">' +
    (qrImage ? '<img style="display:block;margin:0 auto 12px;max-width:92%;height:auto" alt="QR code for this invitation" src="' + escapeFrameSource(qrImage) + '">' : '') +
    '<span aria-hidden="true" style="display:inline-grid;width:20px;height:20px;place-items:center;border:1px solid #f4d899;border-radius:50%;margin-right:6px">E</span>EPIC INVITES</footer>' : '';
  const pauseAudio = interactive && guestUrl ? escapeFrameSource(
    '<script>document.addEventListener("visibilitychange",()=>{if(document.hidden)document.querySelectorAll("audio,video").forEach(media=>media.pause())});</script>'
  ) : '';
  const prefix = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    preview + '<title>Invitation</title><style>body{margin:0}iframe{width:100%;height:100dvh;border:0;display:block}</style>' +
    (guestUrl ? '' : credit) + '<iframe title="Invitation" sandbox="' + flags + '" srcdoc="';
  const suffix = pauseAudio + '"></iframe>' + (guestUrl ? credit : '') + '</html>';
  if (typeof source === 'string') return prefix + escapeFrameSource(source) + suffix;
  return source.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
    start(controller) { controller.enqueue(prefix); },
    transform(chunk, controller) { controller.enqueue(escapeFrameSource(chunk)); },
    flush(controller) { controller.enqueue(suffix); },
  })).pipeThrough(new TextEncoderStream());
}
