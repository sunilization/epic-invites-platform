import { InputError, json } from '../lib/catalog.js';
import { checkoutBody, publishedTemplate } from '../lib/checkout-input.js';

const previewOrigin='https://codex-premium-public.epic-invites-platform.pages.dev';
const encoder=new TextEncoder();

async function fingerprint(input) {
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(input));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function field(value,max,min=0) {
  if (typeof value !== 'string') throw new InputError('Please check the suggestion fields.');
  const clean=value.trim();
  if (clean.length<min || clean.length>max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(clean)) {
    throw new InputError('Please check the suggestion fields.');
  }
  return clean;
}

export async function onRequestPost({request,env}) {
  if (new URL(request.url).origin !== previewOrigin) return json({error:'Not found.'},404);
  if (!env.CATALOG_DB) return json({error:'Suggestions are temporarily unavailable.'},503);
  try {
    const input=await checkoutBody(request,8192);
    const message=field(input.message,2000,10);
    const name=field(input.name ?? '',100);
    const contact=field(input.contact ?? '',120);
    if (input.website) return json({received:true},202);
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
    const phone = /^\+?[\d ()-]+$/.test(contact) && /^\d{8,15}$/.test(contact.replace(/\D/g,''));
    if (contact && !email && !phone) {
      throw new InputError('Enter a valid email or phone number, or leave contact blank.');
    }
    if ((message.match(/https?:\/\//gi) || []).length>2) {
      throw new InputError('Please include no more than two links.');
    }
    const db=env.CATALOG_DB;
    const templateId=input.templateId;
    await publishedTemplate(db,templateId);
    const now=Math.floor(Date.now()/1000);
    const hour=Math.floor(now/3600);
    const bucket=await fingerprint(JSON.stringify([hour,request.headers.get('CF-Connecting-IP') || 'unknown']));
    const digest=await fingerprint(JSON.stringify([bucket,templateId,message.toLowerCase()]));
    const [,, limit] = await db.batch([
      db.prepare('DELETE FROM epic_template_suggestion_limits WHERE expires_at<=?').bind(now),
      db.prepare('DELETE FROM epic_template_suggestions WHERE expires_at<=?').bind(now),
      db.prepare(
        'INSERT INTO epic_template_suggestion_limits(bucket,attempts,expires_at) VALUES (?,1,?) ' +
        'ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts'
      ).bind(bucket,(hour+1)*3600),
      db.prepare(
        'INSERT OR IGNORE INTO epic_template_suggestions(id,template_id,message,customer_name,contact,fingerprint,created_at,expires_at) ' +
        'SELECT ?,?,?,?,?,?,?,? WHERE (SELECT attempts FROM epic_template_suggestion_limits WHERE bucket=?)<=5'
      ).bind(crypto.randomUUID(),templateId,message,name || null,contact || null,digest,now,now+30*86400,bucket),
    ]);
    if ((limit.results?.[0]?.attempts ?? 99)>5) return json({error:'Too many suggestions. Try again later.'},429);
    return json({received:true},202);
  } catch(error) {
    return error instanceof InputError ? json({error:error.message},error.status) :
      json({error:'Suggestions are temporarily unavailable.'},503);
  }
}
