'use strict';

const content = document.getElementById('content');
const statusLine = document.getElementById('status');
const nav = document.querySelector('nav');
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const sectionNames = {
  overview: 'Overview', templates: 'Templates', categories: 'Categories', pricing: 'Pricing',
  orders: 'Customer orders', downloads: 'Download activity', settings: 'Website settings', audit: 'Admin activity',
};
let state;
let section = 'overview';
let selected;
let query = '';
let busy = false;

function element(tag, text, parent, properties = {}) {
  const node = Object.assign(document.createElement(tag), properties);
  if (text !== undefined) node.textContent = text;
  if (parent) parent.append(node);
  return node;
}

function button(parent, label, handler, className = '') {
  const node = element('button', label, parent, { type: 'button', className });
  node.addEventListener('click', handler);
  return node;
}

function field(parent, label, name, value, options = {}) {
  const wrapper = element('label', label, parent);
  const input = element(options.tag || 'input', undefined, wrapper, {
    name, ...options.props,
  });
  if (input.type === 'checkbox') input.checked = value;
  else if (input.type !== 'file' && input.tagName !== 'SELECT') input.value = value ?? '';
  return input;
}

function money(paise) {
  return currency.format(paise / 100);
}

async function request(method = 'GET', body, search = '', type = 'application/json') {
  const response = await fetch('/api/admin' + search, {
    method, cache: 'no-store', redirect: 'error', headers: {
      ...(method !== 'GET' ? { 'X-Epic-Admin': '1', 'Content-Type': type } : {}),
    },
    body: method === 'POST' ? JSON.stringify(body) : body,
  });
  let result;
  try { result = await response.json(); } catch { throw new Error('The admin service could not respond. Reload to sign in again.'); }
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function run(operation, message = '') {
  if (busy) return;
  busy = true;
  content.inert = true;
  statusLine.textContent = 'Working…';
  try {
    await operation();
    state = await request();
    statusLine.textContent = message || ('Signed in as ' + state.admin);
    render();
  } catch (error) {
    statusLine.textContent = error.message;
  } finally {
    busy = false;
    content.inert = false;
  }
}

function switchSection(next) {
  if (busy || !state) return;
  section = next;
  selected = undefined;
  query = '';
  render();
}

nav.addEventListener('click', event => {
  if (event.target.dataset.section) switchSection(event.target.dataset.section);
});

function table(parent, headings, rows, empty = 'No records yet.') {
  if (!rows.length) {
    element('p', empty, parent);
    return;
  }
  const container = element('div', undefined, parent, { className: 'table', tabIndex: 0 });
  const grid = element('table', undefined, container);
  const header = element('tr', undefined, element('thead', undefined, grid));
  for (const title of headings) element('th', title, header, { scope: 'col' });
  const body = element('tbody', undefined, grid);
  for (const values of rows) {
    const row = element('tr', undefined, body);
    for (const value of values) {
      const cell = element('td', undefined, row);
      if (typeof value === 'function') value(cell);
      else cell.textContent = value ?? '—';
    }
  }
}

function drawOverview() {
  const cards = element('div', undefined, content, { className: 'grid' });
  const published = state.templates.filter(item => item.published).length;
  for (const [label, value] of [
    ['Published templates', published], ['Categories', state.categories.length],
    ['Recent orders', state.orders?.length ?? 'Not configured'],
    ['Recent download events', state.downloads?.length ?? 'Not configured'],
  ]) {
    const card = element('article', label, cards, { className: 'card' });
    element('strong', String(value), card);
  }
  element('p', state.uploads ? 'R2 media storage is bound.' : 'Uploads · Not configured', content);
}

function drawTemplates() {
  const controls = element('div', undefined, content, { className: 'controls' });
  button(controls, 'Add template', () => { selected = 'new'; render(); }, 'primary');
  const search = field(controls, 'Search templates', 'search', query, { props: { type: 'search' } });
  const listing = element('div', undefined, content);
  const drawList = () => {
    listing.replaceChildren();
    const matches = state.templates.filter(record => {
      const category = state.categories.find(item => item.id === record.draft.category);
      return [record.draft.name, record.draft.description, category?.name].some(value => value?.toLowerCase().includes(query.toLowerCase()));
    });
    table(listing, ['Template', 'Category', 'Status', 'Price', 'Position', ''], matches.map(record => {
      const draft = record.draft;
      return [draft.name, state.categories.find(item => item.id === draft.category)?.name,
        record.archived ? 'Archived' : record.published ? (JSON.stringify(record.published) === JSON.stringify(draft) ? 'Published' : 'Draft changes') : 'Unpublished',
        draft.free ? 'Free' : money(draft.discount ?? draft.price), draft.position,
        cell => button(cell, 'Manage', () => { selected = record.id; render(); document.getElementById('template-form').scrollIntoView(); }),
      ];
    }), 'No matching templates.');
  };
  search.addEventListener('input', () => { query = search.value; drawList(); });
  drawList();
  if (selected) templateForm(state.templates.find(item => item.id === selected));
}

function templateForm(record) {
  const draft = record?.draft ?? { category: state.categories[0]?.id, price: 0, discount: null, free: true };
  const form = element('form', undefined, content, { id: 'template-form' });
  element('h2', record ? draft.name : 'New template', form);
  const controls = element('div', undefined, form, { className: 'controls' });
  const action = (label, code) => button(controls, label, () => run(async () => {
    const result = await request('POST', { action: code, id: record.id, revision: record.revision });
    selected = result.id;
  }, label + ' action completed.'));
  if (record) {
    action('Duplicate', 'duplicate');
    if (record.archived) {
      action('Restore as draft', 'restore');
      return;
    }
    action('Archive', 'archive');
    if (record.published) action('Unpublish', 'unpublish');
  }
  field(form, 'Template name', 'name', draft.name, { props: { required: true, maxLength: 100 } });
  const category = field(form, 'Category', 'category', undefined, { tag: 'select' });
  for (const item of state.categories) element('option', item.name, category, { value: item.id });
  category.value = draft.category;
  field(form, 'Description', 'description', draft.description, { tag: 'textarea', props: { maxLength: 1500 } });
  const grid = element('div', undefined, form, { className: 'grid' });
  const price = field(grid, 'Regular price (₹)', 'price', draft.price / 100, { props: { type: 'number', min: 0, max: 1000000, step: '.01', required: true } });
  const discount = field(grid, 'Discounted price (₹)', 'discount', draft.discount === null ? '' : draft.discount / 100, { props: { type: 'number', min: 1, max: 1000000, step: '.01' } });
  field(grid, 'Position (lowest first)', 'position', draft.position ?? 0, { props: { type: 'number', min: 0, max: 100000, required: true } });
  const free = field(form, 'Free template', 'free', draft.free, { props: { type: 'checkbox' } });
  field(form, 'Featured on homepage', 'featured', draft.featured || false, { props: { type: 'checkbox' } });
  function priceState() {
    price.disabled = discount.disabled = free.checked;
  }
  free.addEventListener('change', priceState);
  priceState();
  const buttons = element('div', undefined, form, { className: 'controls' });
  element('button', 'Save draft', buttons, { type: 'submit', className: 'primary' });
  const publish = record && button(buttons, 'Publish saved draft', () => run(
    () => request('POST', { action: 'publish', id: record.id, revision: record.revision }), 'Template published.'));
  form.addEventListener('input', () => { if (publish) publish.disabled = true; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const data = form.elements;
      const result = await request('POST', {
        action: record ? 'save' : 'create', id: record?.id, revision: record?.revision,
        name: data.name.value, category: category.value, description: data.description.value,
        free: free.checked, featured: data.featured.checked, price: free.checked ? 0 : Math.round(price.valueAsNumber * 100),
        discount: free.checked || !discount.value ? null : Math.round(discount.valueAsNumber * 100), position: data.position.valueAsNumber,
      });
      selected = result.id;
    }, 'Draft saved.');
  });
  if (record) mediaPanel(record);
}

