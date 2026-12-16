import test from 'node:test';
import assert from 'node:assert/strict';
import {combineAbortSignals,createTimedAbortSignal} from '../apps/web/src/components/abort-compat.ts';
import {randomId} from '../apps/web/src/components/random-id.ts';
import {fetchJsonResponse} from '../apps/web/src/components/request-transport.ts';

test('legacy APIs absent: cancellation, timeout, and cleanup remain distinct', async () => {
  const any=AbortSignal.any, timeout=AbortSignal.timeout;
  AbortSignal.any=undefined; AbortSignal.timeout=undefined;
  try {
    const parent=new AbortController(), combined=combineAbortSignals([parent.signal]);
    parent.abort(new DOMException('cancelled','AbortError'));
    assert.equal(combined.signal.reason.name,'AbortError'); combined.cleanup();
    const timed=createTimedAbortSignal(undefined,5);
    await new Promise(resolve=>setTimeout(resolve,15));
    assert.equal(timed.signal.reason.name,'TimeoutError'); timed.cleanup();
    const cleared=createTimedAbortSignal(undefined,5); cleared.cleanup();
    await new Promise(resolve=>setTimeout(resolve,15)); assert.equal(cleared.signal.aborted,false);
    const original=globalThis.fetch;
    globalThis.fetch=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    try {
      await assert.rejects(fetchJsonResponse('/health',{},5),{code:'request_timeout'});
      const cancel=new AbortController();const pending=fetchJsonResponse('/health',{signal:cancel.signal},500);
      cancel.abort(new DOMException('cancelled','AbortError'));
      await assert.rejects(pending,{name:'AbortError'});
    } finally {globalThis.fetch=original;}
    const uuid=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');
    Object.defineProperty(globalThis.crypto,'randomUUID',{value:undefined,configurable:true});
    try { assert.match(randomId(),/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); }
    finally {if(uuid)Object.defineProperty(globalThis.crypto,'randomUUID',uuid);else delete globalThis.crypto.randomUUID;}
  } finally {AbortSignal.any=any;AbortSignal.timeout=timeout;}
});
