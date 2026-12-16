import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from './app.js';
import {loadConfig,parseTrustedProxies} from './config.js';
import {authorizeRequest,tokenHash} from './session-auth.js';
import type {ProjectStore} from './project-store.js';
import {progressCsv,submissionQuery} from './teaching/reporting.js';

test('one session lookup per request, including invalid sessions and concurrent callers',async t=>{
  const user={id:'7d427760-f20f-42bf-a420-0df3ce72346f',name:'测试学生',email:'one@example.invalid'};
  const valid='a'.repeat(64),unknown='b'.repeat(64);
  let calls=0;
  const store={userBySession:async(hash:string)=>{
    calls++; return hash===tokenHash(valid)?{...user,sessionEpoch:7,passwordHash:'private'}:null;
  }} as ProjectStore;
  const app=await createApp({corsOrigin:'http://localhost',projectStore:store});
  t.after(()=>app.close());
  app.get('/lookup-test',async(req)=>({results:await Promise.all([authorizeRequest(req,store),authorizeRequest(req,store)]),epoch:req.sessionEpoch}));
  const get=(url:string,token:string)=>app.inject({url,headers:{authorization:'Bearer '+token}});
  const requests=await Promise.all([get('/auth/me',valid),get('/auth/me',unknown),get('/lookup-test',valid)]);
  assert.deepEqual(requests.map(r=>r.statusCode),[200,401,200]);
  assert.deepEqual(requests[0].json(),{user});assert.deepEqual(requests[2].json(),{results:[user,user],epoch:7});
  assert.equal(calls,3);
  assert.equal((await get('/auth/me','invalid')).statusCode,401);assert.equal(calls,3);
  assert.equal(requests[0].headers['cache-control'],'no-store');
});

test('proxy trust is off by default and accepts only configured peers or explicit networks',()=>{
  assert.equal(loadConfig({}).TRUST_PROXY,false);assert.equal(loadConfig({}).SESSION_CLEANUP_MINUTES,15);
  assert.deepEqual(parseTrustedProxies('loopback,10.1.2.3/32,::1'),['loopback','10.1.2.3/32','::1']);
  for(const setting of ['true','*','0.0.0.0/0','::/0','1','localhost','10.2.3.4/33','10.2.3.4,'])
    assert.throws(()=>parseTrustedProxies(setting));
  assert.throws(()=>loadConfig({SESSION_CLEANUP_MINUTES:'0'}));
});

test('security headers and login limits use a trusted proxy peer, never an arbitrary forwarded address',async t=>{
  const app=await createApp({corsOrigin:'https://campus.example.invalid',trustProxy:['loopback'],projectStore:{} as ProjectStore});
  t.after(()=>app.close());
  app.get('/peer-test',async request=>({ip:request.ip}));
  const headers={'x-forwarded-for':'192.0.2.31'};
  assert.equal((await app.inject({url:'/peer-test',headers,remoteAddress:'127.0.0.1'})).json().ip,'192.0.2.31');
  assert.equal((await app.inject({url:'/peer-test',headers,remoteAddress:'192.0.2.99'})).json().ip,'192.0.2.99');
  const attempt=(forwarded:string,remoteAddress='127.0.0.1')=>app.inject({method:'POST',url:'/auth/login',remoteAddress,headers:{'x-forwarded-for':forwarded},payload:{}});
  for(let n=0;n<20;n++)assert.equal((await attempt('192.0.2.31')).statusCode,400);
  const limited=await attempt('192.0.2.31');assert.equal(limited.statusCode,429);
  assert.ok(Number(limited.headers['retry-after'])>0);assert.equal((await attempt('192.0.2.32')).statusCode,400);
  const healthy=await app.inject('/health');
  assert.equal(healthy.headers['x-content-type-options'],'nosniff');assert.match(String(healthy.headers['content-security-policy']),/default-src 'none'/);
  assert.equal(healthy.headers['x-frame-options'],'SAMEORIGIN');
  assert.equal(healthy.headers['strict-transport-security'],undefined);
});

test('successful auth requests from a shared campus address release their rate-limit slots',async t=>{
  const user={id:'f237b7c0-90f5-4145-89e2-3796894c0eee',name:'测试',email:'campus@example.invalid'};
  const store={createUser:async()=>user,createSession:async()=>true} as unknown as ProjectStore;
  const app=await createApp({corsOrigin:'http://localhost',projectStore:store});
  t.after(()=>app.close());
  for(let i=0;i<22;i++){
    const r=await app.inject({method:'POST',url:'/auth/register',payload:{email:user.email,name:user.name,password:'synthetic-class-password'}});
    assert.equal(r.statusCode,201);
  }
});

test('CSV quotes fields, neutralizes spreadsheet formulas, and exports only status counts',()=>{
  const csv=progressCsv([{title:'  =课堂,"计数"',unclaimed:1,working:0,submitted:2,returned:0,accepted:3,student_note:'PRIVATE',email:'private@example.invalid'}]);
  assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.endsWith('\r\n'));assert.ok(csv.includes('"\'  =课堂,""计数"""'));
  assert.doesNotMatch(csv,/PRIVATE|example.invalid/);
  const base={role:'teacher',limit:'2'};assert.equal(submissionQuery(base).limit,2);
  for(const bad of [{limit:0},{limit:101},{cursor:'malformed'},{status:'random'},{cursor:Buffer.from('["2025-01-01","oops"]').toString('base64url')}])assert.throws(()=>submissionQuery({...base,...bad}));
});
