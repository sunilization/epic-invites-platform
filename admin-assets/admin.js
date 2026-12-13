'use strict';

const content = document.getElementById('content');
const statusLine = document.getElementById('status');
const nav = document.querySelector('nav');
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const sectionNames = {
  overview: 'Overview', templates: 'Templates', categories: 'Categories', pricing: 'Pricing',
  orders: 'Customer orders', downloads: 'Download activity', settings: 'Website settings', audit: 'Admin activity', business: 'Business & Support', grievances: 'Grievances', suggestions: 'Suggestions',
};
let state;
let section = 'overview';
let selected;
let query = '';
let busy = false;
let needsReload = false;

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

async function request(method = 'GET', body, search = '', type = 'application/json', endpoint = '/api/admin') {
  let response;
  try {
    response = await fetch(endpoint + search, {
      method, cache: 'no-store', redirect: 'manual', headers: {
        ...(method !== 'GET' ? { 'X-Epic-Admin': '1', 'Content-Type': type } : {}),
      },
      body: method === 'POST' ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error('Could not reach the admin service. Check your connection and try again.');
  }
  if (response.type === 'opaqueredirect' || response.status === 401) {
    throw new Error('Your admin session expired. Reopen the admin page and sign in again.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const fallback = response.status === 403 ? 'This request was denied. Check your admin session.' :
      'The admin service returned an error (' + response.status + ').';
    throw new Error(result?.error || fallback);
  }
  if (!result) throw new Error('The admin service returned an unexpected response.');
  return result;
}

function showStatus(message, kind = '') {
  statusLine.textContent = message;
  statusLine.dataset.kind = kind;
}

async function run(operation, message = '', loading = 'Working…') {
  if (busy || needsReload) return;
  busy = true;
  content.inert = true;
  showStatus(loading, 'pending');
  let committed = false;
  try {
    await operation();
    committed = Boolean(message);
    state = await request();
    render();
    showStatus(message || ('Signed in as ' + state.admin), message ? 'success' : '');
  } catch (error) {
    showStatus(committed ? message + ' Reload the admin page to refresh the editor. ' + error.message : error.message, 'error');
  } finally {
    busy = false;
    // Keep stale revisions out of subsequent mutations if the write succeeded but reloading failed.
    needsReload = committed && statusLine.dataset.kind === 'error';
    content.inert = needsReload;
  }
}

function switchSection(next) {
  if (busy || needsReload || !state) return;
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
    ['Recorded template downloads', state.testCheckout?.downloads.reduce((sum, item) => sum + item.downloads, 0) ?? 'Not available'],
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
  const format = record ? null : field(form, 'Template format', 'kind', undefined, { tag: 'select' });
  if (format) {
    element('option', 'Upload invitation HTML', format, { value: 'uploaded' });
    element('option', 'Classic customer editor', format, { value: 'classic' });
  }
  const controls = element('div', undefined, form, { className: 'controls' });
  const action = (label, code) => button(controls, label, () => run(async () => {
    const result = await request('POST', { action: code, id: record.id, revision: record.revision });
    selected = result.id;
  }, label + ' action completed.'));
  if (record) {
    action('Duplicate', 'duplicate');
    if (record.archived) {
      action('Restore as draft', 'restore');
      versionPanel(record);
      return;
    }
    action('Delete from storefront', 'archive');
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
  const hint = element('p', record ?
    (draft.featured ? 'Publishing will list this template on the homepage and in its collection.' :
      'Publishing will list this template in its collection. Select Featured on homepage to show it there as well.') :
    'Save the draft to open the HTML and cover upload controls.', form, { id: 'publish-hint' });
  hint.setAttribute('aria-live', 'polite');
  const publish = record && button(buttons, 'Publish saved draft', () => run(
    () => request('POST', { action: 'publish', id: record.id, revision: record.revision }),
    draft.featured ? 'Published to the homepage and its collection.' : 'Published to its collection.', 'Publishing the saved draft…'));
  if (publish) {
    publish.setAttribute('aria-describedby', hint.id);
    if (draft.kind === 'uploaded' && !draft.html) {
      publish.disabled = true;
      hint.textContent = 'Upload an invitation HTML file before publishing.';
    }
  }
  form.addEventListener('input', () => {
    if (publish) publish.disabled = true;
    hint.textContent = 'You have unsaved changes. Save the draft before publishing.';
  });
  form.addEventListener('invalid', event => {
    showStatus('Draft could not be saved. ' + event.target.validationMessage, 'error');
  }, true);
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const data = form.elements;
      const result = await request('POST', {
        action: record ? 'save' : 'create', id: record?.id, revision: record?.revision,
        ...(format ? { kind: format.value } : {}),
        name: data.name.value, category: category.value, description: data.description.value,
        free: free.checked, featured: data.featured.checked, price: free.checked ? 0 : Math.round(price.valueAsNumber * 100),
        discount: free.checked || !discount.value ? null : Math.round(discount.valueAsNumber * 100), position: data.position.valueAsNumber,
      });
      selected = result.id;
    }, 'Draft saved. The storefront is unchanged until you publish.', 'Saving draft…').then(() => {
      if (!record) document.getElementById('template-media')?.scrollIntoView();
    });
  });
  if (record) { mediaPanel(record); versionPanel(record); }
}

