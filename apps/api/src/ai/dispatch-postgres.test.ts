import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import pg from 'pg';
import {createRuntimeDatabase} from '../database.js';
import {LongPlanStore} from '../long-plan/store.js';
import {LongPlanWorker} from '../long-plan/worker.js';
import {createApp} from '../app.js';
import {PgProjectStore} from '../project-store.js';
import {PgAiGenerationStore} from './store.js';
import {tokenHash} from '../session-auth.js';
import {transaction} from '../teaching/access.js';
import {savePublicLesson} from '../rag/public.js';
import {indexDocument,saveText,retrieveKnowledge} from '../rag/service.js';
import {listEmbeddingActivities} from '../rag/activity.js';

const url=process.env.GONGXU_TEACHING_TEST_DATABASE_URL;
async function until(check:()=>Promise<boolean>){
  const limit=Date.now()+6000;
  while(!await check()){
    if(Date.now()>=limit)throw new Error('Local operation did not settle');
    await delay(15);
  }
}

// The API, HTTP connections, pgvector, quota and transaction boundaries are real.
// The upstream is a deterministic loopback transport fixture, never an external model.
test('dispatch and retrieval on a disposable database',{skip:!url&&'requires an isolated loopback test cluster',timeout:45000},async t=>{
  const db=new URL(url!);
  assert.ok(['postgres:','postgresql:'].includes(db.protocol)&&['127.0.0.1','[::1]'].includes(db.hostname)&&
    /^\/gongxu_teaching_test_[a-f0-9]+$/.test(db.pathname)&&!db.search,'test database only');
  const pool=new pg.Pool({connectionString:url,max:10,connectionTimeoutMillis:6000,statement_timeout:12000});
  const store=new PgProjectStore(pool),generations=new PgAiGenerationStore(pool);
  t.after(()=>pool.end());
  const key=randomUUID(),token=randomBytes(32).toString('hex');
  const user=await store.createUser('事务边界',key+'@example.invalid',key);
  assert.ok(user);
  const uid=user.id;
  await store.createSession(uid,tokenHash(token),key,0);
  const project=await store.createProject(uid,'回环传输验证','');
  const auth={authorization:'Bearer '+token};
  let mode:'partial'|'complete'|'conflict'='partial',calls=0,closed=0;
  let beforeEmbeddingReply:(()=>Promise<void>)|undefined;
  const provider=createServer(async(req,res)=>{
    req.setEncoding('utf8');
    let body='';
    for await(const chunk of req)body+=chunk;
    if(req.url==='/embeddings'){
      const {input}=JSON.parse(body) as {input:string[]};
      try {await beforeEmbeddingReply?.();} catch {res.writeHead(503);res.end();return;}
      const data=input.map((_,index)=>({index,embedding:Array.from({length:512},(_,i)=>i===index?1:0)}));
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({model:'local-vector',data}));return;
    }
    calls++;
    res.writeHead(200,{'content-type':'text/event-stream'});
    const emit=(content:string,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason}]})+'\n\n');
    emit('需求草稿');
    if(mode==='partial'){res.once('close',()=>{closed++;});return;}
    if(mode==='conflict')emit('','length');
    emit('待核对','stop');
    res.end('data: {"usage":{"total_tokens":9},"choices":[]}\n\ndata: [DONE]\n\n');
  });
  provider.listen(0,'127.0.0.1');await once(provider,'listening');
  const addr=provider.address();assert.ok(addr&&typeof addr==='object');
  const baseUrl='http://127.0.0.1:'+addr.port;
  const embeddingConfig={baseUrl,apiKey:'',model:'local-vector'};
  const app=await createApp({pool,projectStore:store,aiGenerationStore:generations,
    aiConfig:{baseUrl,apiKey:'',model:'local-transport',timeoutMs:10000},embeddingConfig,corsOrigin:'http://localhost'});
  t.after(async()=>{provider.closeAllConnections();provider.close();await app.close();});
  const address=await app.listen({port:0,host:'127.0.0.1'});
  const route='/projects/'+project.id+'/requirements/analyze';
  const send=()=>fetch(address+route,{method:'POST',headers:{...auth,accept:'text/event-stream','content-type':'application/json'},
    body:JSON.stringify({idea:'源'.repeat(499)+'🙂参考'}),signal:AbortSignal.timeout(14000)});
  const receipts=async()=> (await pool.query('SELECT status,usage,finished_at FROM ai_call_receipts WHERE user_id=$1 ORDER BY created_at',[uid])).rows;
  await pool.query('INSERT INTO teaching_accounts(user_id,monthly_call_limit) VALUES($1,3)',[uid]);
  await t.test('an expired idle session is evicted and the runtime pool reconnects',async()=>{
    const runtime=createRuntimeDatabase(url!);
    try{
      let lost=false;
      assert.ok(runtime.listenerCount('error')>0);
      runtime.once('error',()=>{lost=true;});
      await runtime.query("SET idle_session_timeout='200ms'");
      await until(async()=>lost);
      assert.equal((await runtime.query('SELECT 1 AS available')).rows[0].available,1);
    }finally{await runtime.end();}
  });

  await t.test('a failed dispatcher unlock discards the PostgreSQL session and frees the advisory lock',async()=>{
    // Real acquisition and transaction. Only the unlock query is fault-injected.
    const single=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:3000});
    try{
      let pid=0;
      const interrupted={connect:async()=>{
        const client=await single.connect();
        pid=(await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        return new Proxy(client,{get(target,key){
          if(key==='query')return (sql:string,values:unknown[])=>{
            if(sql.includes('pg_advisory_unlock'))throw new Error('simulated lost reply');
            return target.query(sql,values);
          };
          const value=Reflect.get(target,key);
          return typeof value==='function'?value.bind(target):value;
        }});
      }} as unknown as pg.Pool;
      const worker=new LongPlanWorker(new LongPlanStore(interrupted),undefined);
      await assert.rejects(worker.recover(),/simulated lost reply/);
      await worker.close();
      const next=(await single.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      assert.notEqual(next,pid);
      await until(async()=>!(await pool.query("SELECT pid FROM pg_locks WHERE locktype='advisory' AND pid=$1",[pid])).rowCount);
      const resumed=new LongPlanWorker(new LongPlanStore(single),undefined);
      await resumed.recover();await resumed.close();
      assert.equal(single.totalCount,single.idleCount);
    }finally{await single.end();}
  });

  await t.test('aborting a real SSE socket charges one cancelled dispatch and persists no partial draft',async()=>{
    const response=await send();
    assert.equal(response.status,200);
    assert.equal(response.headers.get('x-accel-buffering'),'no');
    const reader=response.body!.getReader(),decoder=new TextDecoder();
    let events='';
    try{
      while(!events.includes('需求草稿')){
        const {done,value}=await reader.read();assert.equal(done,false);
        events+=decoder.decode(value,{stream:true});
      }
    }finally{await reader.cancel();reader.releaseLock();}
    await until(async()=>closed===1&&(await receipts())[0]?.status==='cancelled');
    assert.equal((await generations.listGenerations(uid,project.id)).length,0);
  });
  await t.test('conflicting finish markers record a failure without committing a version',async()=>{
    mode='conflict';
    const text=await (await send()).text();
    assert.match(text,/event: error/);assert.match(text,/ai_provider_error/);
    assert.doesNotMatch(text,/event: result/);
    assert.equal((await receipts())[1]?.status,'failed_or_uncertain');
    assert.equal((await generations.listGenerations(uid,project.id)).length,0);
  });
  await t.test('concurrent requests compete for one remaining reservation, with one complete UTF-16 source summary',async()=>{
    mode='complete';
    const results=await Promise.all(Array.from({length:5},async()=> (await send()).text()));
    assert.equal(results.filter(s=>s.includes('event: result')&&s.includes('unverified')).length,1);
    assert.equal(results.filter(s=>s.includes('ai_call_quota_exhausted')).length,4);
    assert.equal(calls,3);
    const rows=await receipts();
    assert.equal(rows.length,3);assert.equal(rows[2].status,'response_received');assert.equal(rows[2].usage.totalTokens,9);
    assert.ok(rows.every(row=>row.finished_at));
    const drafts=await generations.listGenerations(uid,project.id);
    assert.equal(drafts.length,1);assert.equal(drafts[0].inputSummary,'源'.repeat(499));
    assert.equal((await pool.query('SELECT attempts FROM ai_call_budget WHERE user_id=$1',[uid])).rows[0].attempts,3);
  });
  await t.test('cancellation while waiting for a project row lock cannot publish a late requirement',async()=>{
    const locker=await pool.connect();
    const ctl=new AbortController();
    try{
      await locker.query('BEGIN');
      await locker.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE',[project.id]);
      const pid=(await locker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const pending=generations.createRequirementAnalysis(uid,project.id,'延迟草稿','fixture','来源',ctl.signal);
      const rejected=assert.rejects(pending,{name:'AbortError'});
      try{
        await until(async()=>Boolean((await pool.query("SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))",[pid])).rowCount));
      }finally{
        ctl.abort();
        await locker.query('ROLLBACK');
        await rejected;
      }
    }finally{locker.release(true);}
    assert.equal((await generations.listGenerations(uid,project.id)).length,1);
  });

  await t.test('cancelling non-streamed case generation also stops the upstream and leaves no test cases',async()=>{
    const content='请核对输入和输出。',draft=await store.createRequirement(uid,project.id,content);
    assert.ok(draft);
    await store.confirmRequirement(uid,project.id,draft.id,content);
    await pool.query('UPDATE teaching_accounts SET monthly_call_limit=4 WHERE user_id=$1',[uid]);
    mode='partial';
    const controller=new AbortController();
    const pending=assert.rejects(fetch(address+'/projects/'+project.id+'/test-cases',{
      method:'POST',headers:{...auth,'content-type':'application/json'},
      body:JSON.stringify({requirementId:draft.id}),signal:controller.signal
    }),{name:'AbortError'});
    try{await until(async()=>calls===4);}finally{controller.abort();await pending;}
    await until(async()=>closed===2&&(await receipts())[3]?.status==='cancelled');
    assert.equal((await pool.query('SELECT id FROM practice_test_cases WHERE project_id=$1',[project.id])).rowCount,0);
  });

  await t.test('growth totals and recent events only reflect this owner in one read',async()=>{
    const r=await app.inject({method:'GET',url:'/growth',headers:auth});
    assert.equal(r.statusCode,200);
    const {counts,events}=r.json();
    assert.equal(counts.projects,1);assert.equal(counts.confirmedRequirements,1);assert.equal(counts.testCases,0);
    assert.deepEqual(events.map((e:{type:string})=>e.type),['requirement_confirmed','project_created']);
    for(const entry of events){
      assert.equal(entry.projectId,project.id);assert.ok(Number.isFinite(Date.parse(entry.at)));
      assert.equal(Object.hasOwn(entry,'event_id'),false);
    }
  });

  await t.test('out-of-range revisions are rejected as invalid input before an int4 comparison',async()=>{
    const r=await app.inject({method:'PUT',url:'/projects/'+project.id+'/code-draft',headers:auth,
      payload:{language:'typescript',code:'let a=1;',expectedRevision:2147483648}});
    assert.equal(r.statusCode,400);assert.equal(r.json().error,'invalid_input');
  });

  await t.test('cancelled indexing rolls back, then hybrid search returns only owned exact UTF-16 spans',async()=>{
    const text='  原文🙂 ERR_STEP_017 '+key+'。\n'+('材料'.repeat(650));
    const doc=await saveText(pool,uid,'私人材料',text);
    const controller=new AbortController();
    await assert.rejects(indexDocument(pool,uid,doc.id,embeddingConfig,{signal:controller.signal,authorizeCommit:async()=>controller.abort()}),{code:'embedding_cancelled'});
    assert.equal((await pool.query('SELECT id FROM knowledge_chunks WHERE document_id=$1 AND embedding IS NOT NULL',[doc.id])).rowCount,0);
    await indexDocument(pool,uid,doc.id,embeddingConfig);
    const hits=await retrieveKnowledge(pool,uid,'ERR_STEP_017',embeddingConfig);
    assert.ok(hits.length&&hits[0].keywordMatch&&hits[0].vectorMatch);
    for(const hit of hits)assert.equal(hit.content,text.slice(hit.startOffset!,hit.endOffset!));
    assert.equal((await retrieveKnowledge(pool,randomUUID(),'ERR_STEP_017',embeddingConfig)).length,0);
  });
  await t.test('public indexing rechecks admin rights after inference, preserves evidence offsets and does not leak failed changes',async()=>{
    await pool.query("INSERT INTO teaching_roles(user_id,role,granted_by) VALUES($1,'admin',$1)",[uid]);
    const text=' '+key+'🙂 '+('公共资料的证据。'.repeat(170));
    const doc=await savePublicLesson(pool,{lessonId:'GX-EDGE-99',version:'1.0.0',title:'示例课程',category:'验证',text,sources:[]});
    const path='/knowledge/public/'+doc.id;
    const detail=await app.inject({method:'GET',url:path,headers:auth});
    assert.equal(detail.statusCode,200);
    const rows=detail.json().chunks;
    assert.ok(rows.length>1);
    for(const row of rows)assert.equal(row.content,text.slice(row.startOffset,row.endOffset));
    beforeEmbeddingReply=async()=>{
      await transaction(pool,uid,'admin',async client=>{
        await client.query("UPDATE teaching_roles SET active=false WHERE user_id=$1 AND role='admin'",[uid]);
      },'exclusive');
    };
    const indexed=await app.inject({method:'POST',url:path+'/index',headers:auth});
    beforeEmbeddingReply=undefined;
    assert.equal(indexed.statusCode,403);assert.equal(indexed.json().error,'role_not_authorized');
    assert.equal((await pool.query("SELECT id FROM knowledge_documents WHERE id=$1 AND status='awaiting_embedding'",[doc.id])).rowCount,1);
    assert.equal((await pool.query("SELECT id FROM teaching_audit WHERE target_id=$1 AND action='public_lesson_indexed'",[doc.id])).rowCount,0);
    assert.equal(listEmbeddingActivities(uid)[0]?.state,'failed');
    assert.equal(pool.waitingCount,0);
  });
});
