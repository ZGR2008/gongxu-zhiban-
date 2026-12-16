import test from 'node:test';
import assert from 'node:assert/strict';
import {readGeneration} from '../apps/web/src/components/generation-transport.ts';
function stream(frames){const bytes=new TextEncoder().encode(frames);return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(new Uint8Array([b]));c.close();}}));}
test('browser reads real deltas across UTF-8 boundaries and returns only a confirmed result',async()=>{
 const calls=[];const reply=await readGeneration(stream(': connected\r\n\r\nevent: delta\r\ndata: {"text":"正文"}\r\n\r\nevent: result\ndata: {"saved":true}\n\n'),s=>calls.push(s));
 assert.deepEqual(calls,['正文']);assert.deepEqual(reply.data,{saved:true});
});
test('browser preserves terminal error codes, and EOF never promotes a preview to a saved draft',async()=>{
 const failed=await readGeneration(stream('event: error\ndata: {"status":429,"body":{"error":"ai_call_quota_exhausted"}}\n\n'),()=>{});
 assert.equal(failed.response.status,429);assert.equal(failed.data.error,'ai_call_quota_exhausted');
 await assert.rejects(readGeneration(stream('event: delta\ndata: {"text":"半段"}\n\n'),()=>{}),/提前结束/);
});

test('invalid generation frames never expose raw text and always release the stream lock',async()=>{
 for (const response of [
  stream('event: delta\ndata: synthetic-private-text\n\n'),
  stream('event: result\ndata: {}\n\n'),
  stream('event: error\ndata: {"status":429,"body":"synthetic-private-text"}\n\n'),
  stream('event: result\n\ndata: {"unrelated":true}\n\n'),
  new Response(new Uint8Array([0xc0,0x88]))
 ]){
  await assert.rejects(readGeneration(response,()=>assert.fail('bad frame shown')),
    error=>/格式无效/.test(error.message)&&!error.message.includes('synthetic-private-text'));
  assert.equal(response.body.locked,false);
 }
});

test('end frame releases a still-open stream and ignores trailing bytes',async()=>{
 let cancelled=false;
 const body=new ReadableStream({start(controller){
  controller.enqueue(new TextEncoder().encode('event: result\ndata: {"saved":true}\n\nevent: delta\ndata: {"text":"late"}\n\n'));
 }, cancel(){cancelled=true;}});
 const result=await readGeneration(new Response(body),()=>assert.fail('late delta'));
 assert.equal(result.data.saved,true);assert.equal(body.locked,false);assert.equal(cancelled,true);
});

