import { onRequestGet as ownerPage, onRequestPost as manageOwner } from '../functions/api/invitation-owner.js';
import { onRequestGet as viewFreeGuest, onRequestPost as publishFreeGuest } from '../functions/api/free-invitation.js';
import qrCode from '../functions/vendor/qrcode.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const migration = readFileSync(new URL('../migrations/0003_admin_catalog.sql', import.meta.url), 'utf8');

function localDatabase() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration);
  sql.exec(readFileSync(new URL('../migrations/0016_guest_invitation_ownership.sql', import.meta.url), 'utf8'));
  return {
    prepare(query) {
      const statement = sql.prepare(query);
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        all() { return { results: statement.all(...params) }; },
        first() { return statement.get(...params); },
        run() { return { meta: { changes: statement.run(...params).changes } }; },
        execute() { return /^(SELECT)|\bRETURNING\b/i.test(query) ? this.all() : this.run(); },
      };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
const sampleDraft = { name1: 'కృష్ణ', name2: 'లీల', date: '2027-02-16', venue: 'హైదరాబాద్' };

const previewOrigin = 'https://admin-management.epic-invites-platform.pages.dev';

function shopPost(path, body, origin, host = 'https://shop.example.test') {
  return new Request(host + '/api/' + path, {
    method: 'POST', headers: { Origin: origin ?? host, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

test('Production publishes isolated free guest links with exact QR, unique PNG cards and expiry', async () => {
  const objects = new Map();
  const db = localDatabase();
  const env = { CATALOG_DB:db,CATALOG_MEDIA:{
    put:async (key,source,metadata)=>objects.set(key,{text:async()=>source,...metadata}),
    get:async key=>objects.get(key),
    delete:async key=>objects.delete(key),
  } };
  const publish = (origin = 'https://epicinvites.co.in') => publishFreeGuest({env,request:shopPost('free-invitation',{
    ...sampleDraft,catalogTemplateId:'wedding-1',
  },origin,origin)});
  assert.equal((await publish('https://outside.test')).status,404);
  assert.equal((await publish()).status,403);
  db.prepare("UPDATE epic_templates SET published=json_set(published, '$.free', json('true')) WHERE id='wedding-1'").run();
  const result = await publish();
  assert.equal(result.status,201);
  const { url, ownerCode } = await result.json();
  const { url:other } = await (await publish()).json();
  assert.notEqual(url,other);
  const guest = link => viewFreeGuest({env,request:new Request(link)});
  const page = await guest(url + '&extra=ignored');
  assert.equal(page.headers.get('Cache-Control'),'private, no-store');
  assert.equal(page.headers.get('Content-Disposition'),null);
  const html = await page.text();
  assert.match(html,/కృష్ణ/);
  assert.match(html,/sandbox=""/);
  assert.match(html,/EPIC INVITES<\/footer>/);
  assert.ok(!html.includes('extra=ignored'));
  const qr = qrCode(0,'M');
  qr.addData(url); qr.make();
  assert.ok(html.includes(qr.createDataURL(3,12)));
  const image = await guest(url+'&image=1');
  assert.equal(image.headers.get('Content-Type'),'image/png');
  const png=Buffer.from(await image.arrayBuffer());
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1200,630]);
  assert.notDeepEqual(png,Buffer.from(await (await guest(other+'&image=1')).arrayBuffer()));
  const access = new URL(url).searchParams.get('access');
  const manage = (payload, host = 'https://epicinvites.co.in', from = host) =>
    manageOwner({env,request:shopPost('invitation-owner',payload,from,host)});
  assert.equal((await manage({action:'recover',code:access})).status,404);
  assert.equal((await manage({action:'recover',code:ownerCode},'https://outside.test')).status,404);
  assert.equal((await manage({action:'recover',code:ownerCode},'https://epicinvites.co.in','https://outside.test')).status,403);
  assert.equal(ownerPage({request:new Request(previewOrigin+'/api/invitation-owner')}).headers.get('Cache-Control'),'private, no-store');
  assert.ok(!html.includes(ownerCode));
  const recovery = await (await manage({action:'recover',code:ownerCode})).json();
  assert.equal(recovery.url,url);
  assert.equal(recovery.revision,1);
  assert.ok(!('ownerCode' in recovery) && !('photoData' in recovery.draft));
  const update = { action:'update', code:ownerCode, revision:1,draft:{...recovery.draft,venue:'Updated Hall'} };
  const outcomes = await Promise.all([manage(update),manage(update)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  assert.equal((await outcomes.find(r=>r.ok).json()).url,url);
  const updated = await (await guest(url)).text();
  assert.match(updated,/Updated Hall/);
  assert.ok(updated.includes(qr.createDataURL(3,12)));
  assert.ok(!updated.includes(ownerCode));
  assert.match(await (await guest(other)).text(),/హైదరాబాద్/);
  assert.equal((await manage(update)).status,409);
  const legacy = 'f'.repeat(64);
  objects.set('free-guests/'+legacy+'.html',{text:async()=>'<p>Legacy invitation</p>',customMetadata:{expires:String(Math.floor(Date.now()/1000)+60)}});
  assert.match(await (await guest(previewOrigin+'/api/free-invitation?access='+legacy)).text(),/Legacy invitation/);
  assert.equal((await manage({action:'recover',code:legacy},previewOrigin)).status,404);
  db.prepare('UPDATE epic_guest_invitation_owners SET expires_at=1 WHERE access=?').bind(access).run();
  assert.equal((await manage({action:'recover',code:ownerCode})).status,404);
  assert.equal((await guest(url)).status,404);
  assert.equal((await guest(url+'&image=1')).status,404);
  for(let i=0;i<5;i++) assert.equal((await publish()).status,201);
  assert.equal((await publish()).status,429);
});
