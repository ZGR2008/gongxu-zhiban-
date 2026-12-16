import {combineAbortSignals} from './components/abort-compat';
import {RequestScope} from './components/request-scope';
import { LoadingState } from './components/LoadingState';
import { RequirementTrace } from './components/RequirementTrace';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TestCaseCollection } from './components/ContentView';
import { useEditGuard } from './components/EditGuard';
import {totalsForVersion,type TestCasePage} from './components/test-case-page';
import './components/test-pagination.css';

type Api = <T>(path:string, options?:RequestInit)=>Promise<T>;
type Props = {request:Api;projectId:string;requirements:{id:string;version:number;status:string}[]};
const errorText = (e:unknown) => e instanceof Error ? e.message : '操作失败，请重试。';
const fmt = (s:string) => new Date(s).toLocaleString('zh-CN');
export {CodeReviewWorkspace as CodeReview} from './components/CodeReviewWorkspace';

import {PracticeCaseEditor as CaseEditor,type PracticeCase as Case} from './components/PracticeCaseEditor';
export function Tests({request,projectId,requirements,aiBlockReason}:Props & {aiBlockReason:string|null}){
 const base=`/projects/${encodeURIComponent(projectId)}/test-cases`;
 const [data,setData]=useState<TestCasePage<Case>|null>(null),[error,setError]=useState('');
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[dirtySummary,setDirtySummary]=useState(false);
 const [view,setView]=useState('current'),[pageIndex,setPageIndex]=useState(0),[pageKey,setPageKey]=useState(0),[traceRevision,setTraceRevision]=useState(0);
 const cursors=useRef<(string|null)[]>([null]),read=useRef<AbortController|null>(null),generation=useRef(0),generating=useRef(false),modelRun=useRef(new RequestScope()),currentRun=useRef<AbortController|null>(null);
 const {protect}=useEditGuard();
 const versions=requirements.filter(r=>r.status==='confirmed').sort((a,b)=>b.version-a.version),req=versions[0];
 const source=view==='current'?req:versions.find(row=>row.id===view),sourceId=source?.id;
 const scope=`${projectId}:${sourceId??''}`,latestScope=useRef(scope);latestScope.current=scope;
 const load=useCallback(async(cursor:string|null=null,index=0)=>{
  read.current?.abort();const controller=new AbortController();read.current=controller;const sequence=++generation.current;
  setLoading(true);setError('');
  try{
   if(!sourceId){setData(null);return;}
   const response=await request<TestCasePage<Case>>(`${base}?requirementVersionId=${encodeURIComponent(sourceId)}&limit=50${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{signal:controller.signal});
   if(controller.signal.aborted||latestScope.current!==scope||sequence!==generation.current)return;
   if(!totalsForVersion(response.summary,sourceId)||!response.page||!Array.isArray(response.cases)||response.cases.some(item=>item.requirementVersionId!==sourceId))throw new Error('完整版本统计暂不可用，已保留当前页面；请刷新后核对。');
   setData(response);setDirtySummary(false);setPageIndex(index);setPageKey(sequence);
   cursors.current=index===0?[null]:[...cursors.current.slice(0,index),cursor];
  }catch(e){if(!controller.signal.aborted&&latestScope.current===scope)setError(errorText(e));}
  finally{if(!controller.signal.aborted&&latestScope.current===scope&&sequence===generation.current)setLoading(false);}
 },[base,request,sourceId,scope]);
 useEffect(()=>{void load();return()=>{read.current?.abort();modelRun.current.cancel();currentRun.current?.abort();generating.current=false;};},[load]);
 async function generate(){
  if(aiBlockReason||!req||generating.current||loading)return;generating.current=true;setBusy(true);setError('');
  const ticket=modelRun.current.begin(scope),controller=new AbortController();currentRun.current=controller;
  const current=()=>modelRun.current.accepts(ticket,latestScope.current);
  const combined=combineAbortSignals([ticket.signal,controller.signal]);
  try{
   await request<{cases:Case[]}>(base,{method:'POST',signal:combined.signal,body:JSON.stringify({requirementId:req.id})});
   if(current())await load();
  }catch(e){
   if(current())setError(controller.signal.aborted?'本地等待已取消。请刷新用例与调用回执，核对是否已生成。':errorText(e));
  }finally{combined.cleanup();if(current()){currentRun.current=null;generating.current=false;setBusy(false);}}
 }
 const visible=sourceId?data?.cases.filter(item=>item.requirementVersionId===sourceId)??[]:[];
 const counts=loading||dirtySummary||error?null:totalsForVersion(data?.summary,sourceId);
 function saved(updated:Case){
  if(latestScope.current!==scope||updated.requirementVersionId!==sourceId)return;
  setData(previous=>previous?{...previous,cases:previous.cases.map(c=>c.id===updated.id?updated:c)}:previous);
  setDirtySummary(true); // Do not infer a new global revision from one saved row.
  setTraceRevision(value=>value+1);
 }
 const refresh=()=>protect(()=>void load());
 return <section className="module-page test-center">
  <div className="section-heading compact"><div><h2>从需求出发设计测试</h2><p>AI 用例需人工审核。结果为人工登记，平台不会自动执行代码；单次生成需求最多 20000 字符。</p></div><button type="button" className="button primary" onClick={()=>protect(()=>void generate())} disabled={!!aiBlockReason||loading||busy||!req||sourceId!==req.id}>{busy?'生成中…':'生成测试用例'}</button></div>
  {busy&&<div className="form-actions"><span role="status">正在生成测试用例，尚未收到保存回执。</span><button className="button secondary" type="button" onClick={()=>currentRun.current?.abort()}>取消生成</button></div>}
  {aiBlockReason && <span className="small-tag model-status" role="status">{aiBlockReason}</span>}
  {!req&&<div className="alert error">请先确认需求版本。</div>}
  {error&&<div className="alert error" role="alert">{error}<button type="button" disabled={loading||busy} onClick={refresh}>刷新</button></div>}
  <section className="editor-panel test-register" data-surface="focus">
   <div className="test-version"><label htmlFor="test-requirement-version">测试来源需求版本</label><select id="test-requirement-version" value={view} disabled={loading||busy} onChange={event=>{const value=event.target.value;protect(()=>setView(value));}}><option value="current">当前已确认{req?` · v${req.version}`:'（暂无）'}</option>{versions.map(row=><option key={row.id} value={row.id}>查看历史快照 · v{row.version}</option>)}</select>
   <p className="muted-text">当前统计仅包含{source?`需求 v${source.version}`:'选定版本'}的完整用例。{sourceId!==req?.id?'这是历史需求，旧结果不能证明当前需求已验证。':'旧版本的通过记录不计入本页、项目概览和交付检查。'}</p></div>
   <div className="test-page-toolbar" role="group" aria-label="测试用例分页">
    <span role="status">{counts?`完整版本共 ${counts.total} 条 · 第 ${pageIndex+1} 页 · 本页 ${visible.length} 条`:'完整统计待刷新'}</span>
    <div>{(pageIndex>0||data?.page.nextCursor)&&<><button className="button secondary" type="button" disabled={loading||busy||dirtySummary||!!error||pageIndex===0} onClick={()=>protect(()=>void load(cursors.current[pageIndex-1],pageIndex-1))}>上一页用例</button><button className="button secondary" type="button" disabled={loading||busy||dirtySummary||!!error||!data?.page.nextCursor} onClick={()=>protect(()=>void load(data!.page.nextCursor,pageIndex+1))}>下一页用例</button></>}<button className="button secondary" type="button" disabled={loading||busy||!sourceId} onClick={refresh}>刷新用例与统计</button></div>
   </div>
   {dirtySummary&&<p className="alert" role="status">用例已保存，完整统计待刷新。当前页的其他编辑已保留；刷新后继续分页。</p>}
   {loading&&<LoadingState compact>正在读取选定版本与完整统计，当前页暂不可编辑…</LoadingState>}
   {counts&&<p className="muted-text">统计读取于 {fmt(counts.capturedAt)} · {counts.failed} 条失败，{counts.blocked} 条阻塞。记录完整不代表需求覆盖完整或已验收。</p>}
   <fieldset className="test-page-fields" disabled={loading||busy} aria-busy={loading||busy}>
    <legend className="sr-only">当前页测试用例</legend>
    {sourceId&&data?.summary.requirementVersionId===sourceId&&<TestCaseCollection key={pageKey} items={visible} summary={counts} renderItem={(item,expanded,toggle)=><CaseEditor item={item} expanded={expanded} onToggle={toggle} sourceVersion={source?.version} base={base} request={request} onSaved={saved}/>}/>}
    {!loading&&counts?.total===0&&<p className="muted-text">此需求版本暂无测试用例，其他版本的结果不会自动继承。</p>}
   </fieldset>
  </section>
  {(!loading||data)&&<RequirementTrace compact request={request} projectId={projectId} versionId={sourceId} refreshKey={`${data?.summary.caseRevision??0}:${traceRevision}`}/>}
 </section>;
}
export { DocumentWorkspace as Documents } from './components/DocumentWorkspace';
