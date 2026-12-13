import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { onRequestPost } from '../functions/api/template-suggestion.js';

import { onRequestGet as reviewList, onRequestPost as reviewChange } from '../functions/api/admin/suggestions.js';

const origin='https://codex-premium-public.epic-invites-platform.pages.dev';
const migration = name => readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8');

test('suggestions store only validated Preview submissions, suppress spam, and limit repeated requests',async()=>{
  const sql=new DatabaseSync(':memory:');
  sql.exec(migration('0003_admin_catalog.sql'));
  sql.exec(migration('0014_public_template_suggestions.sql'));
  sql.exec(migration('0015_suggestion_review.sql'));
  const db={
    prepare(query) {
      const statement=sql.prepare(query);
      let args=[];
      return {
        bind(...input) {args=input;return this;},
        first() {return statement.get(...args);},
        all() {return {results:statement.all(...args)};},
        run() {return /\bRETURNING\b/i.test(query) ? {results:statement.all(...args)} :
          {meta:{changes:statement.run(...args).changes}};},
      };
    },
    batch(statements) {
      sql.exec('BEGIN');
      try {
        const results=statements.map(statement=>statement.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const submit=(body={},host=origin,from=origin)=>onRequestPost({
    env:{CATALOG_DB:db},request:new Request(host+'/api/template-suggestion',{
      method:'POST',headers:{Origin:from,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},
      body:JSON.stringify({templateId:'wedding-1',message:'A bilingual title would be helpful.',...body}),
    }),
  });
  assert.equal((await submit({},'https://epicinvites.co.in')).status,404);
  assert.equal((await submit({},origin,'https://outside.test')).status,403);
  assert.equal((await submit({templateId:'unknown-template'})).status,404);
  assert.equal((await submit({message:'short'})).status,400);
  assert.equal((await submit({contact:'--------'})).status,400);
  assert.equal((await submit({message:'https://a.test https://b.test https://c.test'})).status,400);
  assert.equal((await submit({website:'bot'})).status,202);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM epic_template_suggestions').get().n,0);
  const result=await submit();
  assert.equal(result.status,202);
  assert.deepEqual(await result.json(),{received:true});
  assert.equal((await submit()).status,202);
  const saved=sql.prepare('SELECT * FROM epic_template_suggestions').all();
  assert.equal(saved.length,1);
  assert.equal(saved[0].template_id,'wedding-1');
  assert.equal(saved[0].contact,null);
  assert.equal(saved[0].expires_at-saved[0].created_at,30*86400);
  for(let i=0;i<3;i++) assert.equal((await submit({message:'Another useful suggestion '+i})).status,202);
  assert.equal((await submit({message:'A sixth suggestion has reached the limit'})).status,429);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM epic_template_suggestions').get().n,4);
  const admin = 'https://admin-management.epic-invites-platform.pages.dev';
  const review = (method = 'GET', body, host = admin, actor = 'admin@example.test', search = '') =>
    (method === 'GET' ? reviewList : reviewChange)({
      env:{ CATALOG_DB:db, ADMIN_ORIGIN:host, ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com' },
      data:{ admin:actor },
      request:new Request(host + '/api/admin/suggestions' + search,{
        method,headers:{ Origin:host, 'Content-Type':'application/json' },
        ...(body ? {body:JSON.stringify(body)} : {}),
      }),
    });
  assert.equal((await review('GET',null,admin,null)).status,404);
  assert.equal((await review('GET',null,'https://admin.epicinvites.co.in',null)).status,404);
  assert.equal((await review('GET',null,'https://epicinvites.co.in')).status,404);
  assert.equal((await review('GET',null,'https://admin.epicinvites.co.in')).status,200);
  assert.equal((await review('GET',null,admin,undefined,'?status=invalid')).status,400);
  const pending=(await (await review()).json()).rows;
  assert.equal(pending.length,4);
  assert.ok(pending.every(row => row.status === 'pending' && row.template_name === 'Royal Heritage' && !('fingerprint' in row)));
  const {id,revision}=pending[0];
  const change={id,revision,status:'accepted'};
  assert.equal((await review('POST',change)).status,200);
  assert.equal((await review('POST',{...change,status:'rejected'})).status,409);
  assert.equal((await review('POST',{...change,revision:2})).status,409);
  const {rows}=await (await review('GET',null,admin,undefined,'?status=accepted')).json();
  assert.deepEqual(rows.map(row=>[row.id,row.status,row.revision]),[[id,'accepted',2]]);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM epic_admin_audit WHERE action='suggestion-accepted' AND target=?").get(id).n,1);
  sql.prepare('UPDATE epic_template_suggestions SET expires_at=0 WHERE id=?').run(id);
  assert.equal((await review('POST',{...change,revision:2,status:'completed'})).status,409);
  assert.equal((await (await review('GET',null,admin,undefined,'?status=accepted')).json()).rows.length,0);
  sql.close();
});