function mediaPanel(record) {
  const draft = record.draft;
  const panel = element('section', undefined, content, { className: 'card' });
  element('h2', 'Draft preview and media', panel);
  element('h3', draft.name, panel);
  element('p', draft.description, panel);
  element('p', draft.free ? 'Free' : money(draft.discount ?? draft.price), panel);
  const base = '/api/admin/media/' + record.id + '/';
  if (draft.thumbnail) element('img', undefined, panel, { src: base + 'thumbnail', alt: draft.name, className: 'thumb' });
  if (draft.html) {
    const preview = element('iframe', undefined, panel, { title: 'Draft invitation preview' });
    preview.setAttribute('sandbox', '');
    preview.src = base + 'html';
  } else {
    const url = draft.kind === 'heritage' ? '/preview.html' : '/?draftTheme=' + encodeURIComponent(draft.theme) + '#editor';
    element('a', 'Open the bundled design', panel, { href: url, target: '_blank', rel: 'noopener' });
  }
  if (!state.uploads) {
    element('p', 'Uploads · Not configured', panel);
    return;
  }
  for (const [type, label, accept] of [
    ['thumbnail', 'Thumbnail', 'image/png,image/jpeg,image/webp'],
    ['html', 'Invitation HTML', '.html,.htm,text/html'],
  ]) {
    if (type === 'html' && draft.kind === 'heritage') continue;
    const input = field(panel, label, type, undefined, { props: { type: 'file', accept } });
    button(panel, 'Upload ' + label.toLowerCase(), () => {
      const file = input.files[0];
      if (!file) {
        statusLine.textContent = 'Select a file first.';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        statusLine.textContent = 'Files must be 2 MiB or smaller.';
        return;
      }
      const search = new URLSearchParams({ id: record.id, type, revision: record.revision });
      run(() => request('PUT', file, '?' + search, type === 'html' ? 'text/html' : file.type), 'Media saved to draft.');
    });
  }
}

