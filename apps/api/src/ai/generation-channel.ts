import {once} from 'node:events';
import type {FastifyReply,FastifyRequest} from 'fastify';
import {AiError, type CompletionOptions} from './model.js';

/** Keep JSON and SSE operations tied to the same request lifetime. */
export function generationConnection(request:FastifyRequest,reply:FastifyReply) {
  const controller=new AbortController(),raw=reply.raw;
  const disconnect=()=>{if(!raw.writableEnded)controller.abort(new AiError('ai_cancelled'));};
  request.raw.once('aborted',disconnect);raw.once('close',disconnect);
  if(raw.destroyed||request.raw.aborted)disconnect();
  return {signal:controller.signal,close(){
    request.raw.off('aborted',disconnect);raw.off('close',disconnect);
  }};
}

/** One authenticated POST, one dispatch. SSE is negotiated only for callers that ask for it. */
export function generationChannel(request:FastifyRequest,reply:FastifyReply) {
  const streaming=(request.headers.accept??'').split(',').some(value=>value.trim().split(';')[0]==='text/event-stream');
  const controller=generationConnection(request,reply),raw=reply.raw;
  const write=(event:string,value:unknown)=>raw.write('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n');
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  if(streaming&&!controller.signal.aborted){
    reply.hijack();
    for(const [name,value] of Object.entries(reply.getHeaders()))if(value!==undefined)raw.setHeader(name,value);
    raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
    raw.write(': connected\n\n');
    heartbeat=setInterval(()=>{if(!raw.destroyed&&!raw.writableEnded&&!raw.writableNeedDrain)raw.write(': waiting\n\n');},12000);
    heartbeat.unref();
  }
  const options:CompletionOptions={signal:controller.signal};
  function writeDelta(delta:string) {
    controller.signal.throwIfAborted();
    return write('delta',{text:delta});
  }
  async function waitForDrain() {
    controller.signal.throwIfAborted();
    if(raw.writableNeedDrain)await once(raw,'drain',{signal:controller.signal});
  }
  if(streaming)options.onText=async delta=>{if(!writeDelta(delta))await waitForDrain();};
  function send(status:number,body:unknown){
    if(raw.destroyed||raw.writableEnded)return reply;
    if(!streaming||!raw.headersSent)return reply.code(status).send(body);
    write(status<400?'result':'error',status<400?body:{status,body});raw.end();return reply;
  }
  return {options,writeDelta,waitForDrain,signal:controller.signal,send,unexpected:(error:unknown)=>{
    if(!streaming)throw error;
    return send(500,{error:'generation_failed'});
  },close:()=>{clearInterval(heartbeat);controller.close();}};
}

