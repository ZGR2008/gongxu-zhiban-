import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import Fastify from 'fastify';
import pg from 'pg';
import {createApp} from '../app.js';
import {createRuntimeDatabase} from '../database.js';
import {PgProjectStore} from '../project-store.js';
import {tokenHash} from '../session-auth.js';
import {pruneExpiredSessions} from '../session-maintenance.js';
import {transaction} from './access.js';
import {registerTeachingRoutes} from './routes.js';

const url=process.env.GONGXU_TEACHING_TEST_DATABASE_URL;
type Method='GET'|'POST'|'PUT'|'PATCH';
const gate=()=>{let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});return {wait,release};};
async function until(check:()=>boolean|Promise<boolean>,description:string) {
  const end=Date.now()+7000;
  while(!await check()){
    if(Date.now()>end)throw new Error('Timed out waiting for '+description);
    await delay(15);
  }
}

test('multi-user teaching with real PostgreSQL',{skip:!url&&'requires a disposable loopback teaching test database',timeout:90000},async t=>{
  const target=new URL(url!);
  assert.ok(['postgres:','postgresql:'].includes(target.protocol)&&['127.0.0.1','[::1]'].includes(target.hostname)&&
    /^\/gongxu_teaching_test_[a-f0-9]+$/.test(target.pathname)&&!target.search,'use a dedicated local teaching test database');
  const pool=new pg.Pool({connectionString:url,max:28,connectionTimeoutMillis:5000,statement_timeout:12000});
  const store=new PgProjectStore(pool),app=await createApp({pool,projectStore:store,corsOrigin:'http://localhost'});
  t.after(async()=>{await app.close();await pool.end();});
  const call=(method:Method,path:string,token='',payload?:Record<string,unknown>)=>app.inject({method,url:path,headers:token?{authorization:'Bearer '+token}:{},payload});
  const ok=async(method:Method,path:string,token='',payload?:Record<string,unknown>)=>{
    const r=await call(method,path,token,payload);
    assert.ok(r.statusCode>=200&&r.statusCode<300,`${method} ${path.split('?')[0]}: HTTP ${r.statusCode} ${r.statusCode>=400?r.json().error:''}`);
    return r.json();
  };
  const password=randomBytes(18).toString('hex');
  const member=async(name:string)=>{
    const email=randomUUID()+'@example.invalid';
    const {user,token}=await ok('POST','/auth/register','',{name,email,password});
    return {id:user.id as string,token:token as string,email};
  };
  const teacher=await member('本班教师'),admin=await member('测试管理员'),outsider=await member('另一班教师');
  const student=await member('周%同学'),second=await member('周同学'),third=await member('冯同学');
  await pool.query("INSERT INTO teaching_roles(user_id,role,granted_by) VALUES($1,'admin',$1),($2,'teacher',$1),($3,'teacher',$1)",[admin.id,teacher.id,outsider.id]);
  const classroom=(await ok('POST','/teaching/classes',teacher.token,{name:'状态统计班'})).class;
  const join=()=>ok('POST','/teaching/join',student.token,{code:classroom.joinCode});
  await Promise.all([join(),join(),...([second,third].map(s=>ok('POST','/teaching/join',s.token,{code:classroom.joinCode})))]);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching_audit WHERE actor_id=$1 AND action='class_joined'",[student.id])).rows[0].n,1);
  const title='=课堂,"计数"',brief='在自己的私有项目中完成任务并登记依据。',rubric='核对学生共享的成果';
  const deadline='2020-04-12T09:00:00.000Z';
  const assignments='/teaching/assignments',classes='/teaching/classes/'+classroom.id;
  const submissions='/teaching/submissions',adminTarget='/teaching/admin/accounts/';
  const assignment=(await ok('POST',classes+'/assignments',teacher.token,{title,brief,rubric,suggestedDueAt:deadline,requestKey:randomUUID()})).assignment;
  const item=assignments+'/'+assignment.id;
  await ok('POST',item+'/publish',teacher.token,{expectedRevision:1,confirmed:true});
  const [claim,duplicate,claim2,claim3]=await Promise.all([student,student,second,third].map(s=>ok('POST',item+'/claim',s.token,{})));
  assert.equal(claim.claim.id,duplicate.claim.id);assert.notEqual(claim.reused,duplicate.reused);
  const claims=[claim.claim,claim2.claim,claim3.claim];
  const students=[student,second,third];
  for(const [index,c] of claims.entries()){
    const p='/projects/'+c.project_id+'/requirements';
    const r=(await ok('GET',p,students[index].token)).requirements[0];
    await ok('POST',p+'/'+r.id+'/confirm',students[index].token,{expectedContent:r.content});
  }
  const send=async(token:string,claimId:string,prepared?:{claimRevision:number;fingerprint:string;snapshot:{assignment:Record<string,string>}})=>{
    const path='/teaching/claims/'+claimId,preview=prepared??await ok('GET',path+'/preview',token);
    const payload={expectedRevision:preview.claimRevision,fingerprint:preview.fingerprint,requestKey:randomUUID(),note:'PRIVATE student reflection',shareSnapshot:true,allowAiReview:true};
    const [first,again]=await Promise.all([ok('POST',path+'/submit',token,payload),ok('POST',path+'/submit',token,payload)]);
    assert.equal(first.submission.id,again.submission.id);assert.notEqual(first.reused,again.reused);
    return {id:first.submission.id as string,assignment:preview.snapshot.assignment};
  };
  const sent:Awaited<ReturnType<typeof send>>[]=[];
  await t.test('a student waiting for their claim row does not block two other students submitting',async()=>{
    const prepared=await ok('GET','/teaching/claims/'+claims[0].id+'/preview',student.token);
    const locked=gate(),hold=gate();
    const owner=transaction(pool,student.id,'student',async db=>{
      await db.query('SELECT id FROM teaching_claims WHERE id=$1 FOR UPDATE',[claims[0].id]);locked.release();await hold.wait;
    });
    await locked.wait;
    const waiting=send(student.token,claims[0].id,prepared);
    try{
      await until(async()=>(await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT c.*,a.class_id,%'")).rowCount!==0,'existing claim row waiter');
      const other=await Promise.all([send(second.token,claims[1].id),send(third.token,claims[2].id)]);
      hold.release();sent.push(await waiting,...other);
    }finally{hold.release();await owner;await waiting;}
  });
  const review=(id:string,decision:'return'|'accept',expectedRevision=2)=>call('POST',submissions+'/'+id+'/decision',teacher.token,
    {decision,expectedRevision,note:'已人工阅读快照',reviewedEvidence:true,reviewChecks:{requirements:true,tests:true,versions:true},exceptionReason:'本次仅核对提交快照，记录仍欠缺的证据。'});
  const lockCount=async(granted:boolean)=>(await pool.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory'
    AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND objid=(hashtext('gongxu-teaching-access')::bigint & 4294967295)::oid AND granted=$1`,[granted])).rows[0].n as number;
  const roleChange=async(active:boolean)=>{
    const {revision}= (await pool.query("SELECT revision FROM teaching_roles WHERE user_id=$1 AND role='teacher'",[teacher.id])).rows[0];
    return call('PUT',adminTarget+teacher.id+'/roles',admin.token,{role:'teacher',active,expectedRevision:revision,reason:'本地并发验收'});
  };

  await t.test('12 shared transactions hold the gate together; rollback releases it before a new exclusive transaction',async()=>{
    const barrier=gate();let inside=0;
    const reads=Array.from({length:12},()=>transaction(pool,student.id,'student',async db=>{
      await db.query('SELECT id FROM teaching_classes WHERE id=$1',[classroom.id]);
      inside++;await barrier.wait;
    }));
    try{await until(()=>inside===12,'all twelve readers holding the shared gate');assert.equal(await lockCount(true),12);}
    finally{barrier.release();await Promise.all(reads);}
    await assert.rejects(transaction(pool,student.id,'student',async()=>{throw new Error('rollback sentinel');}),/rollback sentinel/);
    await transaction(pool,admin.id,'admin',async()=>{},'exclusive');assert.equal(await lockCount(true),0);
  });

  await t.test('overdue submissions, idempotent concurrent claims/submits, revision-safe decisions and historical status pagination',async()=>{
    assert.equal(sent[0].assignment.suggestedDueAt,deadline);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching_claims WHERE assignment_id=$1',[assignment.id])).rows[0].n,3);
    const statusPath='/projects/'+claims[0].project_id+'/classroom-status';
    const beforeEdit=(await ok('GET',statusPath,student.token)).classroom;
    assert.equal(beforeEdit.className,'状态统计班');
    assert.equal(beforeEdit.suggestedDueAt,deadline);
    assert.equal(beforeEdit.change,'same');
    assert.equal(beforeEdit.lastSubmission.number,1);
    assert.equal((await call('GET',statusPath,teacher.token)).statusCode,404);
    const duplicateReview=await Promise.all([review(sent[0].id,'return'),review(sent[0].id,'return')]);
    assert.deepEqual(duplicateReview.map(r=>r.statusCode).sort(),[200,409]);
    assert.equal((await review(sent[1].id,'accept')).statusCode,200);
    const requirementPath='/projects/'+claims[0].project_id+'/requirements';
    const text=brief+'\n本次新增：归还时核对完整库存。';
    const draft=(await ok('POST',requirementPath,student.token,{content:text})).requirement;
    const afterEdit=(await ok('GET',statusPath,student.token)).classroom;
    assert.equal(afterEdit.change,'changed');assert.equal(afterEdit.state,'returned');
    assert.equal(afterEdit.lastSubmission.number,1);
    await ok('POST',requirementPath+'/'+draft.id+'/confirm',student.token,{expectedContent:text});
    const retry=await send(student.token,claims[0].id);
    assert.equal((await ok('GET',statusPath,student.token)).classroom.change,'same');
    assert.equal((await ok('GET',statusPath,student.token)).classroom.lastSubmission.number,2);
    assert.notEqual(retry.id,sent[0].id);
    const list=async(q:string)=>(await ok('GET',submissions+'?role=teacher&'+q,teacher.token));
    const accepted=await list('status=accepted');assert.deepEqual(accepted.submissions.map((s:{id:string})=>s.id),[sent[1].id]);
    assert.equal(accepted.pendingTotal,2);
    assert.equal((await list('status=returned&name=%25')).submissions[0].id,sent[0].id);
    const next=await list('status=pending&limit=1');assert.equal(next.page.hasMore,true);
    const last=await list('status=pending&limit=1&cursor='+next.page.nextCursor);
    assert.equal(last.page.hasMore,false);assert.notEqual(next.submissions[0].id,last.submissions[0].id);
    assert.deepEqual((await list('status=pending&name=%25')).submissions.map((s:{id:string})=>s.id),[retry.id]);
    assert.equal((await call('GET',submissions+'?role=teacher',student.token)).statusCode,403);
    assert.equal((await call('GET',submissions+'?role=teacher&cursor=oops',teacher.token)).statusCode,400);
    const other=await ok('GET',submissions+'?role=teacher',outsider.token);assert.deepEqual(other.submissions,[]);
  });

  await t.test('students and teachers compare intact submitted versions of the same claim only',async()=>{
    const url=submissions+'/'+sent[0].id;
    const list=await ok('GET',url+'/versions?role=teacher',teacher.token);
    assert.deepEqual(list.versions.map((row:{number:number})=>row.number),[2,1]);
    assert.equal((await ok('GET',url+'/versions?beforeNumber=2',student.token)).versions.length,1);
    const target=list.versions[0].id;
    const route=(role:string,before=sent[0].id,after=target)=>url+'/compare?role='+role+'&before='+before+'&after='+after;
    for (const [role,viewer] of [['teacher',teacher],['student',student]] as const) {
      const result=await ok('GET',route(role),viewer.token);
      assert.equal(result.after.number,2);
      assert.match(result.after.snapshot.requirement.content,/核对完整库存/);
      assert.doesNotMatch(result.before.snapshot.requirement.content,/核对完整库存/);
      assert.equal(Object.hasOwn(result.after,'student_note'),false);
    }
    assert.equal((await call('GET',route('teacher',sent[0].id,sent[1].id),teacher.token)).statusCode,404);
    assert.equal((await call('GET',route('teacher'),outsider.token)).statusCode,404);
    assert.equal((await call('GET',route('student'),second.token)).statusCode,404);
    assert.equal((await call('GET',route('teacher'),student.token)).statusCode,403);
    assert.equal((await call('GET',route('teacher',target,target),teacher.token)).statusCode,400);
  });

  await t.test('workflow knowledge counts only saved successful calls for the current owned requirement',async()=>{
    const projectId=claims[0].project_id, base='/projects/'+projectId;
    const [current,old]=(await ok('GET',base+'/requirements',student.token)).requirements;
    const record=async(requirementId:string,status:'succeeded'|'failed')=>{
      await pool.query(`WITH run AS (
        INSERT INTO agent_runs(project_id,requirement_version_id,model_name,status) VALUES($1,$2,'local-test','failed') RETURNING id
      ), step AS (
        INSERT INTO agent_steps(run_id,stage,status) SELECT id,'knowledge_search',$3 FROM run RETURNING id
      )
      INSERT INTO agent_tool_calls(step_id,tool_name,status,input_summary)
      SELECT id,'knowledge_search',$3,'local fixture' FROM step`,[projectId,requirementId,status]);
    };
    await record(old.id,'succeeded');
    await record(current.id,'failed');
    assert.deepEqual(await ok('GET',base+'/workflow-evidence',student.token),{requirementVersionId:current.id,successfulSearches:0});
    await record(current.id,'succeeded');
    assert.deepEqual(await ok('GET',base+'/workflow-evidence',student.token),{requirementVersionId:current.id,successfulSearches:1});
    assert.equal((await call('GET',base+'/workflow-evidence',second.token)).statusCode,404);
  });

  await t.test('class CSV counts match JSON and include neither private work nor other classes',async()=>{
    const json=await ok('GET',classes+'/progress',teacher.token);assert.equal(json.members,3);
    assert.equal(json.assignments[0].submitted,2);assert.equal(json.assignments[0].accepted,1);
    const csv=await call('GET',classes+'/progress.csv',teacher.token);
    assert.equal(csv.statusCode,200);assert.match(String(csv.headers['content-type']),/text\/csv/);assert.equal(csv.headers['cache-control'],'no-store');
    assert.equal(csv.body,'\uFEFF"任务","未领取","已领取未提交","待评","已退回","已验收"\r\n"\'=课堂,""计数""","0","0","2","0","1"\r\n');
    for(const privateValue of [brief,rubric,student.email,student.token,'PRIVATE','周同学'])assert.equal(csv.body.includes(privateValue),false);
    assert.equal((await call('GET',classes+'/progress.csv',outsider.token)).statusCode,404);
    assert.equal((await call('GET',classes+'/progress.csv',student.token)).statusCode,403);
  });

  await t.test('suggested deadline stays pinned to the claimed version and can be cleared on a later version',async()=>{
    const revisionDraft=await ok('POST',item+'/revisions',teacher.token,{expectedRevision:2});
    const fields={title,brief,rubric,changeNote:'本次调整版本提醒时间，学生已领取的要求继续有效。'};
    const edited=await ok('PATCH',item,teacher.token,{...fields,expectedRevision:revisionDraft.assignment.revision});
    assert.equal((await ok('GET',item,teacher.token)).draft.suggested_due_at,deadline);
    const updates=await Promise.all([0,1].map(()=>call('PATCH',item,teacher.token,{...fields,expectedRevision:edited.assignment.revision,suggestedDueAt:null})));
    assert.deepEqual(updates.map(r=>r.statusCode).sort(),[200,409]);
    const cleared=updates.find(r=>r.statusCode===200)!.json();
    await ok('POST',item+'/publish',teacher.token,{expectedRevision:cleared.assignment.revision,confirmed:true});
    const mine=(await ok('GET',assignments,student.token)).assignments[0];
    assert.equal(mine.suggested_due_at,deadline);assert.equal(mine.latest_suggested_due_at,null);
    assert.equal((await ok('GET',item,teacher.token)).versions[0].suggested_due_at,null);
  });

  await t.test('queued teacher reads, export, and writes recheck permission after a real role revocation commits',async()=>{
    const barrier=gate(),entered=gate();
    const held=transaction(pool,student.id,'student',async()=>{entered.release();await barrier.wait;});
    await entered.wait;
    const switchRole=roleChange(false);
    let requests:Promise<unknown>[]=[];
    try{
      await until(async()=>await lockCount(false)>=1,'administrator waiting on an existing reader');
      const read=call('GET',submissions+'/'+sent[0].id+'?role=teacher',teacher.token);
      const exportRequest=call('GET',classes+'/progress.csv',teacher.token);
      const write=call('POST',submissions+'/'+sent[0].id+'/feedback',teacher.token,{content:'不得写入的反馈'});
      const history=call('GET',submissions+'/'+sent[0].id+'/versions?role=teacher',teacher.token);
      const responses=Promise.all([read,exportRequest,write,history]);requests=[responses];
      await until(async()=>await lockCount(false)>=5,'revocation followed by four queued requests');
      barrier.release();assert.equal((await switchRole).statusCode,200);
      for(const response of await responses)assert.equal(response.statusCode,403);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching_feedback WHERE content=$1",['不得写入的反馈'])).rows[0].n,0);
    }finally{barrier.release();await held;await switchRole;await Promise.allSettled(requests);assert.equal((await roleChange(true)).statusCode,200);}
  });

  await t.test('member removal fences queued access to a snapshot and submission; class progress drops the removed member',async()=>{
    const barrier=gate(),inside=gate();
    const held=transaction(pool,teacher.id,'teacher',async()=>{inside.release();await barrier.wait;});await inside.wait;
    const remove=Promise.resolve(call('PATCH',classes+'/members',teacher.token,{studentId:third.id,expectedRevision:1,active:false}));
    try{
      await until(async()=>await lockCount(false)>=1,'pending membership removal');
      const status=call('GET','/projects/'+claims[2].project_id+'/classroom-status',third.token);
      const comparison=call('GET',submissions+'/'+sent[2].id+'/compare?role=teacher&before='+sent[2].id+'&after='+sent[0].id,teacher.token);
      const responses=Promise.all([call('GET',submissions+'/'+sent[2].id,third.token),
        call('POST','/teaching/claims/'+claims[2].id+'/submit',third.token,{}),call('GET',submissions+'/'+sent[2].id+'?role=teacher',teacher.token),comparison]);
      await until(async()=>await lockCount(false)>=6,'queued member and teacher requests');
      barrier.release();assert.equal((await remove).statusCode,200);
      assert.deepEqual((await responses).map(r=>r.statusCode),[404,404,404,404]);
      assert.deepEqual((await status).json(),{classroom:null});
      assert.equal((await ok('GET',classes+'/progress',teacher.token)).members,2);
      assert.equal((await call('POST','/teaching/join',third.token,{code:classroom.joinCode})).statusCode,403);
    }finally{barrier.release();await held;await remove;}
  });

  await t.test('revoking a teacher while feedback is generated suppresses later stream text and the saved draft',async()=>{
    const started=gate(),finish=gate(),fake=Fastify();
    const requestKey=randomUUID();
    await registerTeachingRoutes(fake,store,pool,{model:'mock',apiKey:'local-placeholder',baseUrl:'http://localhost',timeoutMs:1000},{
      complete:async(_config,_messages,_fetcher,options)=>{
        await options?.onText?.('权限有效时的草稿');started.release();await finish.wait;
        await options?.onText?.('撤权之后的片段');return '受限的最终草稿';
      }
    });
    const response=Promise.resolve(fake.inject({method:'POST',url:submissions+'/'+sent[0].id+'/feedback-ai',
      headers:{authorization:'Bearer '+teacher.token,accept:'text/event-stream'},payload:{requestKey,acknowledgeExternalCall:true}}));
    try{
      await Promise.race([started.wait,response.then(()=>{throw new Error('generation did not start');})]);
      assert.equal((await roleChange(false)).statusCode,200);finish.release();const r=await response;
      assert.match(r.body,/权限有效时的草稿/);assert.match(r.body,/role_not_authorized/);assert.doesNotMatch(r.body,/撤权之后的片段|受限的最终草稿/);
      const f=(await pool.query('SELECT generation_state,content,raw_ai_draft FROM teaching_feedback WHERE request_key=$1',[requestKey])).rows[0];
      assert.equal(f.generation_state,'cancelled');assert.equal(f.content,'');assert.equal(f.raw_ai_draft,null);
    }finally{finish.release();await response;await fake.close();assert.equal((await roleChange(true)).statusCode,200);}
  });

  await t.test('disabling an account rejects a previously authenticated queued request and keeps old sessions revoked after re-enable',async()=>{
    const target=await member('禁用并发样例'),old=await store.findUserByEmail(target.email);
    const hold=gate(),inside=gate();
    const reader=transaction(pool,student.id,'student',async()=>{inside.release();await hold.wait;});await inside.wait;
    const controls=adminTarget+target.id;
    const disable=Promise.resolve(call('PATCH',controls,admin.token,{disabled:true,monthlyCallLimit:0,expectedRevision:1,reason:'本地排队禁用核验'}));
    try{
      await until(async()=>await lockCount(false)>=1,'account disable waiting');
      const queued=Promise.resolve(call('GET','/teaching/me',target.token));
      await until(async()=>await lockCount(false)>=2,'previously authenticated account waiting');
      hold.release();assert.equal((await disable).statusCode,200);assert.equal((await queued).statusCode,401);
      assert.equal((await call('POST','/auth/login','',{email:target.email,password})).statusCode,401);
      assert.equal(await store.createSession(target.id,tokenHash(randomUUID()),old.passwordHash,old.sessionEpoch),false);
      await ok('PATCH',controls,admin.token,{disabled:false,monthlyCallLimit:0,expectedRevision:2,reason:'测试结束恢复账号'});
      assert.equal((await call('GET','/auth/me',target.token)).statusCode,401);
      assert.equal((await call('POST','/auth/login','',{email:target.email,password})).statusCode,200);
    }finally{hold.release();await reader;await disable;}
  });

  await t.test('change-password revokes both devices, blocks stale login issuance, and writes secret-free audit records',async()=>{
    const target=await member('密码变更样例'),next=randomBytes(20).toString('hex');
    const device=(await ok('POST','/auth/login','',{email:target.email,password})).token;
    const stale=await store.findUserByEmail(target.email);
    assert.equal((await call('POST','/auth/change-password',device,{currentPassword:'incorrect-example',newPassword:next})).statusCode,403);
    assert.equal((await call('GET','/auth/me',device)).statusCode,200);
    const result=await ok('POST','/auth/change-password',target.token,{currentPassword:password,newPassword:next});assert.equal(result.revokedSessions,2);
    for(const token of [target.token,device])assert.equal((await call('GET','/auth/me',token)).statusCode,401);
    assert.equal(await store.createSession(target.id,tokenHash(randomUUID()),stale.passwordHash,stale.sessionEpoch),false);
    assert.equal((await call('POST','/auth/login','',{email:target.email,password})).statusCode,401);
    assert.equal((await call('POST','/auth/login','',{email:target.email,password:next})).statusCode,200);
    const logs=(await pool.query('SELECT actor_id,action,metadata FROM teaching_audit WHERE target_id=$1 ORDER BY created_at',[target.id])).rows;
    assert.ok(logs.some(l=>l.action==='account_reauthentication_failed'));assert.ok(logs.some(l=>l.action==='password_changed'&&l.metadata.revokedSessions===2&&l.actor_id===target.id));
    for(const secret of [password,next,device,target.token])assert.equal(JSON.stringify(logs).includes(secret),false);
  });

  await t.test('admin reauthentication, per-account force logout, expiring single-use reset and a full audit trail',async()=>{
    const target=await member('管理员重置样例'),params={currentPassword:password,reason:'本人核验后请求重置'};
    const path=adminTarget+target.id;
    assert.equal((await call('POST',path+'/password-reset',teacher.token,params)).statusCode,403);
    assert.equal((await call('POST',path+'/revoke-sessions',admin.token,{...params,currentPassword:'incorrect-example'})).statusCode,403);
    assert.equal((await ok('POST',path+'/revoke-sessions',admin.token,params)).revokedSessions,1);
    assert.equal((await call('GET','/auth/me',target.token)).statusCode,401);assert.equal((await call('GET','/auth/me',student.token)).statusCode,200);
    const logged=(await ok('POST','/auth/login','',{email:target.email,password})).token;
    const issue=()=>ok('POST',path+'/password-reset',admin.token,params);
    const expired=await issue();assert.equal((await call('GET','/auth/me',logged)).statusCode,401);
    assert.equal((await call('POST','/auth/login','',{email:target.email,password})).statusCode,401);
    await pool.query("UPDATE account_password_resets SET expires_at=now()-interval '1 second' WHERE user_id=$1",[target.id]);
    const next=randomBytes(20).toString('hex');
    const redeem=(resetCode:string)=>call('POST','/auth/reset-password','',{resetCode,newPassword:next});
    assert.equal((await redeem(expired.resetCode)).statusCode,400);
    const superseded=await issue(),active=await issue();
    assert.equal((await redeem(superseded.resetCode)).statusCode,400);
    const record=(await pool.query('SELECT * FROM account_password_resets WHERE user_id=$1',[target.id])).rows[0];
    assert.equal(record.token_hash,tokenHash(active.resetCode));assert.equal(record.issued_by,admin.id);
    assert.equal(JSON.stringify(record).includes(active.resetCode),false);
    assert.deepEqual((await Promise.all([redeem(active.resetCode),redeem(active.resetCode)])).map(r=>r.statusCode).sort(),[200,400]);
    assert.equal((await call('POST','/auth/login','',{email:target.email,password:next})).statusCode,200);
    const events=(await pool.query('SELECT actor_id,action,metadata FROM teaching_audit WHERE target_id=$1',[target.id])).rows;
    for(const action of ['admin_sessions_revoked','admin_password_reset_issued'])assert.ok(events.some(e=>e.action===action&&e.actor_id===admin.id&&e.metadata.reason===params.reason));
    assert.ok(events.some(e=>e.action==='password_reset_completed'&&e.actor_id===target.id&&e.metadata.issuedBy===admin.id));
    for(const secret of [active.resetCode,superseded.resetCode,expired.resetCode,next,password])assert.equal(JSON.stringify(events).includes(secret),false);
  });

  await t.test('60 distinct students read their own classroom concurrently through the normal runtime pool',async burst=>{
    const runtime=createRuntimeDatabase(url!),sessions=new PgProjectStore(runtime);
    const classroom=(await ok('POST','/teaching/classes',teacher.token,{name:'六十人查询验收班'})).class;
    const tokens=Array.from({length:60},()=>randomBytes(32).toString('hex'));
    const ids=tokens.map(()=>randomUUID());
    const seed=await pool.connect();
    try{
      await seed.query('BEGIN');
      await seed.query(`INSERT INTO users(id,name,email,password_hash)
        SELECT id,'课堂样例',id::text||'@example.invalid','synthetic-fixture' FROM unnest($1::uuid[]) id`,[ids]);
      await seed.query(`INSERT INTO user_sessions(user_id,token_hash,expires_at)
        SELECT id,hash,now()+interval '1 hour' FROM unnest($1::uuid[],$2::text[]) AS sample(id,hash)`,[ids,tokens.map(tokenHash)]);
      await seed.query('INSERT INTO teaching_members(class_id,student_id) SELECT $1,id FROM unnest($2::uuid[]) id',[classroom.id,ids]);
      await seed.query('COMMIT');
    }catch(error){await seed.query('ROLLBACK');throw error;}finally{seed.release();}
    const lookup=sessions.userBySession.bind(sessions);let queries=0;
    sessions.userBySession=hash=>{queries++;return lookup(hash);};
    const service=await createApp({pool:runtime,projectStore:sessions,corsOrigin:'http://localhost'});
    try{
      await service.ready();
      const finished=await Promise.all(tokens.map(async token=>{
        const start=performance.now();
        const result=await service.inject({url:'/teaching/classes',headers:{authorization:'Bearer '+token}});
        assert.equal(result.statusCode,200);
        assert.deepEqual(result.json().classes.map((row:{id:string})=>row.id),[classroom.id]);
        return performance.now()-start;
      }));
      assert.equal(queries,60);
      finished.sort((a,b)=>a-b);
      burst.diagnostic('60 concurrent local Fastify requests, 60 session queries, pool max '+runtime.options.max+', observed p95 '+Math.round(finished[Math.ceil(.95*finished.length)-1])+' ms');
    }finally{await service.close();await runtime.end();}
  });

  await t.test('bounded cleanup skips locked sessions, preserves active records, and prunes expired reset codes',async()=>{
    const expired=[0,1,2].map(()=>tokenHash(randomUUID()));
    await pool.query("INSERT INTO user_sessions(user_id,token_hash,expires_at) SELECT $1,t,now()-interval '1 day' FROM unnest($2::text[]) t",[student.id,expired]);
    await pool.query("INSERT INTO account_password_resets(user_id,token_hash,expires_at,issued_by) VALUES($1,$2,now()-interval '1 day',$3)",[third.id,tokenHash(randomUUID()),admin.id]);
    const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query('SELECT 1 FROM user_sessions WHERE token_hash=$1 FOR UPDATE',[expired[0]]);
      await pruneExpiredSessions(pool,1);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM user_sessions WHERE token_hash=ANY($1)',[expired])).rows[0].n,2);
      assert.equal((await pool.query('SELECT 1 FROM user_sessions WHERE token_hash=$1',[expired[0]])).rowCount,1);
      assert.equal((await pool.query('SELECT 1 FROM account_password_resets WHERE user_id=$1',[third.id])).rowCount,0);
    }finally{await db.query('ROLLBACK');db.release();}
    await pruneExpiredSessions(pool);assert.equal((await pool.query('SELECT 1 FROM user_sessions WHERE token_hash=ANY($1)',[expired])).rowCount,0);
    assert.equal((await call('GET','/auth/me',student.token)).statusCode,200);
  });
});
