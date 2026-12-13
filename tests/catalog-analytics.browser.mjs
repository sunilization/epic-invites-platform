import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium, webkit, devices } = createRequire(import.meta.url)(process.env.EPIC_PLAYWRIGHT || 'playwright');
const origin = 'https://admin-management.epic-invites-platform.pages.dev';
const shop = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const analytics = await readFile(new URL('../assets/catalog-analytics.js', import.meta.url), 'utf8');
const storefront = await readFile(new URL('../assets/premium-storefront.js', import.meta.url), 'utf8');
const storefrontCss = await readFile(new URL('../assets/premium-storefront.css', import.meta.url), 'utf8');
const item = { name: 'Fixture wedding', category: 'wedding', kind: 'classic', theme: 'green', price: 19900 };
const catalog = {
  categories: [{ id: 'wedding', name: 'Wedding', symbol: 'W' }],
  templates: [{ id: 'wedding-1', published: item }],
  settings: {}, policyPreview: true,
};

for (const [engine, device] of [[chromium, 'Desktop Chrome'], [webkit, 'iPhone 13']]) {
  const browser = await engine.launch(engine === chromium ? { executablePath: process.env.EPIC_CHROME } : {});
  try {
    const context = await browser.newContext(devices[device]);
    let allowedTags = 0;
    let fixture = catalog;
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.href === 'https://www.clarity.ms/tag/zryxes1ieq') {
        allowedTags++;
        return route.fulfill({ contentType:'application/javascript', body:'window.clarityProbe=Array.from(window.clarity.q[0]);' });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/assets/catalog-analytics.js') return route.fulfill({contentType:'application/javascript',body:analytics});
      if (url.pathname === '/assets/premium-storefront.js') return route.fulfill({contentType:'application/javascript',body:storefront});
      if (url.pathname === '/assets/premium-storefront.css') return route.fulfill({contentType:'text/css',body:storefrontCss});
      if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico') return route.abort();
      if (url.pathname === '/api/catalog') return route.fulfill({json:fixture});
      return route.fulfill({contentType:'text/html',body:shop});
    });

    const page = await context.newPage();
    await page.addInitScript(() => {
      if (!localStorage.getItem('weddingStudioProjects')) {
        localStorage.setItem('weddingStudioProjects',JSON.stringify({draft:{name1:'Private fixture',projectLabel:'Secret project'}}));
      }
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    const choices = page.getByRole('button',{name:'Analytics preferences'});
    await choices.waitFor();
    assert.equal(allowedTags,0);
    await choices.click();
    await page.getByRole('button',{name:'Decline analytics'}).click();
    assert.equal(allowedTags,0);
    await choices.click();
    await page.getByRole('button',{name:'Allow analytics'}).click();
    await page.waitForFunction(() => Boolean(window.clarityProbe));
    assert.deepEqual(await page.evaluate(() => window.clarityProbe),['consentv2',{analytics_Storage:'granted',ad_Storage:'denied'}]);
    assert.equal(await page.locator('#editorPage').count(),0);
    assert.equal(await page.locator('body').getAttribute('data-clarity-mask'),'true');
    assert.equal(await page.getByText('Private fixture',{exact:true}).count(),0);

    await page.getByRole('link',{name:/Explore collection/}).click();
    await page.getByRole('button',{name:/View live demo/}).click();
    await page.waitForFunction(() => location.hash === '#editor' && Boolean(document.querySelector('#editorPage.active')));
    assert.equal(await page.evaluate(() => typeof window.clarity),'undefined');
    assert.equal(await page.locator('#projectLabel').inputValue(),'Fixture wedding · New project');
    assert.equal(allowedTags,1);
    await page.goto(origin+'/?draftTheme=plum');
    assert.equal(await page.evaluate(() => typeof window.clarity),'undefined');

    fixture = { ...catalog, liveCheckout:true, templates:[{id:'upload',published:{...item,kind:'uploaded',free:false}}] };
    await page.goto(origin);
    await page.getByRole('link',{name:/Explore collection/}).click();
    await page.locator('#templateGrid').getByText('I agree to the Terms',{exact:false}).waitFor();
    assert.equal(await page.evaluate(() => typeof window.clarity),'undefined');
    fixture = catalog;
    for (const path of ['/admin/', '/login', '/editor.html', '/api/invitation-link', '/checkout']) {
      await page.goto(origin + path);
      await page.waitForLoadState('load');
      assert.equal(await page.evaluate(() => typeof window.clarity),'undefined');
    }

    await page.goto(origin);
    await page.waitForFunction(() => Boolean(window.clarityProbe));
    await choices.click();
    await page.getByRole('button',{name:'Decline analytics'}).click();
    await page.waitForFunction(() => localStorage.getItem('epic-catalog-analytics-v1') === 'deny' && typeof window.clarity === 'undefined');
    await choices.waitFor();
    assert.equal(allowedTags,2);
    assert.deepEqual(errors,[]);
    console.log(device + ': consent, masking, document separation, draft URL, inline checkout, withdrawal PASS');
  } finally {
    await browser.close();
  }
}
