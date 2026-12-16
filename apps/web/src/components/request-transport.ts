import {createTimedAbortSignal} from './abort-compat.ts';
import {readGeneration,type GenerationRequest} from './generation-transport.ts';

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

export function invalidResponse() {
  return failure('invalid_response', '服务响应格式无效，请重新读取；当前操作未被认定为成功。');
}

// Validate the records used to replace local drafts before announcing success.
// A successful HTTP status by itself cannot establish ownership or saved content.
export function checkProjectReceipt(path:string, data:unknown, body:RequestInit['body']) {
  const target=path.match(/^\/projects\/([^/]+)\/requirements(?:\/(analyze)|\/([^/]+)\/confirm)?$/);
  if(path!=='/projects'&&!target)return;
  if(!data||typeof data!=='object'||typeof body!=='string')throw invalidResponse();
  let sent:Record<string,unknown>;
  try { sent=JSON.parse(body); } catch { throw invalidResponse(); }
  if(!sent||typeof sent!=='object')throw invalidResponse();
  const fields=data as Record<string,unknown>;
  if(!target){
    const project=fields.project as Record<string,unknown>|undefined;
    if(!project||typeof project.id!=='string'||!project.id.trim()||typeof project.name!=='string'||
      project.name!==sent.name||project.description!==(sent.description??'')||typeof project.status!=='string')throw invalidResponse();
    return;
  }
  const [,owner,analysis,confirmation]=target;
  const row=fields.requirement as Record<string,unknown>|undefined;
  if(!row||typeof row.id!=='string'||!row.id.trim()||row.projectId!==owner||
     !Number.isSafeInteger(row.version)||Number(row.version)<1||
     typeof row.content!=='string'||!row.content.trim()||row.status!==(confirmation?'confirmed':'draft'))throw invalidResponse();
  if(confirmation&&(row.id!==confirmation||row.content!==sent.expectedContent))throw invalidResponse();
  if(!confirmation&&!analysis&&row.content!==sent.content)throw invalidResponse();
  if(analysis&&(typeof fields.model!=='string'||!fields.model.trim()))throw invalidResponse();
}

// Keep independent deadlines through body consumption. A lost write response
// cannot tell us if the server committed. Never replay it automatically.
function writeBudget(url:string,streaming:boolean) {
  if (/\/agent\/runs(?:\?|$)/.test(url)) return 11 * 60_000;
  if (streaming || /\/(?:knowledge|test-cases|code-reviews)(?:\/|\?|$)/.test(url)) return 6 * 60_000;
  return 60_000;
}
export async function fetchJsonResponse(url: string, options: GenerationRequest = {}, readTimeoutMs = 15000,
  writeTimeoutMs = writeBudget(url, Boolean(options.onText))) {
  const read = (options.method ?? 'GET').toUpperCase() === 'GET';
  const deadline = createTimedAbortSignal(options.signal ?? undefined, read ? readTimeoutMs : writeTimeoutMs);
  const signal = deadline.signal;
  try {
    let response: Response;
    const {onText,...init}=options;
    try { response = await fetch(url, { ...init, signal }); }
    catch (error) {
      if (signal?.aborted) throw error;
      throw failure('connection_unavailable', '无法连接服务，请检查后端是否启动。');
    }
    if(response.ok && onText && response.headers.get('content-type')?.includes('text/event-stream'))return await readGeneration(response,onText);
    if(response.ok&&new Headers(init.headers).get('Accept')==='text/csv') {
      if(!response.headers.get('content-type')?.startsWith('text/csv'))throw invalidResponse();
      return {response,data:await response.blob()};
    }
    let data: unknown;
    try { data = await response.json(); }
    catch (error) {
      if (signal?.aborted) throw error;
      if (response.ok) throw invalidResponse();
      data = {};
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      if (response.ok) throw invalidResponse();
      data = {};
    }
    return { response, data };
  } catch (error) {
    // Caller cancellation remains distinguishable from our read deadline.
    if (options.signal?.aborted && options.signal.reason?.name !== 'TimeoutError') throw options.signal.reason ?? error;
    if (signal.aborted) throw failure('request_timeout', read
      ? '读取超时，已停止等待，请重新读取。'
      : '请求超时，尚未收到完成回执。请先刷新核对已保存记录和调用情况，再决定是否重试。');
    if (error instanceof TypeError) throw failure('connection_unavailable', '连接中断，请重新核对已保存的记录。');
    throw error;
  } finally {
    deadline.cleanup();
  }
}
