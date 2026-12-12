import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve, extname, dirname} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {Miniflare, convertV4MiniflareOptions, Response: MFResponse} = require(process.env.EPIC_MINIFLARE || 'miniflare');
const {chromium} = require(process.env.EPIC_PLAYWRIGHT || 'playwright');
const origin = 'http://127.0.0.1:8792';
const issuer = 'https://local-epic.cloudflareaccess.com';
const keys = await crypto.subtle.generateKey(
  {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
  true,['sign','verify']
);
const jwk = await crypto.subtle.exportKey('jwk',keys.publicKey);
const encode = input => Buffer.from(JSON.stringify(input)).toString('base64url');
const now = Math.floor(Date.now()/1000);
const unsigned = encode({alg:'RS256',kid:'browser-test'}) + '.' + encode({
  iss:issuer,aud:['test-app'],iat:now,exp:now+1200,email:'epicinvites.in@gmail.com'
});
const jwt = unsigned+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(unsigned))).toString('base64url');
const assets = fileURLToPath(new URL('../dist/', import.meta.url));
if (!process.env.EPIC_PAGES_BUNDLE) throw new Error('Set EPIC_PAGES_BUNDLE to the compiled Pages Functions entry point.');
const bundle = resolve(process.env.EPIC_PAGES_BUNDLE);
const mimes = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg'};
const emulator = new Miniflare(convertV4MiniflareOptions({
  modules:true, rootPath:dirname(bundle), scriptPath:bundle, compatibilityDate:'2026-12-10', host:'127.0.0.1',port:8792,
  bindings:{ACCESS_TEAM_DOMAIN:'local-epic.cloudflareaccess.com',ACCESS_AUD:'test-app',ADMIN_ORIGIN:origin},
  d1Databases:{CATALOG_DB:'browser-db'},r2Buckets:{CATALOG_MEDIA:'browser-media'},
  outboundService:async request => {
    if (request.url === issuer+'/cdn-cgi/access/certs') return MFResponse.json({keys:[{...jwk,kid:'browser-test'}]});
    return new MFResponse(null,{status:503});
  },
  serviceBindings:{ASSETS:async request => {
    let pathname = new URL(request.url).pathname;
    if (pathname === '/') pathname = '/index.html';
    const path = resolve(assets,'.'+pathname);
    if (!path.startsWith(assets)) return new MFResponse(null,{status:404});
    try { return new MFResponse(await readFile(path),{headers:{'Content-Type':mimes[extname(path)] || 'application/octet-stream'}}); }
    catch { return new MFResponse(null,{status:404}); }
  }},
}));
let browser;
try {
  await emulator.ready;
  const db = await emulator.getD1Database('CATALOG_DB');
  const sql = await readFile(new URL('../migrations/0003_admin_catalog.sql', import.meta.url),'utf8');
  await db.batch(sql.split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  const history = await readFile(new URL('../migrations/0008_template_versions.sql', import.meta.url),'utf8');
  const triggers = /CREATE TRIGGER[\s\S]*?END;/g;
  const historyStatements = history.replace(triggers, '').split(';').map(s=>s.trim()).filter(Boolean);
  await db.batch([...historyStatements, ...history.match(triggers)].map(s=>db.prepare(s)));
  for (const path of ['/admin','/admin/','/admin/index.html','/api/admin','/api/admin/media/wedding-1/html']) {
    const response = await fetch(origin+path);
    assert.equal(response.status,401,path);
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.EPIC_CHROME});
  const context = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/api/admin')) {
      return route.continue({headers:{...route.request().headers(),'Cf-Access-Jwt-Assertion':jwt}});
    }
    return route.continue();
  });
  const admin = await context.newPage();
  const errors = [];
  admin.on('pageerror',error=>errors.push(error.message));
  admin.on('console',message=>{if(message.type()==='error') console.log('admin console:',message.text());});
  await admin.goto(origin+'/admin');
  await admin.getByText('Signed in as epicinvites.in@gmail.com').waitFor();
  assert.equal(await admin.locator('#logout').getAttribute('href'),'/cdn-cgi/access/logout');
  await admin.getByRole('button',{name:'Templates',exact:true}).click();
  await admin.getByRole('button',{name:'Add template'}).click();
  await admin.getByRole('button',{name:'Save draft'}).click();
  await admin.getByRole('status').getByText(/Draft could not be saved/).waitFor();
  await admin.getByLabel('Template name').fill('Browser Garden');
  await admin.getByLabel('Description').fill('A local test invitation');
  await admin.getByLabel('Featured on homepage').check();
  await admin.getByRole('button',{name:'Save draft'}).click();
  await admin.getByText('Draft saved. The storefront is unchanged until you publish.',{exact:true}).waitFor();
  await admin.getByLabel('Free template').uncheck();
  await admin.getByLabel('Regular price').fill('299');
  await admin.getByLabel('Discounted price').fill('199');
  assert.equal(await admin.getByRole('button',{name:'Publish saved draft'}).isDisabled(), true);
  await admin.getByText('You have unsaved changes. Save the draft before publishing.').waitFor();
  await admin.getByRole('button',{name:'Save draft'}).click();
  await admin.getByText('Draft saved. The storefront is unchanged until you publish.',{exact:true}).waitFor();
  assert.equal(await admin.getByLabel('Regular price').inputValue(),'299');
  await admin.getByLabel('Free template').check();
  await admin.getByRole('button',{name:'Save draft'}).click();
  await admin.getByText('Draft saved. The storefront is unchanged until you publish.',{exact:true}).waitFor();
  const before = await (await fetch(origin+'/api/catalog')).json();
  assert.equal(before.templates.some(row=>row.published.name==='Browser Garden'),false);
  await admin.getByLabel('Cover thumbnail',{exact:true}).setInputFiles({
    name:'tiny.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2JkAAAAASUVORK5CYII=','base64'),
  });
  await admin.getByRole('button',{name:'Upload cover thumbnail'}).click();
  await admin.locator('.thumb').waitFor();
  await admin.getByLabel('Invitation HTML',{exact:true}).setInputFiles({
    name:'invite.html',mimeType:'text/html',
    buffer:Buffer.from('<!doctype html><html lang="en"><h1>Browser garden invitation</h1></html>'),
  });
  await admin.getByRole('button',{name:'Upload invitation html'}).click();
  await admin.locator('iframe[title="Draft invitation preview"]').waitFor();
  await admin.frameLocator('iframe[title="Draft invitation preview"]').frameLocator('iframe[title="Invitation"]').getByRole('heading',{name:'Browser garden invitation'}).waitFor();
  await admin.getByRole('button',{name:'Publish saved draft'}).click();
  await admin.getByText('Published to the homepage and its collection.',{exact:true}).waitFor();
  const shopper=await context.newPage();
  shopper.on('pageerror',error=>errors.push(error.message));
  await shopper.goto(origin+'/');
  await shopper.getByRole('heading',{name:'Featured invitations'}).waitFor();
  await shopper.getByRole('heading',{name:'Browser Garden',exact:true}).waitFor();
  const downloadWait=shopper.waitForEvent('download');
  await shopper.getByRole('link',{name:'Download HTML'}).click();
  assert.equal((await downloadWait).suggestedFilename(),'invitation.html');
  const catalogRequest = () => fetch(origin+'/api/catalog').then(response => response.json());
  const original = (await catalogRequest()).templates.find(row => row.published.name === 'Browser Garden');
  assert.equal(original.published.featured, true);
  const mutationResponse = action => admin.waitForResponse(response =>
    response.url() === origin+'/api/admin' && response.request().method() === 'POST' &&
    response.request().postDataJSON().action === action);
  await admin.getByLabel('Template name').fill('Browser Garden Updated');
  await admin.getByLabel('Free template').uncheck();
  await admin.getByLabel('Regular price').fill('305');
  assert.equal(await admin.getByRole('button',{name:'Publish saved draft'}).isDisabled(),true);
  const saved = mutationResponse('save');
  await admin.getByRole('button',{name:'Save draft'}).click();
  const saveResponse = await saved;
  assert.equal(saveResponse.status(),200);
  const saveResult = await saveResponse.json();
  assert.equal(saveResult.id,original.id);
  assert.deepEqual((await catalogRequest()).templates.find(row => row.id === original.id),original);
  await admin.getByText('Draft saved. The storefront is unchanged until you publish.',{exact:true}).waitFor();
  const published = mutationResponse('publish');
  await admin.getByRole('button',{name:'Publish saved draft'}).click();
  const publishResponse = await published;
  assert.equal(publishResponse.status(),200);
  assert.deepEqual(await publishResponse.json(),{
    id:original.id,revision:saveResult.revision+1,publicationStatus:'published'
  });
  const updated = (await catalogRequest()).templates.find(row => row.id === original.id);
  assert.equal(updated.published.price,30500);
  assert.equal(updated.published.featured,true);
  await shopper.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await shopper.getByRole('heading',{name:'Browser Garden Updated',exact:true}).waitFor();
  await shopper.locator('#featuredTemplates').getByText(/₹305/).waitFor();
  assert.equal(await shopper.locator('#featuredTemplates .template-art').evaluate(node => node.clientHeight),220);
  assert.equal(await shopper.getByRole('heading',{name:'Browser Garden',exact:true}).count(),0);
  const categories = ['Wedding', 'Birthdays', 'Saree Ceremony', 'Engagement', 'Naming Ceremony', 'Housewarming'];
  for (const width of [1440, 390]) {
    await shopper.setViewportSize({ width, height: 900 });
    const cards = shopper.locator('#categoryGrid .category-card');
    assert.equal(await cards.count(), categories.length);
    assert.equal(await shopper.locator('.hero-art').evaluate(node=>getComputedStyle(node).perspective),'1100px');
    assert.equal(await shopper.locator('.invite-card.front').evaluate(node=>getComputedStyle(node).animationName),'floatR');
    for (const [index, name] of categories.entries()) {
      const card = cards.nth(index);
      const link = card.getByRole('link', { name: 'Explore collection →' });
      assert.equal(await card.locator('h3').textContent(), name);
      assert.deepEqual(await link.evaluate(node => {
        const style = getComputedStyle(node);
        return [node.tagName, style.backgroundColor, style.borderTopWidth, style.fontSize];
      }), ['SPAN', 'rgba(0, 0, 0, 0)', '0px', '12px']);
      if (width === 1440) {
        await link.hover();
        assert.equal(await card.evaluate(node => node.matches(':hover')), true);
      }
      await link.click();
      await shopper.getByRole('heading', { name: name + ' collection' }).waitFor();
      await shopper.getByRole('button', { name: 'HOME', exact: true }).first().click();
    }
    assert.equal(await shopper.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await shopper.setViewportSize({ width:1440, height:900 });
  await shopper.locator('#categoryGrid').getByRole('link', { name: 'Explore collection →' }).first().press('Enter');
  await shopper.getByRole('heading',{name:'Wedding collection'}).waitFor();
  await shopper.getByRole('button',{name:'View live demo'}).first().click();
  await shopper.getByRole('heading',{name:'Create your invitation'}).waitFor();
  assert.equal(await shopper.getByRole('button',{name:'Checkout unavailable'}).isDisabled(),true);
  assert.equal(await shopper.locator('#template').isDisabled(),true);
  await shopper.locator('#name1').fill('Aanya');
  await shopper.locator('#pName1').getByText('Aanya').count().catch(()=>0);
  assert.equal(await shopper.locator('#pName1').innerText(),'Aanya');
  await shopper.goto(origin+'/preview.html');
  await shopper.getByRole('link',{name:'Customize This Invitation'}).click();
  await shopper.frameLocator('#frame').locator('#cover').waitFor({state:'attached'});
  await shopper.setViewportSize({width:390,height:844});
  assert.ok(await shopper.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await shopper.locator('#groom').fill('కృష్ణ');
  await shopper.locator('#bride').fill('లీల');
  const frame = shopper.frameLocator('#frame');
  await frame.locator('#gn').getByText('కృష్ణ',{exact:true}).waitFor({state:'attached'});
  await shopper.locator('[data-photo="0"]').setInputFiles({
    name:'photo.png', mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2JkAAAAASUVORK5CYII=','base64'),
  });
  await shopper.locator('[data-slide-card="0"] img').waitFor();
  await shopper.locator('[data-zoom="0"]').fill('2');
  await shopper.locator('[data-x="0"]').fill('80');
  await shopper.locator('[data-down="0"]').click();
  await shopper.getByText('Save the Date',{exact:true}).first().waitFor();
  await shopper.locator('[data-toggle="0"]').click();
  await shopper.locator('[data-del="2"]').click();
  await shopper.getByRole('button',{name:'+ Add New Slide'}).click();
  assert.equal(await shopper.locator('[data-slide-card]').count(),5);
  await shopper.locator('[data-slide-up="4"]').click();
  await shopper.locator('[data-slide-delete="4"]').click();
  assert.equal(await shopper.locator('[data-slide-card]').count(),4);
  await shopper.getByRole('button',{name:'Undo Delete'}).click();
  await shopper.locator('#song').setInputFiles({
    name:'sample.wav', mimeType:'audio/wav',
    buffer:Buffer.from('UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==','base64'),
  });
  await frame.locator('#epicCustomSong').waitFor({state:'attached'});
  const heritageExport = shopper.waitForEvent('download');
  await shopper.getByRole('button',{name:'Export / Publish HTML'}).click();
  const exported = await heritageExport;
  assert.equal(exported.suggestedFilename(),'epic-invites-custom-invitation.html');
  const exportedHtml = await readFile(await exported.path(),'utf8');
  assert.match(exportedHtml, /<html lang="te">/);
  assert.match(exportedHtml, /కృష్ణ.*లీల/);
  assert.match(exportedHtml, /#std\{display:none!important\}/);
  assert.match(exportedHtml, /#fest\{display:none!important\}/);
  assert.match(exportedHtml, /#std\{order:0\}#hero\{order:1\}/);
  assert.match(exportedHtml, /scale\(2\);object-position:80%/);
  assert.match(exportedHtml, /<audio id="epicCustomSong" src="data:audio\/wav;base64,/);

  await admin.getByRole('button',{name:'Unpublish'}).click();
  await admin.getByText('Unpublish action completed.',{exact:true}).waitFor();
  const after = await (await fetch(origin+'/api/catalog')).json();
  assert.equal(after.templates.some(row=>row.id===original.id),false);
  await admin.reload();
  await admin.getByText('Signed in as epicinvites.in@gmail.com').waitFor();
  await admin.setViewportSize({width:390,height:844});
  await admin.getByRole('button',{name:'Templates',exact:true}).click();
  await admin.getByLabel('Search templates').fill('Browser Garden Updated');
  await admin.getByRole('button',{name:'Manage',exact:true}).click();
  assert.equal(await admin.getByLabel('Template name').inputValue(),'Browser Garden Updated');
  assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  if (process.env.EPIC_GRUHAPRAVESHAM_HTML) {
    await admin.getByRole('button',{name:'Add template'}).click();
    await admin.getByLabel('Template name').fill('Shubha Dwaram');
    await admin.locator('select[name=category]').selectOption('housewarming');
    await admin.getByRole('button',{name:'Save draft'}).click();
    await admin.getByRole('heading',{name:'Upload invitation files'}).waitFor();
    assert.equal(await admin.getByRole('button',{name:'Publish saved draft'}).isDisabled(),true);
    const input = admin.getByLabel('Invitation HTML',{exact:true});
    await input.setInputFiles(process.env.EPIC_GRUHAPRAVESHAM_HTML);
    await admin.getByRole('button',{name:'Upload invitation html'}).click();
    await admin.getByText('A built-in invitation editor was detected.',{exact:false}).waitFor({timeout:30000});
    const invitation = admin.frameLocator('iframe[title="Draft invitation preview"]').frameLocator('iframe[title="Invitation"]');
    const assets = await invitation.locator('html').evaluate(html => ({
      script: !!html.querySelector('#editor-code'),
      audio: html.outerHTML.includes('data:audio/'),
      images: html.outerHTML.includes('data:image/'),
      opaqueParent: (()=>{ try { return !html.ownerDocument.defaultView.parent.document; } catch { return true; } })(),
    }));
    assert.deepEqual(assets,{script:true,audio:true,images:true,opaqueParent:true});
    await invitation.locator('#edit-invitation').click();
    await invitation.locator('#invite-editor[open]').waitFor();
    await invitation.locator('#close-invitation-editor').click();
    await input.setInputFiles({
      name:'replacement.html',mimeType:'text/html',
      buffer:Buffer.from('<!doctype html><html><h1>Replacement</h1></html>'),
    });
    const replaceResponse = admin.waitForResponse(response=>response.request().method()==='PUT' && response.url().includes('type=html'));
    await admin.getByRole('button',{name:'Replace invitation html'}).click();
    assert.equal((await replaceResponse).status(),200);
    await admin.getByText('Standalone HTML.',{exact:false}).waitFor();
    await admin.locator('iframe[title="Draft invitation preview"]').scrollIntoViewIfNeeded();
    await invitation.getByRole('heading',{name:'Replacement'}).waitFor({state:'attached',timeout:8000});
    const historyResponse = admin.waitForResponse(response => response.url().includes('/api/admin?history='),{timeout:7000});
    await admin.getByRole('button',{name:'View version history'}).evaluate(button=>button.click());
    const historyResult = await historyResponse.catch(async error=>{
      error.message += '\nHistory content: '+await admin.getByRole('heading',{name:'Template version history'}).locator('..').innerText();
      throw error;
    });
    assert.equal(historyResult.ok(),true,await historyResult.text());
    const versions = (await historyResult.json()).versions;
    assert.deepEqual(versions.map(item=>item.revision),[3,2,1]);
    await admin.getByRole('button',{name:'Restore version 2 as draft'}).click({timeout:5000});
    await admin.getByText('A built-in invitation editor was detected.',{exact:false}).waitFor({timeout:30000});
    await admin.getByRole('button',{name:'Publish saved draft'}).click();
    await admin.getByText('Published to its collection.',{exact:true}).waitFor();
    await admin.getByRole('button',{name:'Duplicate',exact:true}).click();
    await admin.getByRole('heading',{name:'Shubha Dwaram (copy)',exact:true}).waitFor();
    await admin.getByRole('button',{name:'Delete from storefront'}).click();
    await admin.getByRole('button',{name:'Restore as draft'}).waitFor();
    assert.equal((await catalogRequest()).templates.some(row=>row.published.name==='Shubha Dwaram'),true);
    console.log('Passed: 13 MiB Gruhapravesham upload, embedded media/editor detection, iframe isolation, replacement, rollback, publication and recoverable deletion.');
  }
  assert.deepEqual(errors,[]);
  console.log('Passed: Pages routes, real local D1/R2, signed test JWT, browser draft/preview/publish/download/unpublish, reload, mobile, classic editor and bundled demo.');
} finally {
  await browser?.close();
  await emulator.dispose();
}
