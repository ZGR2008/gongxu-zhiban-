// Actual loopback HTTP transport only. No application data, credentials or model calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {apiErrorText,executionSummary} from '../apps/web/src/components/api-errors.ts';
import {checkProjectReceipt,fetchJsonResponse} from '../apps/web/src/components/request-transport.ts';

test('shared explanations cover HTTP, SSE and historical steps without echoing an unknown code',()=>{
 for(const code of ['__proto__','constructor','toString','unexpected_private_code','错误含服务栈',null,{}]){
   assert.equal(apiErrorText(code,502),'操作未完成（HTTP 502）。请核对输入，刷新状态后重试。');
 }
 assert.match(apiErrorText('ai_call_quota_exhausted'),/本月调用额度/);
 assert.match(apiErrorText('read_only'),/只读预览/);
 assert.match(executionSummary('agent_interrupted','failed'),/心跳中断/);
 assert.doesNotMatch(executionSummary('internal_unknown','failed'),/internal_unknown/);
 assert.equal(executionSummary('模型字段不完整，请补齐。','failed'),'模型字段不完整，请补齐。');
 assert.equal(executionSummary('raw_evidence','succeeded'),'raw_evidence');
});

test('only a matching project receipt allows the editor to release its draft',()=>{
 const project={id:'p',name:'样例项目',description:'说明',status:'active'};
 const check=row=>checkProjectReceipt('/projects',{project:row},JSON.stringify({name:project.name,description:project.description}));
 check(project);
 for(const row of [null,{}, {...project,name:'其他'}, {...project,description:'旧内容'}, {...project,id:''}])
  assert.throws(()=>check(row),{code:'invalid_response'});
});

test('requirement acknowledgements match project, status, text and confirmation target',()=>{
 const requirement={id:'v2',version:2,projectId:'p',content:'提交的需求正文',status:'draft'};
 const path='/projects/p/requirements';
 const submit=row=>checkProjectReceipt(path,{requirement:row},JSON.stringify({content:requirement.content}));
 submit(requirement);
 for(const row of [null,{}, {...requirement,version:0},{...requirement,projectId:'q'},{...requirement,content:'替换'},{...requirement,status:'confirmed'}])
  assert.throws(()=>submit(row),{code:'invalid_response'});
 const confirm=(id,text)=>checkProjectReceipt(path+'/'+id+'/confirm',{requirement:{...requirement,status:'confirmed'}},JSON.stringify({expectedContent:text}));
 confirm('v2',requirement.content);
 assert.throws(()=>confirm('v1',requirement.content),{code:'invalid_response'});
 assert.throws(()=>confirm('v2','编辑后的版本'),{code:'invalid_response'});
 assert.throws(()=>checkProjectReceipt(path+'/analyze',{requirement},'{}'),{code:'invalid_response'});
 checkProjectReceipt(path+'/analyze',{requirement,model:'local-test'},'{}');
});

async function local(handler,work){
 const server=createServer(handler);server.listen(0,'127.0.0.1');await once(server,'listening');
 const url=`http://127.0.0.1:${server.address().port}/fixture`;
 try{await work(url);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
const timeout=error=>error.code==='request_timeout'&&error.message.includes('读取超时');
test('read timeout stops a real HTTP request before headers and does not retry',async()=>{
 let calls=0;await local(()=>{calls++;},async url=>{await assert.rejects(fetchJsonResponse(url,{},200),timeout);assert.equal(calls,1);});
});
test('read deadline includes stalled JSON body after successful headers',async()=>{
 let headersSent=false;await local((_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.flushHeaders();res.write('{"ok":');headersSent=true;},async url=>{
  await assert.rejects(fetchJsonResponse(url,{},200),timeout);assert.equal(headersSent,true);
 });
});
test('caller cancellation during the response body retains its own reason',async()=>{
 let reached;const started=new Promise(resolve=>{reached=resolve;});const controller=new AbortController(),reason=new Error('controlled local cancellation');
 await local((_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.flushHeaders();res.write('{');reached();},async url=>{
  const pending=fetchJsonResponse(url,{signal:controller.signal},2000);const rejected=assert.rejects(pending,error=>error===reason);await started;controller.abort(reason);await rejected;
 });
});
test('successful non-object or malformed JSON fails without exposing raw response content',async()=>{
 for(const body of ['<html>synthetic proxy body</html>','null','[]','"synthetic string"','{"incomplete":'])await local((_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(body);},async url=>{
  await assert.rejects(fetchJsonResponse(url),error=>error.code==='invalid_response'&&!error.message.includes('synthetic')&&!error.message.includes('incomplete'));
 });
});
test('non-JSON errors preserve HTTP status with no response-body disclosure',async()=>{
 await local((_req,res)=>{res.writeHead(503,{'content-type':'text/html'});res.end('<h1>synthetic upstream detail</h1>');},async url=>{
  const result=await fetchJsonResponse(url);assert.equal(result.response.status,503);assert.deepEqual(result.data,{});
 });
});
test('a slow write is not cancelled by the default read policy or retried',async()=>{
 let calls=0,received='';await local((req,res)=>{calls++;req.on('data',data=>{received+=data;});setTimeout(()=>{res.writeHead(201,{'content-type':'application/json'});res.end('{"saved":true}');},200);},async url=>{
  const result=await fetchJsonResponse(url,{method:'POST',body:'synthetic draft'},20);assert.equal(result.response.status,201);assert.deepEqual(result.data,{saved:true});assert.equal(calls,1);assert.equal(received,'synthetic draft');
 });
});
test('valid object reads preserve complete data and do not cancel a completed response',async()=>{
 await local((_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"content":"完整正文与末尾验收条件","items":[1,2]}');},async url=>{
  const result=await fetchJsonResponse(url,{},200);assert.deepEqual(result.data,{content:'完整正文与末尾验收条件',items:[1,2]});
 });
});
test('connection failure is recoverable without exposing host or internal error details',async()=>{
 const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(resolve=>server.close(resolve));
 await assert.rejects(fetchJsonResponse(`http://127.0.0.1:${port}/closed`),error=>error.code==='connection_unavailable'&&!error.message.includes(String(port))&&!error.message.includes('ECONN'));
});

test('a stalled mutation has its own deadline and never claims rollback or retries',async()=>{
 let calls=0;
 await local((_request,response)=>{
  calls++;response.writeHead(200,{'content-type':'application/json'});response.write('{"partial":');
 },async url=>{
  await assert.rejects(fetchJsonResponse(url,{method:'PATCH',body:'local'},10,250),
   error=>error.code==='request_timeout'&&/尚未收到完成回执/.test(error.message)&&!/已撤销/.test(error.message));
  assert.equal(calls,1);
 });
});

test('stream deadline preserves the partial preview without a fake saved result',async()=>{
 const preview=[];
 await local((_request,response)=>{
  response.writeHead(200,{'content-type':'text/event-stream'});response.write('event: delta\ndata: {"text":"预览"}\n\n');
 },async url=>{
  await assert.rejects(fetchJsonResponse(url,{method:'POST',onText:t=>preview.push(t)},10,350),
    error=>error.code==='request_timeout'&&/刷新核对/.test(error.message));
  assert.deepEqual(preview,['预览']);
 });
});

test('an explicit caller timeout is localized without confusing user cancellation',async()=>{
 await local(()=>{},async url=>{
  await assert.rejects(fetchJsonResponse(url,{signal:AbortSignal.timeout(175)},2000),timeout);
 });
});
