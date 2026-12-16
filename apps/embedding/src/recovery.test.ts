import assert from 'node:assert/strict';
import {test} from 'node:test';
import {request as httpRequest} from 'node:http';
import {setImmediate as tick} from 'node:timers/promises';
import {createEmbeddingApp} from './app.js';
import {manifest,splitWindows,encodeWindows} from './model.js';

const vector=()=>Array.from({length:manifest.dimensions},(_,i)=>Number(i===0));
const request={method:'POST' as const,url:'/v1/embeddings',payload:{model:manifest.id,input:'归还图书'}};

test('failed engines never advertise readiness or accept a request',async t=>{
  const app=createEmbeddingApp(()=>({state:'failed',embed:async()=>[vector()]}));
  t.after(()=>app.close());
  assert.equal((await app.inject('/health')).json().modelState,'failed');
  assert.equal((await app.inject('/ready')).json().error,'model_load_failed');
  assert.equal((await app.inject(request)).statusCode,503);
});

test('invalid window size, malformed text and incomplete vectors cannot create evidence',async t=>{
  for(const n of [0,-1,1.2,Infinity,NaN])assert.throws(()=>splitWindows('原文',n),RangeError);
  const outputs=[Array(manifest.dimensions), Array(manifest.dimensions).fill(0), Array(manifest.dimensions).fill(Infinity), vector()];
  const app=createEmbeddingApp(()=>({state:'ready',embed:async()=>[outputs.shift()!]}));
  t.after(()=>app.close());
  for(const input of ['\udc00','\ud800','a\u0000b']){
    const res=await app.inject({...request,payload:{...request.payload,input}});
    assert.equal(res.statusCode,400);
  }
  for(let i=0;i<3;i++)assert.equal((await app.inject(request)).statusCode,500);
  assert.equal((await app.inject({...request,payload:{...request.payload,input:'正常 🧪'}})).statusCode,200);
});

test('deadline ends the HTTP wait but retains the inference slot until native work finishes',async t=>{
  let first=true, release!:()=>void, signal:AbortSignal|undefined;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const app=createEmbeddingApp(()=>({state:'ready',embed:async(_input,s)=>{
    if(first){first=false;signal=s;await held;}
    return [vector()];
  }}),()=>false,45);
  t.after(()=>{release();return app.close();});
  const late=await app.inject(request);
  assert.equal(late.statusCode,504);
  assert.equal(late.json().error,'embedding_timeout');
  assert(signal?.aborted);
  assert.equal((await app.inject('/ready')).statusCode,503);
  const blocked=await app.inject(request);
  assert.equal(blocked.statusCode,429);assert.equal(blocked.headers['retry-after'],'1');
  release();await tick();
  assert.equal((await app.inject('/ready')).statusCode,200);
  assert.equal((await app.inject(request)).statusCode,200);
});

test('closing a real loopback connection cancels the rest of a multi-window batch', {timeout:7000},async t=>{
  let entered!:()=>void,stopped!:()=>void,calls=0;
  const running=new Promise<void>(resolve=>{entered=resolve;});
  const cancelled=new Promise<void>(resolve=>{stopped=resolve;});
  const app=createEmbeddingApp(()=>({state:'ready',embed:(input,signal)=>encodeWindows(input,async()=>{
    if(++calls===1){
      entered();
      await new Promise<void>(resolve=>signal!.addEventListener('abort',()=>{stopped();resolve();},{once:true}));
    }
    return vector();
  },signal)}),()=>false,3000);
  t.after(()=>app.close());
  const addr=await app.listen({host:'127.0.0.1',port:0});
  const client=httpRequest(addr+request.url,{method:'POST',headers:{'Content-Type':'application/json'}});
  client.on('error',()=>{});client.end(JSON.stringify({...request.payload,input:'测'.repeat(820)}));
  await running;client.destroy();await cancelled;await tick();
  assert.equal(calls,1);
  assert.equal((await app.inject(request)).statusCode,200);
});