function drawCategories() {
  for (const category of [...state.categories, { name: '', description: '' }]) {
    const form = element('form', undefined, content);
    element('h2', category.id ? category.name : 'Add category', form);
    const name = field(form, 'Category name', 'name', category.name, { props: { required: true, maxLength: 80 } });
    const description = field(form, 'Description', 'description', category.description, { tag: 'textarea', props: { maxLength: 300 } });
    element('button', category.id ? 'Save category' : 'Create category', form, { type: 'submit' });
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(() => request('POST', { action: 'category', id: category.id, name: name.value, description: description.value }), 'Category saved.');
    });
  }
}

function drawSettings() {
  const form = element('form', undefined, content);
  for (const [name, label, maxLength, type] of [
    ['heading', 'Homepage heading', 150, 'text'], ['subheading', 'Homepage description', 500, 'text'],
    ['announcement', 'Announcement banner', 300, 'text'], ['offer', 'Promotional offer', 300, 'text'],
    ['contactEmail', 'Contact email', 254, 'email'], ['whatsapp', 'WhatsApp number with country code', 15, 'tel'],
  ]) field(form, label, name, state.settings[name], { props: { type, maxLength } });
  element('button', 'Save website settings', form, { type: 'submit', className: 'primary' });
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(() => request('POST', {
      ...Object.fromEntries(new FormData(form)), action: 'settings', revision: state.settingsRevision,
    }), 'Website settings saved.');
  });
}

function drawPricing() {
  table(content, ['Template', 'Regular price', 'Discount price', 'Public price', ''], state.templates.map(record => [
    record.draft.name, record.draft.free ? 'Free' : money(record.draft.price),
    record.draft.discount === null ? '—' : money(record.draft.discount),
    record.published ? (record.published.free ? 'Free' : money(record.published.discount ?? record.published.price)) : 'Unpublished',
    cell => button(cell, 'Edit pricing', () => { switchSection('templates'); selected = record.id; render(); document.getElementById('template-form').scrollIntoView(); }),
  ]));
}

function date(value) {
  return new Date(value < 1e12 ? value * 1000 : value).toLocaleString('en-IN');
}

function render() {
  content.replaceChildren();
  element('h1', sectionNames[section], content, { id: 'heading' });
  for (const item of nav.querySelectorAll('button')) {
    if (item.dataset.section === section) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  const draw = { overview: drawOverview, templates: drawTemplates, categories: drawCategories, pricing: drawPricing, settings: drawSettings };
  if (draw[section]) draw[section]();
  if (section === 'orders') table(content, ['Template', 'Amount', 'Status', 'Date'],
    (state.orders ?? []).map(item => [item.invitation_id, money(item.amount), item.status, date(item.created_at)]),
    state.activityUnavailable ? 'Activity temporarily unavailable.' : state.orders === null ? 'Not configured' : 'No orders recorded.');
  if (section === 'downloads') table(content, ['Template', 'Event', 'Status', 'Date'],
    (state.downloads ?? []).map(item => [item.invitation_name, item.event_type, item.status, date(item.created_at)]),
    state.activityUnavailable ? 'Activity temporarily unavailable.' : state.downloads === null ? 'Not configured' : 'No download events recorded.');
  if (section === 'audit') table(content, ['Actor', 'Action', 'Target', 'Date'],
    state.audit.map(item => [item.actor, item.action, item.target, date(item.created_at)]));
}

run(async () => {});