function mediaPanel(record) {
  const draft = record.draft;
  const panel = element('section', undefined, content, { className: 'card', id: 'template-media' });
  element('h2', 'Upload invitation files', panel);
  if (!state.uploads) {
    element('p', 'Upload storage is unavailable for this environment.', panel);
  } else {
    for (const [type, label, accept, max] of [
      ['html', 'Invitation HTML', '.html,.htm,text/html', 24],
      ['thumbnail', 'Cover thumbnail', 'image/png,image/jpeg,image/webp', 2],
    ]) {
      if (type === 'html' && draft.kind === 'heritage') continue;
      const input = field(panel, label, type, undefined, { props: { type: 'file', accept } });
      const verb = draft[type] ? 'Replace ' : 'Upload ';
      button(panel, verb + label.toLowerCase(), () => {
        const file = input.files[0];
        if (!file) return showStatus('Select a file first.', 'error');
        if (!file.size || file.size > max * 1024 * 1024) {
          return showStatus(label + ' must be nonempty and no larger than ' + max + ' MiB.', 'error');
        }
        const search = new URLSearchParams({ id: record.id, type, revision: record.revision });
        run(() => request('PUT', file, '?' + search, type === 'html' ? 'text/html' : file.type),
          label + ' saved to draft.', 'Uploading ' + label.toLowerCase() + '…');
      });
      element('p', 'Up to ' + max + ' MiB.', panel);
    }
  }
  element('h2', 'Draft preview and editor compatibility', panel);
  const base = '/api/admin/media/' + encodeURIComponent(record.id) + '/';
  const revisionQuery = '?revision=' + record.revision;
  if (draft.thumbnail) element('img', undefined, panel, { src: base + 'thumbnail' + revisionQuery, alt: draft.name, className: 'thumb' });
  if (draft.html) {
    element('p', draft.embeddedEditor ?
      'A built-in invitation editor was detected. Check its controls in the preview. It is separate from the Classic customer editor.' :
      'Standalone HTML. The Classic customer editor cannot edit fields in this file.', panel);
    const preview = element('iframe', undefined, panel, { title: 'Draft invitation preview' });
    preview.setAttribute('sandbox', draft.interactive ? 'allow-scripts allow-forms' : '');
    preview.src = base + 'html' + revisionQuery;
  } else if (draft.kind === 'uploaded') {
    element('p', 'Upload HTML to preview the invitation. Embed images, audio and fonts in the file.', panel);
  } else {
    const url = draft.kind === 'heritage' ? '/preview.html' : '/?draftTheme=' + encodeURIComponent(draft.theme) + '#editor';
    element('a', 'Open the bundled design', panel, { href: url, target: '_blank', rel: 'noopener' });
  }
}

