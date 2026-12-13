import { InputError } from './catalog.js';
import { policyPages } from './policy-pages.js';

export const policyFiles = ['refunds','terms','privacy','contact','delivery'];
export const refundCases = {
  duplicate:'Duplicate payments', incorrect:'Incorrect template delivery',
  download:'Unresolved invitation delivery failures', unlock:'Payment unlock failures',
};
const textFields = {
  businessName:100, legalName:160, registrationType:100, address:300, customerPhone:25,
  whatsapp:25, supportEmail:254, grievanceName:100, grievanceDesignation:100, supportHours:160,
};
const numberFields = ['refundWindow','responseMinimum','responseMaximum','initiationDays','creditMinimum','creditMaximum'];
const enabled = row => row ? { ...row, settings: JSON.parse(row.settings), pages: JSON.parse(row.pages) } : null;
const previewHosts = new Set(['admin-management.epic-invites-platform.pages.dev', 'codex-premium-public.epic-invites-platform.pages.dev']);
export const isPolicyPreview = request => previewHosts.has(new URL(request.url).hostname);
export const policyVersion = revision => 'business-policy-' + revision;

export async function loadBusinessPolicy(db, onlyPublished = false) {
  if (!db) return null;
  const table = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='epic_business_policy_versions'").first();
  if (!table) return null;
  return enabled(await db.prepare(
    'SELECT revision,settings,pages,published,created_at FROM epic_business_policy_versions ' +
    (onlyPublished ? 'WHERE published=1 ' : '') + 'ORDER BY revision DESC LIMIT 1'
  ).first());
}

export function verifiedPublicEmail(settings, env) {
  return settings.supportEmail && settings.supportEmail.toLowerCase() === env.EPIC_VERIFIED_SUPPORT_EMAIL?.toLowerCase() ?
    settings.supportEmail : '';
}

export function businessPolicySettings(input) {
  const settings = {};
  for (const [field, limit] of Object.entries(textFields)) {
    const value = input[field];
    if (typeof value !== 'string' || value.trim().length > limit || /[\u0000-\u001f]/.test(value)) {
      throw new InputError('Check the business and support text fields.');
    }
    settings[field] = value.trim();
  }
  if (!settings.businessName || !settings.address || !settings.grievanceName) {
    throw new InputError('Business name, address and grievance contact are required.');
  }
  for (const field of ['customerPhone','whatsapp']) {
    if (settings[field] && !/^\+[1-9]\d{7,14}$/.test(settings[field].replaceAll(' ',''))) {
      throw new InputError('Use an international phone number beginning with + and country code.');
    }
  }
  if (settings.supportEmail && !/^[A-Za-z0-9._%+-]+@epicinvites\.co\.in$/i.test(settings.supportEmail)) {
    throw new InputError('Enter a public support address on epicinvites.co.in.');
  }
  for (const field of numberFields) {
    const value = input[field];
    if (!Number.isInteger(value) || value < 1 || value > 365) throw new InputError('Enter valid whole-number refund and response timelines.');
    settings[field] = value;
  }
  if (settings.responseMaximum < settings.responseMinimum || settings.responseMaximum > 48 ||
    settings.creditMaximum < settings.creditMinimum) throw new InputError('Check the timeline ranges. Support must respond within 48 hours.');
  if (!Array.isArray(input.eligible) || !input.eligible.length ||
    input.eligible.some(item => !Object.hasOwn(refundCases,item))) throw new InputError('Select valid refund eligibility cases.');
  settings.eligible = [...new Set(input.eligible)];
  return settings;
}

const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);

export function renderPolicyPages(settings, { published = false, supportEmail = '' } = {}) {
  const contact = [
    ['Business', settings.businessName], ['Legal business name', settings.legalName],
    ['Registration type', settings.registrationType], ['Business address', settings.address],
    ['Grievance contact', [settings.grievanceName,settings.grievanceDesignation].filter(Boolean).join(' — ')],
    ['Support hours', settings.supportHours],
  ].filter(([,value]) => value).map(([label,value]) => '<dt>' + label + '</dt><dd>' + escape(value) + '</dd>').join('');
  const phone = settings.customerPhone ?
    '<dt>Customer care</dt><dd><a href="tel:' + escape(settings.customerPhone.replaceAll(' ','')) + '">' + escape(settings.customerPhone) + '</a></dd>' : '';
  const email = supportEmail ? '<dt>Email</dt><dd><a href="mailto:' + escape(supportEmail) + '">' + escape(supportEmail) + '</a></dd>' : '';
  const whatsapp = settings.whatsapp ? '<dt>WhatsApp</dt><dd><a href="https://wa.me/' + escape(settings.whatsapp.replace(/[+ ]/g,'')) + '">WhatsApp customer support</a></dd>' : '';
  const values = {
    draft: published ? '' : '<p class="notice">Preview draft. Publication is pending verified merchant details.</p>',
    contact:'<dl>' + contact + phone + email + whatsapp + '</dl>',
    cases:escape(settings.eligible.map(id=>refundCases[id]).join(', ')),
    ...Object.fromEntries(numberFields.map(field=>[field,escape(settings[field])])),
  };
  const pages = policyFiles.map(name => {
    const raw = policyPages[name];
    if (!raw.includes('{{draft}}')) throw new InputError('The policy page source is invalid.',503);
    const html = raw.replace(/{{([a-zA-Z]+)}}/g, (_,key) => {
      if (!Object.hasOwn(values,key)) throw new InputError('A policy page field is unavailable.',503);
      return values[key];
    });
    return [name,published ? html.replace('<meta name="robots" content="noindex">','') : html];
  });
  return Object.fromEntries(pages);
}
