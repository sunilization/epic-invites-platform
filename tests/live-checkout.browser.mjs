import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { onRequestGet as adminPage } from '../functions/admin/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.EPIC_PLAYWRIGHT || 'playwright');
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const shop = await read('index.html');
const dashboard = await adminPage().text();
const adminScript = await read('admin-assets/admin.js');
const adminCss = await read('admin-assets/admin.css');
const policyCss = await read('policies/policy.css');
const { policyPages } = await import('../functions/lib/policy-pages.js');
const policies = new Map(Object.entries(policyPages).map(([route, html]) =>
  ['/policies/' + route + '.html', html.replace(/{{[a-zA-Z]+}}/g,'')]));
const item = {
  id: 'wedding-1',
  published: { name: 'Fixture wedding', category: 'wedding', kind: 'classic', theme: 'green',
    price: 19900, discount: null, free: false, position: 0, featured: false },
};
const catalog = { categories: [{ id: 'wedding', name: 'Wedding', symbol: 'W' }], templates: [item], settings: {} };
const revenue = ['Today', 'This week', 'This month'].map(label => ({
  label, orders: 1, gross: 19900, refunded: 5000, net: 14900, fee: 500, tax: 76, missing_fee: 0, missing_tax: 0,
}));
const admin = {
  ...catalog, templates: [{ ...item, draft: item.published }], admin: 'fixture', audit: [],
  liveCheckoutRevenue: revenue, testCheckout: { orders: [], reports: [], downloads: [] },
};
const fakeCheckout = `
  window.Razorpay = class {
    constructor(options) { this.options = options; }
    on(event, callback) { if (event === 'payment.failed') this.fail = callback; }
    open() {
      if (this.options.key !== 'rzp_live_fixture') throw new Error('Unexpected checkout mode');
      const modal = document.createElement('dialog');
      for (const [label, action] of [
        ['Mock Cancel', () => this.options.modal.ondismiss()],
        ['Mock Fail', () => this.fail()],
        ['Mock Pay', () => this.options.handler({
          razorpay_payment_id:'pay_fixture',razorpay_order_id:'order_fixture',razorpay_signature:'fixture',
        })],
      ]) {
        const button = document.createElement('button');
        button.textContent = label;
        button.onclick = () => { modal.close(); modal.remove(); action(); };
        modal.append(button);
      }
      document.body.append(modal);
      modal.showModal();
    }
  };
`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.EPIC_CHROME });
try {
  for (const width of [390, 768, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390, acceptDownloads: true,
    });
    const endpoints = [];
    const attempts = new Set();
    let captured = false;
    let paused = false;
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const json = data => route.fulfill({ json: data });
      const html = body => route.fulfill({ body, contentType: 'text/html' });
      if (url.hostname === 'checkout.razorpay.com' && path === '/v1/checkout.js') {
        return route.fulfill({ body: fakeCheckout, contentType: 'application/javascript' });
      }
      if (!['shop.example.test', 'admin.example.test'].includes(url.hostname)) return route.abort();
      if (path === '/') return html(shop);
      if (path === '/policies/policy.css') return route.fulfill({ body:policyCss,contentType:'text/css' });
      if (policies.has(path)) return html(policies.get(path));
      if (path === '/admin/') return html(dashboard);
      if (path === '/admin/assets/admin.css') return route.fulfill({ body: adminCss, contentType: 'text/css' });
      if (path.startsWith('/admin/assets/admin.')) {
        return route.fulfill({ body: adminScript, contentType: 'application/javascript' });
      }
      if (path === '/api/catalog') return json({ ...catalog, businessPolicy: {version:"business-policy-2"}, liveCheckout: !paused, liveCheckoutRecovery: paused });
      if (path === '/api/admin') return json(admin);
      if (path === '/api/invitation-link') {
        assert.equal(captured, true);
        if (route.request().method() === 'GET') return html('<h1>Fixture invitation</h1>');
        endpoints.push(path);
        return json({ url: 'https://shop.example.test/api/invitation-link?access=fixture',
          receipt:{paymentId:'pay_fixture',orderId:'order_fixture',amount:19900,currency:'INR',capturedAt:1797062400,test:false} });
      }
      if (path === '/api/admin/payment-orders') return json({next:null,rows:url.searchParams.has('payment') ?
        [{id:'rfnd_fixture',status:'failed',amount:5000,created_at:1797062400}] :
        [{template_id:item.id,provider_order_id:'order_fixture',provider_payment_id:'pay_fixture',state:'captured',amount:19900,refunded:0,created_at:1797062400}]});
      if (path === '/api/admin/settlements') return json({ next: null, rows: [
        { templateId: item.id, type: 'refund', paymentId: 'pay_fixture', settlementId: 'setl_fixture',
          status: 'Settled', credit: 0, debit: 5000, fee: 0, tax: 0, match: true },
      ] });
      if (['/api/create-order','/api/checkout-status','/api/verify-payment'].includes(path)) {
        endpoints.push(path);
        attempts.add(route.request().postDataJSON().attemptToken);
        if (path === '/api/create-order') {
          assert.equal(paused, false);
          return json({ state: 'pending', key_id: 'rzp_live_fixture', order_id: 'order_fixture', amount: 19900, currency: 'INR' });
        }
        if (path === '/api/checkout-status') return json({ state: captured ? 'captured' : 'pending' });
        if (path === '/api/verify-payment') {
          captured = true;
          return json({ state: 'captured', verified: true });
        }
        assert.equal(captured, true);
        return route.fulfill({ body: '<html>Fixture invitation</html>', contentType: 'text/html' });
      }
      return route.fulfill({ status: 404 });
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText(value) { window.copiedInvitation = value; return Promise.resolve(); },
      } });
    });
    const page = await context.newPage();
    page.on('dialog', dialog => dialog.accept());
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const openTemplate = async () => {
      await page.getByRole('link', { name: /Explore collection/ }).click();
      await page.getByRole('button', { name: /View live demo/ }).click();
    };
    await page.goto('https://shop.example.test/');
    const policyNav = page.getByRole('navigation',{name:'Customer policies'});
    assert.equal(await policyNav.getByRole('link').count(),5);
    await policyNav.getByRole('link',{name:'Refund & Cancellation'}).click();
    await page.getByRole('heading',{name:'Refund & Cancellation Policy'}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth),true);
    await page.getByRole('link',{name:'EPIC INVITES'}).click();
    await openTemplate();
    await page.locator('#name1').fill('Customer draft fixture');
    assert.equal(await page.getByRole('button',{name:'Copy Invitation Link'}).count(),0);
    const pay = page.getByRole('button', { name: 'Pay & Unlock Invitation', exact: true });
    const consent = page.getByRole('checkbox', { name: /I agree to the Terms/ });
    assert.equal(await consent.isChecked(), false);
    assert.equal(await pay.isDisabled(), true);
    await consent.check();
    for (const [action, result] of [['Mock Cancel', 'Checkout closed'], ['Mock Fail', 'Payment failed']]) {
      await pay.click();
      await page.getByRole('button', { name: action }).click();
      await page.getByText(result, { exact: false }).waitFor();
      assert.equal(endpoints.includes('/api/invitation-link'), false);
    }
    await pay.click();
    await page.getByRole('button', { name: 'Mock Pay' }).click();
    await page.getByRole('button',{name:'Open Invitation',exact:true}).waitFor();
    const download = page.waitForEvent('download');
    await page.getByRole('button',{name:'Save payment receipt'}).click();
    assert.match(await readFile(await (await download).path(), 'utf8'), /Payment reference: pay_fixture/);
    assert.ok(endpoints.indexOf('/api/verify-payment') < endpoints.indexOf('/api/invitation-link'));
    assert.equal(attempts.size, 1);
    await page.getByRole('button',{name:'Copy Invitation Link'}).click();
    await page.waitForFunction(() => window.copiedInvitation?.endsWith('access=fixture'));
    assert.equal(await page.getByRole('button',{name:'Share on WhatsApp'}).isVisible(),true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
    paused = true;
    await page.reload();
    assert.equal(await page.locator('#name1').inputValue(),'Customer draft fixture');
    const recovery = page.getByRole('button', { name: 'Check payment & view invitation' });
    const createCalls = endpoints.filter(path => path === '/api/create-order').length;
    await recovery.click();
    await page.getByRole('button',{name:'Open Invitation',exact:true}).click();
    await page.getByRole('heading',{name:'Fixture invitation'}).waitFor();
    assert.equal(endpoints.filter(path => path === '/api/create-order').length, createCalls);

    await page.goto('https://admin.example.test/admin/');
    await page.getByRole('button', { name: 'Customer orders' }).click();
    await page.getByRole('heading', { name: 'Razorpay Live revenue' }).waitFor();
    assert.match(await page.getByRole('row', { name: /^Today 1/ }).innerText(), /149\.00/);
    await page.getByRole('button',{name:'Refund status for pay_fixture',exact:true}).click();
    await page.getByRole('cell',{name:'failed',exact:true}).waitFor();
    await page.getByLabel('Settlement date').fill('2026-12-12');
    await page.getByRole('button', { name: 'Check settlements' }).click();
    await page.getByRole('cell', { name: 'Matched', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
    assert.deepEqual(errors, []);
    console.log(width + 'px: cancel, failure, retry, hosted invite, receipt, refund status, paused recovery, revenue and settlement passed');
    await context.close();
  }
} finally {
  await browser.close();
}