function versionPanel(record) {
  const panel = element('section', undefined, content, { className: 'card' });
  element('h2', 'Template version history', panel);
  const entries = element('div', undefined, panel, { ariaLive: 'polite' });
  async function showVersions(before) {
    entries.textContent = 'Loading versions…';
    try {
      const params = new URLSearchParams({ history: record.id });
      if (before) params.set('before', before);
      const { versions, next } = await request('GET', undefined, '?' + params);
      entries.replaceChildren();
      table(entries, ['Version', 'Name', 'Date', 'State', ''], versions.map(version => [
        version.revision, version.name, date(version.created_at),
        version.archived ? 'Deleted from storefront' : version.published ? 'Published' : 'Draft',
        cell => {
          if (!record.archived && version.revision !== record.revision) {
            button(cell, 'Restore version ' + version.revision + ' as draft', () => run(
              () => request('POST', { action: 'rollback', id: record.id, revision: record.revision, version: version.revision }),
              'Version restored to draft. Publish it to update the storefront.'
            ));
          }
        },
      ]));
      if (next !== null) button(entries, 'Older versions', () => showVersions(next));
    } catch (error) {
      entries.textContent = error.message;
    }
  }
  button(panel, 'View version history', () => showVersions());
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

function templateName(id) {
  return state.templates.find(item => item.id === id)?.draft.name ?? id;
}

function drawTestSales() {
  element('h2', 'Razorpay Test Mode', content);
  element('p', 'Test orders generate zero verified income.', content);
  const reports = state.testCheckout?.reports ?? [];
  const periods = ['Today', 'This week', 'This month'];
  table(content, ['Period (IST)', 'Captured test orders', 'Simulated amount'], periods.flatMap(period => {
    const report = reports.find(item => item.label === period);
    return report ? [[period, report.sales, money(report.amount)]] : [];
  }), 'Test sales totals are unavailable.');
  table(content, ['Template', 'Simulated amount', 'Status', 'Date'], (state.testCheckout?.orders ?? []).map(item => [
    templateName(item.template_id), money(item.amount), item.status, date(item.created_at),
  ]), state.testCheckout ? 'No Razorpay test orders recorded.' : 'Razorpay test orders are unavailable.');
}

function drawPaymentOrders() {
  const mode = state.liveCheckoutRevenue ? 'live' : 'test';
  element('h2',mode === 'live' ? 'Live payment orders' : 'Test payment orders',content);
  const list = element('div',undefined,content,{ariaLive:'polite'});
  const detail = element('div',undefined,content,{ariaLive:'polite'});
  const fetchPage = args => request('GET',undefined,'/payment-orders?'+new URLSearchParams({mode,...args}));
  async function refunds(payment,offset=0) {
    detail.textContent = 'Checking refund status…';
    try {
      const result=await fetchPage({payment,offset});
      detail.replaceChildren();
      element('h3','Provider refund status',detail);
      table(detail,['Refund reference','Status','Amount','Date'],result.rows.map(row=>[
        row.id,row.status,money(row.amount),date(row.created_at),
      ]),'No refunds found for this payment.');
      if (offset) button(detail,'Previous refunds',()=>refunds(payment,offset-25));
      if (result.next!==null) button(detail,'More refunds',()=>refunds(payment,result.next));
    } catch(error) { detail.textContent=error.message; }
  }
  async function orders(offset=0) {
    list.textContent='Loading payment orders…';
    try {
      const result=await fetchPage({offset});
      list.replaceChildren();
      table(list,['Template','Order reference','Payment reference','Status','Amount','Refunded','Created'],result.rows.map(row=>[
        templateName(row.template_id),row.provider_order_id ?? '—',row.provider_payment_id ?? '—',row.state,
        money(row.amount),row.refunded===null ? '—' : money(row.refunded),date(row.created_at),
      ]));
      const actions=element('div',undefined,list);
      for (const row of result.rows.filter(row=>row.provider_payment_id)) {
        button(actions,'Refund status for '+row.provider_payment_id,()=>refunds(row.provider_payment_id));
      }
      if (offset) button(list,'Previous orders',()=>orders(offset-25));
      if (result.next!==null) button(list,'More orders',()=>orders(result.next));
    } catch(error) { list.textContent=error.message; }
  }
  void orders();
}

function drawLiveRevenue() {
  element('h2', 'Razorpay Live revenue', content);
  if (!state.liveCheckoutRevenue) {
    element('p', 'Live revenue reporting is unavailable.', content);
    return;
  }
  element('p', 'Amounts are grouped by capture date in IST. Net sales subtract recorded refunds. Settlement credits and debits are shown separately.', content);
  const periods = ['Today', 'This week', 'This month'];
  table(content, ['Period', 'Captured', 'Gross', 'Refunded', 'Net sales', 'Gateway fee', 'Tax included in fee'], periods.flatMap(period => {
    const row = state.liveCheckoutRevenue.find(item => item.label === period);
    if (!row) return [];
    return [[period, row.orders, money(row.gross), money(row.refunded), money(row.net),
      row.missing_fee ? 'Incomplete' : money(row.fee ?? 0),
      row.missing_tax ? 'Incomplete' : money(row.tax ?? 0)]];
  }));
  element('h2', 'Settlement reconciliation', content);
  element('p', 'Compare Razorpay settlement entries with recorded EPIC INVITES payments and refunds.', content);
  const form = element('form', undefined, content);
  const day = field(form, 'Settlement date', 'day', '', { props: { type: 'date', required: true } });
  const submit = element('button', 'Check settlements', form, { type: 'submit' });
  const results = element('div', undefined, content, { ariaLive: 'polite' });
  async function load(selectedDay, offset) {
    submit.disabled = true;
    results.textContent = 'Checking settlements…';
    try {
      const args = new URLSearchParams({ day: selectedDay, offset });
      const { rows, next } = await request('GET', undefined, '/settlements?' + args);
      results.replaceChildren();
      const amounts = value => value === null ? '—' : money(value);
      table(results, ['Template', 'Entry', 'Payment', 'Settlement', 'Status', 'Credit', 'Debit', 'Gateway fee', 'Tax', 'Match'],
        rows.map(row => [templateName(row.templateId), row.type, row.paymentId, row.settlementId, row.status,
          amounts(row.credit), amounts(row.debit), amounts(row.fee), amounts(row.tax), row.match ? 'Matched' : 'Review']),
        'No EPIC INVITES entries on this page.');
      if (offset > 0) button(results, 'Previous page', () => load(selectedDay, offset - 50));
      if (next !== null) button(results, 'Next page', () => load(selectedDay, next));
    } catch (error) {
      results.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    void load(day.value, 0);
  });
}

function drawBusinessPolicy() {
  const policy = state.businessPolicy;
  if (!policy) {
    element('p', 'Business policy storage is unavailable.', content);
    return;
  }
  element('p', 'Current revision ' + policy.revision + ' · Published revision ' +
    (policy.publishedRevision ?? 'none') + ' · Support email ' + (policy.supportVerified ? 'verified' : 'pending verification'), content);
  const form = element('form', undefined, content);
  const inputs = {};
  for (const [name, label] of Object.entries({
    businessName:'Public business name', legalName:'Verified legal business name', registrationType:'Verified registration type',
    address:'Business address', customerPhone:'Customer care phone', whatsapp:'WhatsApp Business number',
    supportEmail:'Public support email', grievanceName:'Grievance officer name',
    grievanceDesignation:'Grievance officer designation', supportHours:'Customer support hours',
  })) inputs[name] = field(form,label,name,policy.settings[name]);
  const timelines = {
    refundWindow:'Refund request window in calendar days', responseMinimum:'Earliest response in hours',
    responseMaximum:'Latest response in hours', initiationDays:'Refund initiation in business days',
    creditMinimum:'Earliest expected bank credit in business days', creditMaximum:'Latest expected bank credit in business days',
  };
  for (const [name,label] of Object.entries(timelines)) {
    inputs[name] = field(form,label,name,policy.settings[name],{props:{type:'number',min:1,max:365,required:true}});
  }
  const cases = element('fieldset',undefined,form);
  element('legend','Eligible refund cases',cases);
  const eligibility = Object.entries({
    duplicate:'Duplicate payments', incorrect:'Incorrect template delivery',
    download:'Unresolved invitation delivery failures', unlock:'Payment unlock failures',
  }).map(([name,label]) => field(cases,label,name,policy.settings.eligible.includes(name),{props:{type:'checkbox'}}));
  const legal = field(form,'I confirm the legal business and grievance officer details','confirmedLegalDetails',false,{props:{type:'checkbox'}});
  function save(publish) {
    if (!form.reportValidity()) return;
    const settings = Object.fromEntries(Object.entries(inputs).map(([key,input]) =>
      [key,Object.hasOwn(timelines,key) ? input.valueAsNumber : input.value]));
    settings.eligible = eligibility.filter(item=>item.checked).map(item=>item.name);
    void run(() => request('POST',{action:'business-policy',revision:policy.revision,settings,publish,confirmedLegalDetails:legal.checked}),
      publish ? 'Policy settings published.' : 'Policy draft saved.');
  }
  button(form,'Save draft',()=>save(false));
  button(form,'Publish settings',()=>save(true));
  form.addEventListener('submit',event=>event.preventDefault());
  element('h2','Policy version history',content);
  const history = element('div',undefined,content);
  async function showHistory(before) {
    try {
      const result = await request('GET',undefined,'?businessPolicyHistory=1' + (before ? '&before=' + before : ''));
      history.replaceChildren();
      table(history,['Revision','Status','Actor','Date'],result.versions.map(item=>[
        item.revision,item.published ? 'Published' : 'Draft',item.actor,date(item.created_at),
      ]));
      if (result.next) button(history,'Older revisions',()=>showHistory(result.next));
      if (before) button(history,'Latest revisions',()=>showHistory());
    } catch (error) {
      history.textContent = error.message;
    }
  }
  void showHistory();
}

function drawGrievances() {
  const endpoint = '/api/admin/grievances';
  const get = search => request('GET', undefined, search, undefined, endpoint);
  const post = input => request('POST', input, '', undefined, endpoint);
  const stateOf = row => row.resolved_at ? 'Resolved' : row.recorded_at ? 'In review' : 'Acknowledged';
  const intake = element('form',undefined,content);
  element('h2','Record a complaint received by email or phone',intake);
  const text = field(intake,'Complaint as received','complaint','',{tag:'textarea',props:{required:true,maxLength:4000,rows:4}});
  element('p','Send the receipt and private tracking code to the verified complainant through the original support channel.',intake);
  const received = field(intake,'Received at (India Standard Time)','receivedAt','',{props:{type:'datetime-local',required:true}});
  const receipt = element('pre',undefined,intake);
  button(intake,'Create support receipt',async event=>{
    if (!intake.reportValidity()) return;
    event.currentTarget.disabled = true;
    try {
      const row = await post({action:'intake',text:text.value,receivedAt:received.value});
      receipt.textContent = 'Reference: ' + row.id + '\nPrivate tracking code: ' + row.trackingCode +
        '\nAcknowledged: ' + date(row.acknowledged_at) + '\nResolution due: ' + date(row.due_at) +
        '\n\nComplaint as received\n' + row.complaint;
      intake.reset();
      await list();
    } catch (error) { receipt.textContent = error.message; }
    finally { intake.querySelector('button').disabled = false; }
  });
  intake.addEventListener('submit',event=>event.preventDefault());
  element('h2','Complaint queue',content);
  const queue = element('div',undefined,content);
  const details = element('section',undefined,content);

  async function list(after) {
    queue.replaceChildren();
    try {
      const search = after ? '?before=' + after.created_at + '&cursor=' + encodeURIComponent(after.id) : '';
      const {rows,more} = await get(search);
      const items = element('ul',undefined,queue);
      for (const row of rows) {
        const item = element('li',undefined,items);
        const lateAck = row.acknowledged_at - row.created_at > 48 * 3600;
        const overdue = !row.resolved_at && row.due_at * 1000 < Date.now();
        button(item,row.id,()=>open(row.id));
        item.append(' ' + stateOf(row) + ' · ' + row.source + ' · Due ' + date(row.due_at) + (overdue ? ' · Overdue' : '') + (lateAck ? ' · Late acknowledgement' : ''));
      }
      if (!rows.length) element('p','No complaints on this page.',queue);
      if (more) button(queue,'Older complaints',()=>list(rows.at(-1)));
      if (after) button(queue,'Newest complaints',()=>list());
    } catch (error) { queue.textContent = error.message; }
  }

  async function open(id) {
    details.replaceChildren();
    try {
      const row = await get('?id=' + encodeURIComponent(id));
      element('h2',row.id + ' · ' + stateOf(row),details);
      element('p','Acknowledged ' + date(row.acknowledged_at) + ' · Due ' + date(row.due_at),details);
      element('h3','Complaint as submitted',details);
      element('pre',row.complaint,details);
      if (row.recorded_copy) {
        element('h3','Recorded complaint copy',details);
        element('pre',row.recorded_copy,details);
      }
      if (row.resolution) {
        element('h3','Resolution',details);
        element('pre',row.resolution,details);
        return;
      }
      const form = element('form',undefined,details);
      const record = !row.recorded_at;
      const input = field(form,record ? 'Complaint as recorded by the grievance officer' : 'Resolution for the complainant',
        'reply',record ? row.complaint : '',{tag:'textarea',props:{required:true,maxLength:4000,rows:4}});
      const status = element('p',undefined,form,{role:'status'});
      const save = button(form,record ? 'Provide recorded copy' : 'Resolve complaint',async ()=>{
        if (!form.reportValidity()) return;
        save.disabled = true;
        try {
          await post({action:record ? 'record' : 'resolve',id,revision:row.revision,text:input.value});
          await Promise.all([open(id),list()]);
        } catch (error) { status.textContent=error.message; }
        finally { save.disabled=false; }
      });
      form.addEventListener('submit',event=>event.preventDefault());
    } catch (error) { details.textContent=error.message; }
  }
  void list();
}

function drawSuggestions() {
  const endpoint = '/api/admin/suggestions';
  const statuses = ['pending', 'reviewed', 'accepted', 'completed', 'rejected'];
  const filter = field(content, 'Status', 'status-filter', '', {tag:'select'});
  element('option', 'All statuses', filter, {value:''});
  for (const status of statuses) element('option', status, filter, {value:status});
  const queue = element('section', undefined, content);
  let sequence = 0;

  async function load(after) {
    const requestId = ++sequence;
    const params = new URLSearchParams({ status:filter.value });
    if (after) {
      params.set('before', after.created_at);
      params.set('cursor', after.id);
    }
    queue.replaceChildren();
    element('p','Loading suggestions…',queue,{role:'status'});
    try {
      const {rows, more} = await request('GET', undefined, '?' + params, undefined, endpoint);
      if (requestId !== sequence) return;
      queue.replaceChildren();
      for (const row of rows) {
        const card = element('form', undefined, queue);
        card.addEventListener('submit', event => event.preventDefault());
        element('h2', row.template_name || row.template_id, card);
        element('p', date(row.created_at), card);
        element('p', row.message, card);
        if (row.customer_name) element('p', 'Name: ' + row.customer_name, card);
        if (row.contact) element('p', 'Contact: ' + row.contact, card);
        const select = field(card,'Review status','status',row.status,{tag:'select'});
        for (const value of statuses) element('option',value,select,{value});
        select.value = row.status;
        const statusLine = element('p',undefined,card,{role:'status'});
        const save = button(card,'Save status', async () => {
          if (select.value === row.status) return;
          save.disabled = true;
          try {
            await request('POST',{id:row.id,revision:row.revision,status:select.value},'',undefined,endpoint);
            if (requestId === sequence) await load(after);
          } catch (error) { statusLine.textContent = error.message; }
          finally { save.disabled = false; }
        });
      }
      if (!rows.length) element('p','No suggestions in this view.',queue);
      if (more) button(queue,'Older suggestions',() => load(rows.at(-1)));
      if (after) button(queue,'Newest suggestions',() => load());
    } catch (error) { if (requestId === sequence) queue.textContent = error.message; }
  }

  filter.addEventListener('change',() => load());
  void load();
}

function render() {
  content.replaceChildren();
  element('h1', sectionNames[section], content, { id: 'heading' });
  for (const item of nav.querySelectorAll('button')) {
    if (item.dataset.section === 'suggestions') item.hidden = !state.suggestionReview;
    if (item.dataset.section === section) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  const draw = { overview: drawOverview, templates: drawTemplates, categories: drawCategories, pricing: drawPricing, settings: drawSettings, business: drawBusinessPolicy, grievances: drawGrievances, suggestions: drawSuggestions };
  if (draw[section]) draw[section]();
  if (section === 'orders') {
    drawPaymentOrders();
    drawLiveRevenue();
    drawTestSales();
    element('h2', 'Legacy order records', content);
    table(content, ['Template', 'Amount', 'Status', 'Date'],
    (state.orders ?? []).map(item => [item.invitation_id, money(item.amount), item.status, date(item.created_at)]),
    state.activityUnavailable ? 'Activity temporarily unavailable.' : state.orders === null ? 'Not configured' : 'No orders recorded.');
  }
  if (section === 'downloads') {
    element('h2', 'Template downloads', content);
    table(content, ['Template', 'Downloads'], (state.testCheckout?.downloads ?? []).map(item => [
      templateName(item.template_id), item.downloads,
    ]), state.testCheckout ? 'No template downloads recorded.' : 'Template counts are unavailable.');
    element('h2', 'Legacy download events', content);
    table(content, ['Template', 'Event', 'Status', 'Date'],
    (state.downloads ?? []).map(item => [item.invitation_name, item.event_type, item.status, date(item.created_at)]),
    state.activityUnavailable ? 'Activity temporarily unavailable.' : state.downloads === null ? 'Not configured' : 'No download events recorded.');
  }
  if (section === 'audit') table(content, ['Actor', 'Action', 'Target', 'Date'],
    state.audit.map(item => [item.actor, item.action, item.target, date(item.created_at)]));
}

run(async () => {});
