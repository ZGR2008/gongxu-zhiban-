import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completeChatWithMetadata,type AiConfig} from './model.js';
const config:AiConfig={baseUrl:'http://127.0.0.1',apiKey:'unit-fixture',model:'fixture',timeoutMs:2000};
const event=(data:unknown)=>'data: '+JSON.stringify(data)+'\r\n\r\n';
const chunk=(content:string,finish_reason:string|null=null)=>event({choices:[{index:0,delta:{content},finish_reason}]});
const end='data: [DONE]\r\n\r\n';
function response(s:string){const data=new TextEncoder().encode(s);return new Response(new ReadableStream<Uint8Array>({
  start(c){for(let i=0;i<data.length;i+=3)c.enqueue(data.subarray(i,i+3));c.close();},
}),{headers:{'content-type':'text/event-stream'}});}
test('streams split UTF-8/CRLF, keeps only content and uses actual final usage',async()=>{
 const parts:string[]=[];let calls=0;
 const result=await completeChatWithMetadata(config,[],async(_u,init)=>{
  calls++;assert.equal(JSON.parse(String(init?.body)).stream,true);
  return response(': heartbeat\r\n\r\n'+event({choices:[{delta:{reasoning_content:'hidden'}}]})+chunk('草稿')+chunk('示例','stop')+event({choices:[],usage:{total_tokens:17}})+end);
 },{onText:text=>{parts.push(text);}});
 assert.deepEqual(parts,['草稿','示例']);assert.equal(result.content,'草稿示例');assert.equal(result.usage.totalTokens,17);assert.equal(calls,1);
});
test('interrupted, malformed, truncated and filtered streams never complete a draft',async()=>{
 for(const [s,code] of [[chunk('partial','stop'),'ai_provider_error'],[chunk('unfinished')+end,'ai_provider_error'],[chunk('draft','length')+end,'ai_output_truncated'],[chunk('blocked','content_filter')+end,'ai_provider_error'],['data: broken\n\n'+end,'ai_provider_error']]){
  await assert.rejects(completeChatWithMetadata(config,[],async()=>response(s),{onText:()=>{}}),{code});
 }
});
test('cancelling after a delta closes upstream without a second dispatch',async()=>{
 const stop=new AbortController();let attempts=0,cancelled=false;
 const fake=async()=>{attempts++;return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(chunk('片段')));},cancel(){cancelled=true;}}),{headers:{'content-type':'text/event-stream'}});};
 await assert.rejects(completeChatWithMetadata(config,[],fake,{signal:stop.signal,onText:()=>stop.abort()}),{code:'ai_cancelled'});
 assert.equal(attempts,1);assert.equal(cancelled,true);
});

