import {randomId} from './components/random-id';
import {apiErrorText,executionSummary} from './components/api-errors';
import { LoadingState } from './components/LoadingState';
import { RequestScope } from './components/request-scope';
import { EmbeddingActivity } from './components/EmbeddingActivity';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { RichContent, CopyButton, ModuleGuide } from './components/ContentView';
import { AgentProgress, TaskBoard, SourceCollection } from './components/EvidenceViews';
import { RequirementTrace } from './components/RequirementTrace';
import { LongRequirementPlanning } from './components/LongRequirementPlanning';
import { PlanReview } from './components/PlanReview';
import { PlanMap } from './components/PlanMap';
import { FileDropZone } from './components/FileDropZone';
import {useEditGuard,useUnsavedEdit} from './components/EditGuard';
import {KnowledgeDocumentList,type KnowledgeDocument} from './components/KnowledgeDocumentList';
import {PublicKnowledge} from './components/PublicKnowledge';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
type Document = KnowledgeDocument;
type Hit = { id: string; document_name: string; page: number | null; content: string; distance: number; startOffset?:number|null; endOffset?:number|null; vectorMatch?:boolean; keywordMatch?:boolean };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const date = (value: string) => new Date(value).toLocaleString('zh-CN');

export function Knowledge({ request }: { request: Api }) {
  const {protect}=useEditGuard();
  const uploadPending=useRef<Promise<boolean>|null>(null),fileRead=useRef(0),listScope=useRef(new RequestScope()),loaded=useRef(false),mounted=useRef(true);
  const [selectedFile,setSelectedFile]=useState<Pick<File,'name'|'size'>|null>(null),[readingFile,setReadingFile]=useState(false);
  const operation=useRef<AbortController|null>(null);const [operationKind,setOperationKind]=useState<'index'|'search'|'answer'|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;operation.current?.abort();fileRead.current++;listScope.current.cancel();};},[]);
  async function runRead(kind:'index'|'search'|'answer',work:(signal:AbortSignal)=>Promise<void>){
    if(operation.current||uploadPending.current)return;const controller=new AbortController();operation.current=controller;setOperationKind(kind);setBusy(true);setError('');setNotice('');
    try{await work(controller.signal);}catch(error){if(controller.signal.aborted)setNotice(kind==='answer'?'本次回答等待已取消，迟到结果不会回填。已发出的模型请求仍可能计费。':'本次等待已取消，迟到结果不会回填。索引是否已提交请刷新资料核对。');else setError(errorMessage(error));}
    finally{if(operation.current===controller){operation.current=null;setBusy(false);setOperationKind(null);}}
  }

  const [readOnly,setReadOnly]=useState(false);
  const [docs, setDocs] = useState<Document[]>([]); const [configured, setConfigured] = useState(false); const [pdfAvailable, setPdfAvailable] = useState(false); const [pdfData, setPdfData] = useState(''); const [fileKey, setFileKey] = useState(0);
  const [documentTotal,setDocumentTotal]=useState<number|null>(null),[listLimited,setListLimited]=useState(false);
  const [cataloguePage,setCataloguePage]=useState<{total:number;limit:number;nextCursor:string|null;hasMore:boolean}|null>(null),[catalogueIndex,setCatalogueIndex]=useState(0),[catalogueStale,setCatalogueStale]=useState(false),[listingBusy,setListingBusy]=useState(false);
  const catalogueCursors=useRef<(string|null)[]>([null]);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [name, setName] = useState(''); const [text, setText] = useState(''); const [query, setQuery] = useState(''); const [hits, setHits] = useState<Hit[] | null>(null); const [answer, setAnswer] = useState<string | null>(null); const [answerAsked, setAnswerAsked] = useState(false);
  const [resultQuery,setResultQuery]=useState('');
  const [answerReason,setAnswerReason]=useState<'no_evidence'|'insufficient_evidence'|null>(null);
  const currentDraft=useRef({name,text,pdfData});currentDraft.current={name,text,pdfData};
  const load = useCallback(async (cursor:string|null=null,index=0) => {
    const ticket=listScope.current.begin('knowledge');if(!loaded.current)setLoading(true);setListingBusy(true);setError('');
    try {
      const data=await request<{documents:Document[];totalDocuments:number;listLimited:boolean;embeddingConfigured:boolean;pdfAvailable:boolean;readOnly?:boolean;page:{total:number;limit:number;nextCursor:string|null;hasMore:boolean}}>(`/knowledge?limit=20${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{signal:ticket.signal});
      if(!listScope.current.accepts(ticket,'knowledge'))return;
      if(!data.page||!Number.isSafeInteger(data.page.total)||data.page.total<data.documents.length)throw new Error('知识资料分页信息暂不可用，原有输入与资料已保留；请核对前后端版本后刷新。');
      setDocs(data.documents);setDocumentTotal(data.totalDocuments);setListLimited(data.listLimited);setCataloguePage(data.page);setCatalogueIndex(index);setCatalogueStale(false);catalogueCursors.current=index===0?[null]:[...catalogueCursors.current.slice(0,index),cursor];setReadOnly(data.readOnly===true);setConfigured(data.embeddingConfigured);setPdfAvailable(data.pdfAvailable);loaded.current=true;
    }catch(e){if(listScope.current.accepts(ticket,'knowledge')){setError(errorMessage(e));setCatalogueStale(true);}}
    finally{if(listScope.current.accepts(ticket,'knowledge')){setLoading(false);setListingBusy(false);}}
  },[request]);
  useEffect(() => { void load(); }, [load]);
  function upload():Promise<boolean> {
    if(uploadPending.current)return uploadPending.current;
    if(readOnly){setError('只读预览无法保存，当前输入仍保留。');return Promise.resolve(false);}
    if(operation.current||readingFile){setError('请等待当前操作结束，再保存资料。');return Promise.resolve(false);}
    const snapshot={...currentDraft.current};
    if(!snapshot.name.trim()||snapshot.name.trim().length>160||(!snapshot.pdfData&&!snapshot.text.trim())){setError('请填写文档名称（不超过160字符）和有效内容后保存。');return Promise.resolve(false);}
    setBusy(true);setError('');setNotice('');
    const promise=(async()=>{try {
      const result=await request<{chunks:number}>(snapshot.pdfData?'/knowledge/pdf':'/knowledge/text',{method:'POST',body:JSON.stringify(snapshot.pdfData?{name:snapshot.name.trim(),data:snapshot.pdfData}:{name:snapshot.name.trim(),text:snapshot.text})});
      if(!mounted.current)return true;
      const current=currentDraft.current,unchanged=current.name===snapshot.name&&current.text===snapshot.text&&current.pdfData===snapshot.pdfData;
      if(unchanged){setName('');setText('');setPdfData('');setSelectedFile(null);setFileKey(k=>k+1);}
      setNotice(`文档已保存并分成 ${result.chunks} 个文本片段，等待建立向量索引。${unchanged?'':'提交后的新编辑仍保留在下方，尚未保存。'}`);
      // Refreshing the list is a read, not a second upload; a failed read must
      // never undo the confirmed save or erase edits made during the request.
      await load();return true;
    }catch(e){setError(errorMessage(e));return false;}finally{setBusy(false);uploadPending.current=null;}})();
    uploadPending.current=promise;return promise;
  }
  useUnsavedEdit('knowledge-upload',{label:'尚未保存的知识资料',dirty:!!(name.trim()||text.trim()||pdfData),save:upload});
  async function indexDocument(id:string) { if(listingBusy||catalogueStale)return;await runRead('index',async signal=>{const result=await request<{chunks:number}>(`/knowledge/${encodeURIComponent(id)}/index`,{method:'POST',signal});if(signal.aborted)return;await load(catalogueCursors.current[catalogueIndex],catalogueIndex);setNotice(`向量索引已建立，共 ${result.chunks} 个片段。`);}); }
  async function search(event:FormEvent) {event.preventDefault();const submitted=query.trim();await runRead('search',async signal=>{setHits(null);setAnswer(null);setAnswerAsked(false);setAnswerReason(null);const result=await request<{hits:Hit[]}>('/knowledge/search',{method:'POST',body:JSON.stringify({query:submitted}),signal});if(!signal.aborted){setHits(result.hits);setResultQuery(submitted);}});}
  async function ask(){const submitted=query.trim();if(!submitted)return;await runRead('answer',async signal=>{setHits(null);setAnswer(null);setAnswerAsked(false);setAnswerReason(null);const result=await request<{answer:string|null;sources:Hit[];candidates?:Hit[];reason?:'no_evidence'|'insufficient_evidence'|null}>('/knowledge/answer',{method:'POST',body:JSON.stringify({query:submitted}),signal});if(!signal.aborted){setAnswer(result.answer);setAnswerAsked(true);setAnswerReason(result.reason??null);setHits(result.reason==='insufficient_evidence'?result.candidates??[]:result.sources);setResultQuery(submitted);}});}
  async function readFile(file?: File) {
    if(!file||uploadPending.current)return;
    const serial=++fileRead.current,isPdf=/\.pdf$/i.test(file.name);setError('');setReadingFile(false);
    if(!isPdf&&!/\.(txt|md)$/i.test(file.name)){setError('请选择 PDF、TXT 或 Markdown 文件。');return;}
    if(isPdf&&readOnly){setError('只读预览未启用 PDF 解析。原有内容已保留。');return;}
    if(isPdf&&!pdfAvailable){setError('PDF 解析器不可用，请检查服务端配置；仍可上传文本资料。');return;}
    if(file.size>(isPdf?3_000_000:800_000)){setError(isPdf?'PDF 文件不能超过 3 MB（3000000 字节）。':'文本文件过大，请使用不超过 800 KB 的文件。');return;}
    if(file.name.length>160){setError('文件名称不能超过160字符，请重命名后选择。');return;}
    setReadingFile(true);
    try{
      const content=isPdf?await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result.split(',')[1]||''):reject(new Error());reader.onerror=()=>reject(new Error());reader.readAsDataURL(file);}):await file.text();
      if(serial!==fileRead.current)return;
      if(!content.trim()){setError('文件为空，原有草稿已保留。');return;}
      if(!isPdf&&content.length>200000){setError('文档不能超过 200000 字符，原有草稿已保留。');return;}
      protect(()=>{if(serial!==fileRead.current)return;setName(file.name);setText(isPdf?'':content);setPdfData(isPdf?content:'');setSelectedFile({name:file.name,size:file.size});setNotice('文件已读取到编辑区，保存后才会导入知识库。');});
    }catch{if(serial===fileRead.current)setError('读取文件失败，原有草稿已保留，请重试。');}
    finally{if(serial===fileRead.current)setReadingFile(false);}
  }
  return <section className="module-page knowledge-page"><div className="detail-heading"><div><h2>资料管理与知识检索</h2><p>公共教学资料与个人上传清楚分开，通过真实语义检索查看原始片段与来源。</p></div><span className="status-pill">{loading ? '检查中' : configured ? '向量服务已配置' : '向量服务未配置'}</span></div><PublicKnowledge request={request}/>
    {!loading&&<button type="button" className="button secondary knowledge-jump" onClick={()=>document.getElementById('knowledge-query')?.focus()}>跳到知识检索</button>}
    {error && <div className="alert error" role="alert">{error}<button type="button" onClick={() => void load()}>重新检查</button></div>}{notice && <div className="alert success" role="status">{notice}</div>}
    <EmbeddingActivity request={request} active={busy}/>{operationKind&&<div className="form-actions"><span role="status" className="muted-text">{operationKind==='answer'?'正在检索资料或等待模型回答，向量记录只表示检索阶段。':'正在等待向量服务，排队与重试状态见上方记录。'}</span><button type="button" className="button secondary" onClick={()=>operation.current?.abort()}>{operationKind==='answer'?'取消回答等待':'取消检索或索引'}</button></div>}{loading ? <LoadingState>正在读取知识库…</LoadingState> : <div className="module-grid"><div><form className="editor-panel" onSubmit={event=>{event.preventDefault();void upload();}}><div className="panel-heading"><div><h3>添加个人知识资料</h3><p>支持 PDF、TXT、Markdown 或粘贴文本。扫描件暂不支持 OCR。</p></div></div><FileDropZone key={fileKey} id="knowledge-file" selectedFile={selectedFile} disabled={busy} onFile={file=>void readFile(file)}/>{readingFile&&<LoadingState compact>正在读取所选文件，原有草稿保持不变…</LoadingState>}<p className="muted-text">{readOnly ? '只读预览可查看文本，无法上传或解析 PDF' : pdfAvailable ? 'PDF 文本解析器可用' : 'PDF 解析器不可用，仍可保存文本资料'}。</p><details className="muted-text upload-boundaries"><summary>上传大小与分块边界</summary><p>PDF 最多 3 MB（3000000 字节）、80 页，提取文本最多 200000 字符；文本文件最多 800 KB，粘贴及读取的文本最多 200000 字符。每份资料最多 250 个分块，分块数还受段落边界与重叠影响。超限时整份拒绝，请按章节完整拆分后分别上传，保留末尾内容。</p></details><label htmlFor="knowledge-name">文档名称</label><input id="knowledge-name" value={name} onChange={e => setName(e.target.value)} required maxLength={160} placeholder="例如：软件需求分析指南"/>{pdfData ? <p className="muted-text">已选择 PDF；提交后将在服务端提取文本并分块。</p> : <><label htmlFor="knowledge-content">文档内容</label><textarea id="knowledge-content" rows={8} value={text} onChange={e => setText(e.target.value)} required maxLength={200000} placeholder="在这里粘贴文本内容…"/></>}<div className="form-actions"><span className="muted-text">{pdfData ? 'PDF 文件已就绪' : `${text.length} / 200000 字符`}</span><button className="button secondary" type="submit" disabled={readOnly || busy || readingFile || !name.trim() || (!pdfData && !text.trim())}>{busy ? '处理中…' : '保存并分块'}</button></div></form><KnowledgeDocumentList documents={docs} configured={configured} busy={busy} total={documentTotal} limited={listLimited} refresh={()=>void load()} index={id=>void indexDocument(id)} pagination={{index:catalogueIndex,loading:listingBusy,stale:catalogueStale,next:Boolean(cataloguePage?.nextCursor),previous:()=>void load(catalogueCursors.current[catalogueIndex-1],catalogueIndex-1),following:()=>void load(cataloguePage!.nextCursor,catalogueIndex+1)}}/></div><div><form className="editor-panel" data-surface="focus" onSubmit={search}><div className="panel-heading"><div><h3>知识检索</h3><p>输入问题、函数名或错误码，按语义和关键词查找原文片段。</p></div></div><label className="sr-only" htmlFor="knowledge-query">检索问题</label><textarea id="knowledge-query" value={query} onChange={e => setQuery(e.target.value)} maxLength={4000} rows={4} required placeholder="输入你要查找的工程问题…"/><div className="form-actions"><button className="button secondary" type="button" onClick={() => void ask()} disabled={busy || !configured || !query.trim()}>知识增强回答</button><button className="button primary" type="submit" disabled={busy || !configured || !query.trim()}>{busy ? '处理中…' : '检索知识'}</button></div></form>{answerAsked && <section className="editor-panel"><h3>{answerReason==='insufficient_evidence'?'资料缺口说明':'知识增强回答'}</h3>{answerReason && <p className="small-tag" role="status">{answerReason==='insufficient_evidence'?'资料不足（模型判断）':'未检索到相关资料'}</p>}<p className="query-origin">本次回答问题：{resultQuery}</p><RichContent value={answer ?? '未找到足够相关的资料，无法给出基于知识库的回答。'}/>{answer && <CopyButton value={answer}/>}<p className="muted-text">{answerReason==='insufficient_evidence'?'这是一条模型提出的资料缺口说明，尚非经验证的答案；请人工核对并补充适用资料后再提问。':'引用仅表明来源存在，请人工核对原文是否支持结论。'}</p></section>}{!hits && !answerAsked && !busy && <ModuleGuide kind="knowledge"/>}{hits && <section className="editor-panel"><h3>{answerReason==='insufficient_evidence'?'待核对的候选资料':'检索来源'}</h3>{answerReason==='insufficient_evidence'&&<p className="muted-text">这些片段由检索召回，未用作答案引用；可展开原文核对相关性与缺失信息。</p>}<p className="query-origin">本次检索问题：{resultQuery}</p>{query.trim()!==resultQuery&&<p className="muted-text">输入已修改；这里仍是上次已提交问题的结果，请重新检索或提问。</p>}{hits.length ? <SourceCollection hits={hits}/> : <p className="muted-text no-match" role="status">没有匹配的原文片段。可缩短问题，保留函数名或错误码，或检查资料是否已建立索引。</p>}</section>}</div></div>}
  </section>;
}

type Requirement = { id:string; version:number; status:string; content?:unknown };
type TaskPlan = {key:string;stage:string;title:string;description:string;deliverable:string;dependsOn:string[];citations:string[]};
type Run = {id:string;requirementVersionId:string;status:string;plan:{tasks:TaskPlan[]} | null;errorCode:string|null;createdAt:string;heartbeatAt?:string|null;deadlineAt?:string|null;requestKey?:string|null;humanReview?:{reviewedAt:string;note:string;warningCount:number;scope:string}|null};
type Tool = {id:string;toolName:string;status:string;inputSummary:string;outputSummary:string};
type Step = {id:string;stage:string;status:string;outputSummary:string;tools:Tool[]};
type RunDetail = {run:Run; steps:Step[]};
type Task = {id:string;title:string;stage:string;description:string;deliverable:string;status:string;dependsOn:string[];requirementVersionId?:string};
const statuses: Record<string,string> = {running:'运行中',succeeded:'成功',failed:'失败',skipped:'已跳过',awaiting_review:'待审核',confirmed:'已确认',pending:'待开始',todo:'待开始',doing:'进行中',review:'待审核',done:'已完成',blocked:'阻塞'};
const stages: Record<string,string> = {knowledge_search:'知识检索',plan_1:'计划生成（第 1 次）',plan_2:'计划生成（第 2 次）',validate_1:'计划校验（第 1 次）',validate_2:'计划校验（第 2 次）',validate_plan:'计划校验'};
export function Agent({ request, projectId, requirements, onRefreshProject, aiBlockReason }: {aiBlockReason:string|null;request:Api;projectId:string;requirements:Requirement[];onRefreshProject:()=>void}) {
  const editGuard=useEditGuard();
  const [runs,setRuns] = useState<Run[]>([]); const [selected,setSelected] = useState<RunDetail | null>(null); const [tasks,setTasks] = useState<Task[]>([]);
  const planningRequest=useRef<AbortController|null>(null);
  const mounted=useRef(true);
  const [planning,setPlanning] = useState(false);
  const [cancelling,setCancelling]=useState(false);const cancelPending=useRef(false),requestKey=useRef<string|null>(null);
  const [reviewed,setReviewed]=useState(false);
  const [reviewNote,setReviewNote]=useState('');
  const runSelection=useRef(new RequestScope()),historyScope=useRef(new RequestScope());const working=useRef(false);
  const selectedRunId=useRef<string|null>(null),selectionEpoch=useRef(0);
  const [pendingRun,setPendingRun]=useState<string|null>(null);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;requestKey.current=null;planningRequest.current?.abort();
      runSelection.current.cancel();historyScope.current.cancel();selectionEpoch.current++;
    };
  },[]);
  const chooseRun=useCallback((id:string|null)=>{selectionEpoch.current++;selectedRunId.current=id;runSelection.current.cancel();setSelected(null);setPendingRun(id);setReviewed(false);setReviewNote('');},[]);
  const [loading,setLoading] = useState(true); const [busy,setBusy] = useState(false); const [error,setError] = useState(''); const [notice,setNotice] = useState('');
  useUnsavedEdit(`plan-review:${projectId}`,{label:'计划审核备注（需主动确认计划）',manualOnly:true,dirty:Boolean(reviewNote.trim()&&selected?.run.status==='awaiting_review'),save:async()=>{setError('审核备注在主动确认采用计划时保存。请留在此页完成审核；离开保护不会代你确认计划。');return false;}});
  const base = `/projects/${encodeURIComponent(projectId)}`; const latestConfirmed = [...requirements].filter(r => r.status === 'confirmed').sort((a,b)=>b.version-a.version)[0];
  const [taskVersion,setTaskVersion]=useState('current');
  const [taskOutdated,setTaskOutdated]=useState(false);
  const visibleTaskVersion=taskVersion==='current'?latestConfirmed?.id:taskVersion;
  const visibleTasks=taskVersion==='all'?tasks:tasks.filter(task=>Boolean(visibleTaskVersion)&&task.requirementVersionId===visibleTaskVersion);
  const readRun=useCallback(async(id:string)=>{
    const ticket=runSelection.current.begin(id);
    try{const next=await request<RunDetail>(`${base}/agent/runs/${encodeURIComponent(id)}`,{signal:ticket.signal});
      if(runSelection.current.accepts(ticket,selectedRunId.current??undefined)&&next.run.id===id)setSelected(next);
    }catch(error){if(runSelection.current.accepts(ticket,selectedRunId.current??undefined))setError(errorMessage(error));}
    finally{if(runSelection.current.accepts(ticket,selectedRunId.current??undefined))setPendingRun(null);}
  },[base,request]);
  const refresh = useCallback(async () => {
    if(!mounted.current)return;
    const ticket=historyScope.current.begin(base),epoch=selectionEpoch.current;setLoading(true);setError('');
    try{const [history,taskData]=await Promise.all([request<{runs:Run[]}>(`${base}/agent/runs`,{signal:ticket.signal}),request<{tasks:Task[]}>(`${base}/tasks`,{signal:ticket.signal})]);
      if(!historyScope.current.accepts(ticket,base))return;setRuns(history.runs);setTasks(taskData.tasks);
      if(epoch!==selectionEpoch.current)return;
      const id=selectedRunId.current??history.runs[0]?.id;
      if(id){if(!selectedRunId.current)chooseRun(id);await readRun(id);}else chooseRun(null);
    }catch(error){if(historyScope.current.accepts(ticket,base))setError(errorMessage(error));}
    finally{if(historyScope.current.accepts(ticket,base))setLoading(false);}
  },[base,request,chooseRun,readRun]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!planning && selected?.run.status !== 'running') return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      try {
        const key=requestKey.current;
        if(planning&&key){
          const {progress}=await request<{progress:RunDetail|null}>(`${base}/agent/progress/${key}`,{signal:controller.signal});
          if(!active||!progress||requestKey.current!==key||progress.run.requestKey!==key)return;
          if(!selectedRunId.current)chooseRun(progress.run.id);
          if(selectedRunId.current===progress.run.id){setSelected(progress);setPendingRun(null);}
          setRuns(rows=>[progress.run,...rows.filter(r=>r.id!==progress.run.id)]);
        }else if(!planning&&selectedRunId.current)await readRun(selectedRunId.current);
      } catch (error) { if (active) setError(errorMessage(error)); }
      finally { if (active) timer = setTimeout(() => void poll(), 1500); }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [planning, selected?.run.id, selected?.run.status, base, request,chooseRun,readRun]);
  function selectRun(id:string) {if(id===selectedRunId.current&&selected){void readRun(id);return;}editGuard.protect(()=>{chooseRun(id);setError('');void readRun(id);});}
  async function start() {
    if(aiBlockReason||!latestConfirmed||working.current||!mounted.current)return;
    const controller=new AbortController();
    working.current=true;planningRequest.current=controller;requestKey.current=randomId();
    chooseRun(null);setBusy(true);setPlanning(true);setError('');setNotice('');
    try {
      const result=await request<RunDetail>(`${base}/agent/runs`,{
        method:'POST',signal:controller.signal,body:JSON.stringify({requirementId:latestConfirmed.id,requestKey:requestKey.current})
      });
      if(!mounted.current)return;
      // Invalidate outstanding progress responses before reading the terminal snapshot.
      requestKey.current=null;
      if(!selectedRunId.current)chooseRun(result.run.id);
      await refresh();
      if(mounted.current&&result.run.status==='awaiting_review')setNotice('规划已生成，请审阅任务及实际工具记录。');
    } catch(e) {
      if(!mounted.current)return;
      requestKey.current=null;
      await refresh();
      if(!mounted.current)return;
      if((e as {code?:string}).code==='agent_cancelled')setNotice('运行已取消，已完成步骤保留。重新规划会创建新运行。');
      else if(controller.signal.aborted)setNotice('已停止等待。请刷新运行记录核对服务端状态，仍在运行时可再次请求取消。');
      else setError(errorMessage(e));
    } finally {
      planningRequest.current=null;working.current=false;
      if(mounted.current){setBusy(false);setPlanning(false);}
    }
  }
  async function cancelRun(){if(!selected||selected.run.status!=='running'||cancelPending.current)return;cancelPending.current=true;setCancelling(true);setError('');runSelection.current.cancel();try{await request(`${base}/agent/runs/${selected.run.id}/cancel`,{method:'POST'});if(!mounted.current)return;requestKey.current=null;await refresh();setNotice('运行已取消，已完成步骤保留。取消不承诺撤销供应商计费。');}catch(error){setError(errorMessage(error));}finally{cancelPending.current=false;setCancelling(false);}}
  async function updateTask(id:string,status:string) { if(working.current||taskOutdated)return;working.current=true;setBusy(true); setError(''); try { await request(`${base}/tasks/${encodeURIComponent(id)}`, {method:'PATCH',body:JSON.stringify({status})}); setTasks(prev=>prev.map(task=>task.id===id?{...task,status}:task)); } catch(e) { if((e as {code?:string}).code==='task_requirement_outdated')setTaskOutdated(true);else setError(errorMessage(e)); } finally { working.current=false;setBusy(false); } }
  async function confirm() { if (!selected||selected.run.id!==selectedRunId.current||!reviewed||working.current) return;working.current=true; setBusy(true); setError(''); setNotice(''); try { await request(`${base}/agent/runs/${encodeURIComponent(selected.run.id)}/confirm`,{method:'POST',body:JSON.stringify({acknowledged:true,note:reviewNote})}); await refresh(); setNotice('计划已确认，任务和人工审核记录已保存。'); } catch(e) { setError(errorMessage(e)); } finally { working.current=false;setBusy(false); } }
  return <section className="module-page module-page--agent">
    <div className="section-heading compact"><div><h2>规划任务与核对依据</h2><p>使用已确认的需求，检索知识并生成任务计划。所有步骤和工具调用来自实际运行。</p></div><div className="form-actions">{selected?.run.status==='running'&&<button type="button" className="button secondary" disabled={cancelling} onClick={()=>void cancelRun()}>{cancelling?'正在取消…':'取消本次运行'}</button>}<button type="button" className={selected?.run.status==='awaiting_review'?'button secondary':'button primary'} onClick={() => editGuard.protect(()=>void start())} disabled={!!aiBlockReason || busy || cancelling || taskOutdated || !latestConfirmed || runs.some(run=>run.status==='running')}>{busy ? '执行中…' : selected?.run.status==='failed'?'重新规划当前需求':'开始规划'}</button></div></div>
    {aiBlockReason && <span className="small-tag model-status" role="status">{aiBlockReason}</span>}
    {selected?.run.status==='running'&&<p className="agent-recovery-note" role="status">最近活动：{selected.run.heartbeatAt?date(selected.run.heartbeatAt):'待读取'}。单次运行最多 10 分钟；失去心跳后，刷新会将运行标记为中断，不会自动重试模型。</p>}
    {selected?.run.status==='failed'&&<p className="agent-recovery-note" role="status">{apiErrorText(selected.run.errorCode||'agent_execution_failed')}重新规划由你主动触发，创建新运行，原记录保留。</p>}
    {planning&&!selected&&<div className="agent-recovery-note" role="status">正在等待本次请求的运行记录。 <button type="button" className="button secondary" onClick={()=>planningRequest.current?.abort()}>取消本次运行</button></div>}
    {selected?.run.status==='running'&&<div className="agent-recovery-note" role="status">已记录 {selected.steps.length} 个步骤、{selected.steps.reduce((n,s)=>n+s.tools.length,0)} 次工具调用。当前步骤：{selected.steps.filter(s=>s.status==='running').map(s=>stages[s.stage]??s.stage).join('、')||'等待下一条执行记录'}。</div>}
    {!latestConfirmed && <div className="alert error">请先在需求分析页面确认一个需求版本。</div>}
    <EmbeddingActivity request={request} active={planning}/>
    {error && <div className="alert error" role="alert">{error}<button type="button" onClick={() => void refresh()}>刷新记录</button></div>}
    {taskOutdated&&<div className="alert error" role="alert">已确认需求发生变化，这次任务状态没有保存。旧看板已暂停编辑，请重新读取项目需求再核对。<button type="button" onClick={onRefreshProject}>重新读取项目需求</button></div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {latestConfirmed&&<LongRequirementPlanning aiBlockReason={aiBlockReason} key={latestConfirmed.id} request={request} projectId={projectId} versionId={latestConfirmed.id} versionNumber={latestConfirmed.version} sourceLength={typeof latestConfirmed.content==='string'?latestConfirmed.content.length:0} onAdopt={()=>void refresh()}/>}
    {!loading && selected && <AgentProgress run={selected.run} steps={selected.steps}/>}
    {loading ? <LoadingState>正在读取运行记录…</LoadingState> : <>
      <div className="agent-audit-grid">
        <section className="editor-panel"><div className="panel-heading"><div><h3>运行记录</h3><p>选择记录查看执行过程与结果。</p></div><button type="button" className="button secondary" disabled={busy||cancelling} onClick={()=>void refresh()}>刷新运行记录</button></div>
          {runs.length ? <ul className="module-list">{runs.map(run => <li key={run.id}><button type="button" className="run-link" aria-pressed={selected?.run.id === run.id} data-status={run.status} disabled={busy||cancelling} onClick={() => void selectRun(run.id)}><strong>{date(run.createdAt)}</strong><small>{run.id.slice(0,8)} · {statuses[run.status] || run.status}</small></button></li>)}</ul> : <p className="muted-text">还没有运行记录。先确认需求，再开始规划。</p>}
        </section>
        {selected ? <section className="editor-panel" data-surface="focus"><div className="panel-heading"><div><h3>执行过程</h3><p>状态：{statuses[selected.run.status] || selected.run.status}</p></div></div>
          {selected.steps.length ? <div className="steps-list">{selected.steps.map(step => <article key={step.id} data-status={step.status}><strong>{stages[step.stage] || step.stage} · {statuses[step.status] || step.status}</strong><p>{executionSummary(step.outputSummary,step.status)}</p>{step.tools.map(tool => <details key={tool.id}><summary>工具：{stages[tool.toolName] || tool.toolName} · {statuses[tool.status] || tool.status}</summary><pre>输入：{tool.inputSummary}{'\n'}输出：{executionSummary(tool.outputSummary,tool.status)}</pre></details>)}</article>)}</div> : <p className="muted-text">暂无步骤记录。</p>}
        </section> : pendingRun?<LoadingState>正在读取所选运行…</LoadingState>:selectedRunId.current?<div className="state-block">运行读取失败，请刷新记录重试。</div>:<ModuleGuide kind="agent"/>}
      </div>
      {selected?.run.plan && <details className="editor-panel agent-plan-panel" key={`${selected.run.id}-${selected.run.status}`} open={selected.run.status !== 'confirmed'}>
        <summary><span><h3>{selected.run.status === 'confirmed' ? '已确认计划' : '待审阅计划'}</h3><span>{selected.run.plan.tasks.length} 项任务 · 核对任务、依赖及来源后再确认</span></span></summary>
        <PlanMap tasks={selected.run.plan.tasks} key={selected.run.id}/>
        <PlanReview plan={selected.run.plan as Parameters<typeof PlanReview>[0]['plan']} outputs={selected.steps.flatMap(step=>step.tools.map(tool=>tool.outputSummary))}/>
        {selected.run.status==='awaiting_review'&&<><label htmlFor="plan-review-note">人工审核备注（可选）</label><textarea id="plan-review-note" rows={3} maxLength={2000} value={reviewNote} disabled={busy} onChange={e=>setReviewNote(e.target.value)} placeholder="记录已核对的缺项、验收条件、引用依据或仍需处理的问题"/><label className="plan-review-check"><input type="checkbox" checked={reviewed} disabled={busy} onChange={e=>setReviewed(e.target.checked)}/>我已核对缺项、验收方法及知识原文；确认只创建任务，不代表需求已验证。模型条目关联仍需逐项审核。</label></>}
        {selected.run.status==='confirmed'&&<div className="plan-audit-note">{selected.run.humanReview?<><strong>人工审核记录 · {date(selected.run.humanReview.reviewedAt)}</strong><p>{selected.run.humanReview.note||'未填写补充备注'}</p><p>确认时有 {selected.run.humanReview.warningCount} 项规则提示。审核仅确认采用此计划，不等于执行或验证完成。</p></>:<p>此历史计划没有可追溯的人工审核记录，不补造审核时间或结论。</p>}</div>}
        {selected.run.status === 'awaiting_review' && <div className="form-actions"><button type="button" className="button primary" onClick={() => void confirm()} disabled={busy || taskOutdated || !reviewed}>确认计划并创建任务</button></div>}
      </details>}
      <RequirementTrace compact request={request} projectId={projectId} versionId={latestConfirmed?.id} refreshKey={selected?.run.status}/>
      <section className="editor-panel confirmed-task-panel"><div className="panel-heading"><div><h3>已确认的项目任务</h3><p>{taskVersion==='current'?'当前已确认需求的任务，状态由人工维护。':'历史任务仅供核对，不计入当前需求进度。'}</p></div><label>任务来源版本<select aria-label="任务来源需求版本" value={taskVersion} onChange={event=>setTaskVersion(event.target.value)}><option value="current">当前需求 V{latestConfirmed?.version??'—'}</option>{requirements.filter(row=>row.status==='confirmed'&&row.id!==latestConfirmed?.id).map(row=><option value={row.id} key={row.id}>历史需求 V{row.version}（只读）</option>)}<option value="all">全部任务（只读，含来源待核对）</option></select></label></div><TaskBoard tasks={visibleTasks} busy={busy||taskOutdated||taskVersion!=='current'} onChange={(id,status)=>void updateTask(id,status)}/></section>
    </>}
  </section>;
}
export {GrowthWorkspace as Growth} from './components/GrowthWorkspace';
