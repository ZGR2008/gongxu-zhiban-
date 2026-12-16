import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {completeChat,type AiConfig} from './model.js';
import {createEmbeddings} from '../rag/embeddings.js';

const chat:AiConfig={baseUrl:'http://127.0.0.1',apiKey:'',model:'unit',timeoutMs:500};
const vectors={baseUrl:'http://127.0.0.1',apiKey:'',model:'unit'};
const success=()=>Response.json({model:'unit',data:[{index:0,embedding:[1,2]}]});
test('chat rejects filtered, malformed or corrupt results and releases the stream reader',async()=>{
  const choice=(content:string,finish_reason?:string)=>Response.json({choices:[{message:{content},finish_reason}]});
  const invalid=Buffer.concat([Buffer.from('{"choices":[{"message":{"content":"'),Buffer.from([255]),Buffer.from('"}}]}')]);
  const finish=(reason:string)=>'data: '+JSON.stringify({choices:[{delta:{},finish_reason:reason}]})+'\n\n';
  const stream=new Response('data: {"choices":[{"delta":{"content":"参考"}}]}\n\n'+finish('length')+finish('stop')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  for(const response of [stream,choice('text','content_filter'),choice('text','tool_calls'),choice('a\0b'),choice('\ud800'),new Response(invalid)]){
    await assert.rejects(completeChat(chat,[],async()=>response,{onText:()=>{}}),{code:'ai_provider_error'});
    assert.equal(response.body?.locked,false);
  }
  assert.equal(await completeChat(chat,[],async()=>choice('有效🙂')),'有效🙂');
});

test('unresponsive cleanup when a provider fails cannot block cancellation or the next embedding slot',{timeout:3500},async()=>{
  let cancelled=0;
  const stuck=(status:number)=>new Response(new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(new Uint8Array(4_000_010));},
    cancel(){cancelled++;return new Promise<void>(()=>{});}
  }),{status});
  const a=stuck(401),b=stuck(200),c=stuck(200);
  await assert.rejects(completeChat(chat,[],async()=>a),{code:'ai_auth_error'});
  await assert.rejects(completeChat(chat,[],async()=>b),{code:'ai_provider_error'});
  await assert.rejects(createEmbeddings(['text'],vectors,async()=>c),{code:'embedding_provider_error'});
  assert.equal(cancelled,3);
  assert.equal(b.body?.locked||c.body?.locked,false);
  assert.deepEqual(await createEmbeddings(['next'],vectors,async()=>success()),[[1,2]]);
});

test('disconnect closes late upstream bodies even when an adapter ignored its signal',async()=>{
  for(const useChat of [true,false]){
    const ctl=new AbortController();
    let resolve!:(response:Response)=>void,cancelled=false;
    const send=()=>new Promise<Response>(res=>{resolve=res;ctl.abort();});
    const call=useChat?completeChat(chat,[],send,{signal:ctl.signal}):createEmbeddings(['q'],vectors,send,{signal:ctl.signal});
    await assert.rejects(call,{code:useChat?'ai_cancelled':'embedding_cancelled'});
    resolve(new Response(new ReadableStream({cancel(){cancelled=true;}})));
    await tick();
    assert.equal(cancelled,true);
  }
});

test('embeddings refuse a mismatched provider identity and cancellation interrupts backoff',{timeout:3000},async()=>{
  await assert.rejects(createEmbeddings(['q'],vectors,async()=>Response.json({model:'other',data:[{index:0,embedding:[1]}]})),{code:'embedding_provider_error'});
  let attempted=0;
  const controller=new AbortController();
  await assert.rejects(createEmbeddings(['q'],vectors,async()=>{
    attempted++;
    return new Response(null,{status:429,headers:{'Retry-After':'60'}});
  },{signal:controller.signal,onState:event=>{if(event.state==='retrying')controller.abort();}}),{code:'embedding_cancelled'});
  assert.equal(attempted,1);
  assert.deepEqual(await createEmbeddings(['next'],vectors,async()=>success()),[[1,2]]);
});
