import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createApp} from './app.js';
import {parseModelJson} from './ai/model-json.js';
import {hasInvalidText,utf16Prefix} from './text-boundary.js';
import {makePassword,verifyPassword} from './session-auth.js';

test('HTTP and model JSON reject text PostgreSQL cannot preserve, without rewriting valid pairs',async t=>{
  const app=await createApp({corsOrigin:'http://localhost'});
  t.after(()=>app.close());
  app.post('/boundary',async()=>({accepted:true}));
  for(const text of ['a\0b','\ud800','\udc00']){
    const response=await app.inject({method:'POST',url:'/boundary',payload:{deep:[{text}]}});
    assert.equal(response.statusCode,400);
    assert.deepEqual(response.json(),{error:'invalid_input'});
    assert.throws(()=>parseModelJson(JSON.stringify({[text]:'x'})),SyntaxError);
    assert.throws(()=>parseModelJson(JSON.stringify({nested:[text]})),SyntaxError);
  }
  assert.equal((await app.inject('/health?term=%00')).statusCode,400);
  const input='段'.repeat(499)+'🙂后续';
  assert.equal(utf16Prefix(input,500),'段'.repeat(499));
  assert.equal(utf16Prefix(input,501),'段'.repeat(499)+'🙂');
  assert.equal(hasInvalidText(JSON.parse('['.repeat(12000)+'0'+']'.repeat(12000))),false);
  assert.deepEqual(parseModelJson(JSON.stringify({input})),{input});
});

test('unexpected errors, path and query details are absent from public error responses',async t=>{
  const app=await createApp({corsOrigin:'http://localhost'});
  t.after(()=>app.close());
  app.get('/test-failure',async()=>{throw Object.assign(new Error('private detail'),{statusCode:401.9});});
  const fail=await app.inject('/test-failure');
  assert.equal(fail.statusCode,500);
  assert.deepEqual(fail.json(),{error:'internal_error'});
  const missing=await app.inject('/private-path?term=private-query');
  assert.equal(missing.statusCode,404);
  assert.deepEqual(missing.json(),{error:'not_found'});
});

test('session verification rejects truncated, malformed and extended hash records',async()=>{
  const input=randomBytes(19).toString('hex'),stored=await makePassword(input);
  assert.equal(await verifyPassword(input,stored),true);
  for(const invalid of [stored+':extra',stored.slice(1),stored.slice(0,-1)]){
    assert.equal(await verifyPassword(input,invalid),false);
  }
});
