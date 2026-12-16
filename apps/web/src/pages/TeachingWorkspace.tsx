import {randomId} from '../components/random-id';
import { SnapshotComparison } from '../components/SnapshotComparison';
import { LoadingState } from '../components/LoadingState';
import {useTextGeneration,GenerationPreview} from '../components/TextGeneration';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {useEditGuard,useUnsavedEdit} from '../components/EditGuard';
import {RequestScope} from '../components/request-scope';
import {materialSourceLabel,executionRecordLabel} from '../components/material-source';
import './teaching.css';
import {SubmissionFilters,useTeacherSubmissions} from './TeacherSubmissions';
import {AdminSessionActions} from '../components/AccountSecurity';
import {AssignmentEditor} from './AssignmentEditor';
import {AssignmentChange,ClassProgress,LeaveClass} from './AssignmentProgress';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Row=Record<string,any>;
export type TeachingRole='student'|'teacher'|'admin';
export const roleLabels={student:'学生',teacher:'教师',admin:'管理员'};
const stateName:Record<string,string>={working:'进行中 · 尚未提交',submitted:'已提交 · 等待教师',returned:'已退回 · 请修改',accepted:'教师已验收',draft:'草稿',published:'已发布'};
const errorText=(e:unknown)=>e instanceof Error?e.message:'操作失败，当前输入已保留。';
const body=(value:unknown)=>({method:'POST',body:JSON.stringify(value)});

/** Shared snapshot-safe form. Navigation saves a server draft, never publishes or submits implicitly. */
function DraftForm({id,title,fields,submit,label='保存草稿',initial={}}:{id:string;title:string;fields:{key:string;label:string;long?:boolean;max?:number}[];submit:(value:Record<string,string>)=>Promise<void>;label?:string;initial?:Record<string,string>}){
 const [value,setValue]=useState(initial),[saved,setSaved]=useState(initial),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const current=useRef(value),pending=useRef<Promise<boolean>|null>(null),mounted=useRef(true);current.current=value;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const save=()=>{if(pending.current)return pending.current;const snapshot={...current.current};
  if(fields.some(f=>!snapshot[f.key]?.trim())){setError('请填写各项内容后保存。');return Promise.resolve(false);}
  setBusy(true);setError('');const operation=(async()=>{try{await submit(snapshot);if(mounted.current)setSaved(snapshot);return true;}catch(e){if(mounted.current)setError(errorText(e));return false;}finally{if(mounted.current)setBusy(false);pending.current=null;}})();pending.current=operation;return operation;};
 useUnsavedEdit(id,{label:title,dirty:JSON.stringify(value)!==JSON.stringify(saved),save});
 return <form className="teaching-form" onSubmit={e=>{e.preventDefault();void save();}}><h3>{title}</h3>{fields.map(f=><label key={f.key}>{f.label}{f.long?<textarea disabled={busy} aria-label={f.label} rows={5} maxLength={f.max??5000} value={value[f.key]??''} onChange={e=>setValue(v=>({...v,[f.key]:e.target.value}))}/>:<input disabled={busy} aria-label={f.label} maxLength={f.max??120} value={value[f.key]??''} onChange={e=>setValue(v=>({...v,[f.key]:e.target.value}))}/>}</label>)}{error&&<p role="alert" className="alert error">{error}</p>}<button className="button secondary" disabled={busy}>{busy?'正在保存…':label}</button>{JSON.stringify(value)===JSON.stringify(saved)&&Object.keys(saved).length>0&&<span className="teaching-saved" role="status">草稿已保存；新增输入仍需再保存</span>}</form>;
}
export default function TeachingWorkspace({request,role,navigate}:{request:Api;role:TeachingRole;navigate:(path:string)=>void}){
 const {protect}=useEditGuard(),scope=useRef(new RequestScope()),detailScope=useRef(new RequestScope()),alive=useRef(true),mutation=useRef(false);
 const [data,setData]=useState<{classes:Row[];assignments:Row[];submissions:Row[]}>({classes:[],assignments:[],submissions:[]}),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [classId,setClassId]=useState(''),[members,setMembers]=useState<Row[]>([]),[selected,setSelected]=useState<Row|null>(null),[preview,setPreview]=useState<Row|null>(null),[claimId,setClaimId]=useState('');
 const memberScope=useRef(new RequestScope());
 const [readingMembers,setReadingMembers]=useState(false);
 function chooseClass(id:string) {
  memberScope.current.cancel();
  setReadingMembers(false);setMembers([]);setClassId(id);setNotice('');setError('');
 }
 async function readMembers(){
  if(!classId||mutation.current)return;
  const ticket=memberScope.current.begin(classId);
  setReadingMembers(true);setMembers([]);setError('');setNotice('');
  try{
   const result=await request<{members:Row[]}>(`/teaching/classes/${classId}/members`,{signal:ticket.signal});
   if(memberScope.current.accepts(ticket,classId)){
    setMembers(result.members);setNotice(result.members.length?'成员目录已读取':'本班暂无成员。');
   }
  }catch(e){if(memberScope.current.accepts(ticket,classId))setError(errorText(e));}
  finally{if(memberScope.current.accepts(ticket,classId))setReadingMembers(false);}
 }
 const teacherList=useTeacherSubmissions(request,role==='teacher');
 const [initialRead,setInitialRead]=useState(true);
 useEffect(()=>{
  if(!loading && (role!=='teacher'||!teacherList.loading))setInitialRead(false);
 },[loading,role,teacherList.loading]);
 const [joinCode,setJoinCode]=useState(''),[share,setShare]=useState(false),[allowAi,setAllowAi]=useState(false),[note,setNote]=useState(''),[decisionNote,setDecisionNote]=useState(''),[reviewed,setReviewed]=useState(false),[aiConsent,setAiConsent]=useState(false);
 const [detailId,setDetailId]=useState(''),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState('');
 const feedbackGeneration=useTextGeneration(detailId);
 const detailOwner=useRef(''),detailHeading=useRef<HTMLHeadingElement>(null),detailOpener=useRef<HTMLButtonElement>(null);
 const submitKey=useRef(randomId()),aiKey=useRef(randomId());
 const composer=useRef<HTMLDetailsElement>(null);const [editingId,setEditingId]=useState<string|null>(null),[editorEpoch,setEditorEpoch]=useState(0);
 const [reviewChecks,setReviewChecks]=useState({requirements:false,tests:false,versions:false}),[exceptionReason,setExceptionReason]=useState('');
 const load=useCallback(async()=>{if(!alive.current)return;const ticket=scope.current.begin(role);setLoading(true);setError('');try{
  if(role==='admin')return;
  const [c,a,s]=await Promise.all([request<{classes:Row[]}>('/teaching/classes',{signal:ticket.signal}),request<{assignments:Row[]}>('/teaching/assignments',{signal:ticket.signal}),role==='student'?request<{submissions:Row[]}>('/teaching/submissions?role=student',{signal:ticket.signal}):Promise.resolve({submissions:[]})]);
  if(scope.current.accepts(ticket,role))setData({classes:c.classes,assignments:a.assignments,submissions:s.submissions});
 }catch(e){if(scope.current.accepts(ticket,role)){setData({classes:[],assignments:[],submissions:[]});setSelected(null);memberScope.current.cancel();setReadingMembers(false);setMembers([]);setError(errorText(e));}}finally{if(scope.current.accepts(ticket,role))setLoading(false);}},[request,role]);
 useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;scope.current.cancel();detailScope.current.cancel();memberScope.current.cancel();};},[load]);
 async function act(work:()=>Promise<void>,success='操作已保存'){if(mutation.current)return;mutation.current=true;setBusy(true);setError('');setNotice('');try{await work();if(alive.current){setNotice(success);teacherList.refresh();await load();}}catch(e){if(alive.current)setError(errorText(e));}finally{mutation.current=false;if(alive.current)setBusy(false);}}
 function revealDetail() {
  const heading = detailHeading.current;
  if (!heading) return;
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
 }
 useEffect(() => { if (detailId) revealDetail(); }, [detailId]);
 async function show(id:string, keepDraft=false) {
  if (!alive.current || (keepDraft && detailOwner.current !== id)) return;
  const ticket = detailScope.current.begin(id);
  if (!keepDraft) {
   detailOwner.current=id; setDetailId(id); setSelected(null); setPreview(null); setNote('');
   setDecisionNote(''); setReviewed(false); setReviewChecks({requirements:false,tests:false,versions:false});
   setExceptionReason(''); setAiConsent(false); aiKey.current=randomId();
  }
  setDetailLoading(true); setDetailError('');
  try {
   const d = await request<Row>(`/teaching/submissions/${id}?role=${role==='teacher'?'teacher':'student'}`, {signal:ticket.signal});
   if (detailScope.current.accepts(ticket,detailOwner.current)) setSelected(d);
  } catch(e) { if(detailScope.current.accepts(ticket,detailOwner.current)){setSelected(null);setDetailError(errorText(e));} }
  finally { if(detailScope.current.accepts(ticket,detailOwner.current)) setDetailLoading(false); }
 }
 function closeDetail() {
  protect(() => {
   detailScope.current.cancel(); detailOwner.current=''; setDetailId(''); setSelected(null);
   setDecisionNote(''); setExceptionReason('');
   if (detailOpener.current?.isConnected) detailOpener.current.focus();
  });
 }
 useUnsavedEdit('teaching-join',{label:'尚未提交的班级邀请码',manualOnly:true,dirty:!!joinCode,save:async()=>false});
 useUnsavedEdit('teaching-decision',{manualOnly:true,label:'未发布的验收或退回说明',dirty:!!decisionNote||!!exceptionReason,save:async()=>{setError('验收是明确的人工决策。请留在此页完成验收/退回，或选择放弃，不能在导航时自动验收。');return false;}});
 useUnsavedEdit('teaching-submission',{manualOnly:true,label:'尚未提交的成果说明',dirty:!!note,save:async()=>{setError('提交会向教师共享固定快照，请留在此页核对后明确提交；导航不会自动共享。');return false;}});
 if(role==='admin')return <Administration request={request}/>;
 if(initialRead)return <LoadingState>正在读取班级、任务与提交记录…</LoadingState>;
 const ownClasses=data.classes.filter(c=>role==='teacher'?c.isTeacher:!c.isTeacher),assignments=data.assignments.filter(a=>role==='teacher'?a.isTeacher:!a.isTeacher);
 const rows=role==='teacher'?teacherList.result?.submissions??[]:data.submissions;
 const pending=role==='teacher'?teacherList.result?.pendingTotal:assignments.filter(a=>!a.claim_id||['working','returned'].includes(a.claim_state)).length;
 const classComposer = <details ref={composer} className="teaching-section class-composer"><summary>{role==='teacher'?'班级与任务发布':'加入班级'}</summary>{role==='student'?<form onSubmit={e=>{e.preventDefault();void act(async()=>{await request('/teaching/join',body({code:joinCode.trim()}));setJoinCode('');},'已加入班级');}}><label>教师提供的班级邀请码<input disabled={busy} value={joinCode} onChange={e=>setJoinCode(e.target.value)} autoComplete="off" maxLength={24}/></label><button className="button secondary" disabled={busy||!joinCode}>加入班级</button></form>:<>
   <div className="composer-controls"><DraftForm id="teaching-class" title="创建班级" fields={[{key:'name',label:'班级名称'}]} label="创建班级" submit={async value=>{await request('/teaching/classes',body(value));await load();}}/>
   <div className="composer-select"><label htmlFor="teaching-class-select">选择本人班级</label><select id="teaching-class-select" value={classId} disabled={busy} onChange={e=>{const id=e.currentTarget.value;protect(()=>{chooseClass(id);setEditingId(null);});}}><option value="">请选择</option>{ownClasses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div></div>
   {classId&&<><p>邀请码：<code>{ownClasses.find(c=>c.id===classId)?.joinCode}</code> · 请只提供给本班学生。</p><AssignmentEditor key={`${classId}-${editingId??'new'}-${editorEpoch}`} request={request} classId={classId} assignmentId={editingId} onSaved={load}/>
    <button className="button secondary" onClick={()=>protect(()=>{setEditingId(null);setEditorEpoch(v=>v+1);})}>新建另一项任务</button><ClassProgress key={classId} request={request} classId={classId}/>

    <button className="button secondary" disabled={busy||readingMembers} onClick={()=>void readMembers()}>{readingMembers?'正在读取成员…':'管理本班成员'}</button>{members.map(m=><div className="teaching-row" key={m.id}><span>{m.name} · {m.active?'在班':'已撤销'}</span><button className="button secondary" disabled={busy} onClick={()=>void act(async()=>{await request(`/teaching/classes/${classId}/members`,{method:'PATCH',body:JSON.stringify({studentId:m.id,active:!m.active,expectedRevision:m.revision})});setMembers([]);})}>{m.active?'撤销班级访问':'恢复班级访问'}</button></div>)}
   </>}
  </>}</details>;
 const taskCatalogue = <section className="teaching-section task-catalogue" data-surface={role==='student' && !detailId && !preview?'focus':undefined}><h3>{role==='teacher'?'任务发布目录':'我的班级任务'}</h3>{!loading&&!assignments.length&&<p className="muted-text">暂无任务。{role==='teacher'?'先创建班级并保存任务草稿。':'加入班级后可看到教师已发布的任务。'}</p>}{assignments.map(a=><article key={a.id} className="teaching-task"><div><small>{a.class_name}</small><h4>{a.title}</h4>{a.suggested_due_at&&<p>建议截止 <time dateTime={a.suggested_due_at}>{new Date(a.suggested_due_at).toLocaleString('zh-CN')}</time> · 到期后仍可提交</p>}<span className="status-pill" data-state={role==='teacher'?a.state:(a.claim_state??'unclaimed')}>{stateName[role==='teacher'?a.state:a.claim_state]??'未领取'}</span></div><details><summary>任务要求与验收依据</summary><p className="teaching-pre">{a.brief}</p><p className="teaching-pre">验收依据：{a.rubric}</p></details><div className="teaching-actions">{role==='teacher'?<><button className="button secondary" disabled={busy} onClick={()=>protect(()=>{chooseClass(a.class_id);setEditingId(a.id);composer.current?.setAttribute('open','');composer.current?.scrollIntoView({block:'start'});})}>编辑或修订任务</button>{a.draft_version&&<button className="button secondary" disabled={busy} onClick={()=>protect(()=>void act(async()=>{await request(`/teaching/assignments/${a.id}/publish`,body({expectedRevision:a.revision,confirmed:true}));if(alive.current){chooseClass(a.class_id);setEditingId(a.id);setEditorEpoch(v=>v+1);}},'任务版本已由教师确认发布'))}>确认并发布任务</button>}</>:!a.claim_id?<button className="button secondary" disabled={busy} onClick={()=>void act(async()=>{await request(`/teaching/assignments/${a.id}/claim`,body({}));},'任务已领取；私有项目和需求草稿已创建')}>领取并创建私有项目</button>:<><button className="button secondary" onClick={()=>navigate(`/projects/${a.project_id}`)}>打开项目与追踪</button>{['working','returned'].includes(a.claim_state)&&<button className="button secondary" disabled={busy} onClick={()=>protect(()=>void act(async()=>{const p=await request<Row>(`/teaching/claims/${a.claim_id}/preview`);if(alive.current){detailScope.current.cancel();detailOwner.current='';setDetailId('');setPreview(p);setClaimId(a.claim_id);setSelected(null);setShare(false);setAllowAi(false);submitKey.current=randomId();}},'提交预览已读取，尚未共享'))}>核对成果并提交</button>}</>}</div>{role==='student'&&a.update_available&&<AssignmentChange key={`${a.claim_id}-${a.claim_revision}`} request={request} assignment={a} onSaved={load}/>}</article>)}</section>;
 const submissionQueue = <section className="teaching-section submission-queue" data-surface={role==='teacher'?'focus':undefined}>
   <h3>{role==='teacher'?'学生已提交的成果':'我的提交与反馈'}</h3>
   {role==='teacher'&&<SubmissionFilters list={teacherList}/>}
   {!rows.length&&!loading&&(role!=='teacher'||(!teacherList.loading&&!teacherList.error))&&<p>{role==='teacher'?'当前筛选下没有提交。':'暂无提交记录。'}</p>}
   <div className="teaching-table-wrap"><table className="submission-list teaching-records"><thead><tr>
    {['任务 / 学生','提交版本','状态','操作'].map(label=><th key={label} scope="col">{label}</th>)}
   </tr></thead><tbody>{rows.map(s=><tr key={s.id}>
    <td data-label="任务 / 学生">{s.title}<small>{s.student_name} · {s.class_name}</small></td>
    <td data-label="提交版本">第 {s.number} 次{s.latest?' · 最新':' · 历史'}</td>
    <td data-label="状态">{s.decision?s.decision==='accept'?'本次教师已验收':'本次已退回':s.latest?stateName[s.state]:'历史提交'}</td>
    <td><button type="button" className="button secondary" disabled={loading||busy} aria-expanded={detailId===s.id}
     aria-controls={detailId===s.id?'submission-detail':undefined} onClick={event=>{
      const opener=event.currentTarget;
      if(detailId===s.id) {revealDetail();return;}
      protect(()=>{detailOpener.current=opener;void show(s.id);});
     }}>查看快照与反馈</button></td>
   </tr>)}</tbody></table></div>
  </section>;
 return <section className="teaching-workspace" data-role={role} aria-label={`${roleLabels[role]}教学工作台`}>
  <div className="teaching-heading"><div><h2>{role==='teacher'?'学生成果评阅':'班级任务与提交'}</h2><p>{role==='teacher'?'仅查看授权班级的提交快照。学生草稿、知识库和其他项目保持私有。':'领取任务后得到自己的私有项目。先核对需求和证据，再主动提交给教师。'}</p></div><div className="teaching-heading-actions">{role==='teacher'&&<button className="button secondary" onClick={()=>{const target=composer.current;if(target){target.open=true;target.querySelector('summary')?.focus();target.scrollIntoView({block:'start'});}}}>班级与任务发布</button>}<button className="button secondary" onClick={()=>protect(()=>{teacherList.refresh();void load();})}>刷新状态</button></div></div>
  <div className="teaching-next" role="status"><strong>{loading||pending==null?'正在读取待办数…':`${pending} 项待处理`}</strong><span>{role==='teacher'?'先核对提交快照与缺口，再发布反馈或作出决定。':'下一步：领取任务，或根据退回意见修订项目并重新提交。'}</span></div>
  {error&&<p role="alert" className="alert error">{error} · 当前输入保留，可刷新核对。</p>}{notice&&<p role="status" className="alert success">{notice}</p>}
  {role==='teacher' && submissionQueue}
  {role==='student' && classComposer}{role==='student'&&ownClasses.map(c=><LeaveClass key={c.id} request={request} entry={c} onSaved={load}/>)}
  {role==='student' && taskCatalogue}
  {preview&&<section className="teaching-section teaching-review" data-surface={role==='student'?'focus':undefined}><h3>提交预览 · 需求 v{preview.snapshot.requirement.version}</h3><p>将共享当前已确认版本的需求、任务、测试及文档固定快照。不会共享其他项目、私人知识资料或代码草稿。</p><GapList gaps={preview.snapshot.gaps}/><Snapshot snapshot={preview.snapshot}/><label>提交说明<textarea disabled={busy} aria-label="提交说明" value={note} onChange={e=>setNote(e.target.value)} rows={3} maxLength={5000}/></label><label className="teaching-check"><input disabled={busy} type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/>我已核对快照和缺口，同意提交给本班教师</label><label className="teaching-check"><input disabled={busy} type="checkbox" checked={allowAi} onChange={e=>setAllowAi(e.target.checked)}/>另外同意教师将此快照发送给平台配置的外部模型，辅助起草反馈（可不选）</label><button className="button primary" disabled={busy||!share||note.trim().length<3} onClick={()=>void act(async()=>{await request(`/teaching/claims/${claimId}/submit`,body({expectedRevision:preview.claimRevision,fingerprint:preview.fingerprint,requestKey:submitKey.current,note,shareSnapshot:true,allowAiReview:allowAi}));if(alive.current){setNote('');setPreview(null);}},'固定快照已提交，教师可查看本次内容')}>确认共享并提交</button></section>}
  {role==='student' && submissionQueue}
  {detailId&&<section id="submission-detail" className="teaching-section teaching-review" data-surface={role==='student' && !preview?'focus':undefined} aria-labelledby="submission-detail-heading">
   <div className="submission-detail-heading">
    <h3 id="submission-detail-heading" tabIndex={-1} ref={detailHeading}>提交快照与反馈{selected&&<> · 第 {selected.submission.number} 次提交 · {selected.submission.student_name}</>}</h3>
    <button type="button" className="button secondary" disabled={busy} onClick={closeDetail}>关闭详情</button>
   </div>
   {detailLoading&&<LoadingState compact>正在读取本次提交的快照与反馈…</LoadingState>}
   {detailError&&<p className="alert error" role="alert">{detailError}<button type="button" onClick={()=>void show(detailId,true)}>重试读取</button></p>}
   {selected&&<><p className="teaching-pre">{selected.submission.student_note}</p><GapList gaps={selected.submission.snapshot.gaps}/><Snapshot snapshot={selected.submission.snapshot}/><SnapshotComparison key={selected.submission.id} request={request} id={selected.submission.id} role={role}/>{selected.decision&&<p className="alert success">教师决定：{selected.decision.decision==='accept'?'验收':'退回'}。{selected.decision.note}{selected.decision.exception_reason&&<span> · 保留缺口的例外理由：{selected.decision.exception_reason}</span>}</p>}
   <h4>反馈记录</h4>{!selected.feedback.length&&<p className="muted-text">暂无教师反馈。</p>}{selected.feedback.map((f:Row)=><article className="teaching-feedback" key={f.id}><span>{f.origin==='ai_assisted'?'AI 辅助草稿 · 未经运行验证':'人工反馈'} · {f.published_at?'教师已确认发布':f.generation_state==='draft'?'仅教师可见':f.generation_state==='cancelled'?'生成已取消，未发布':'生成未完成或结果不确定，不会自动重试'}</span><p className="teaching-pre">{f.content}</p>{role==='teacher'&&!f.published_at&&f.generation_state==='draft'&&<details><summary>修改这条反馈草稿</summary><DraftForm key={`${f.id}-${f.revision}`} id={`edit-feedback-${f.id}`} title="修订反馈草稿" fields={[{key:'content',label:'修订后的反馈内容',long:true}]} initial={{content:f.content}} submit={async value=>{await request(`/teaching/feedback/${f.id}`,{method:'PATCH',body:JSON.stringify({...value,expectedRevision:f.revision})});await show(selected.submission.id,true);}}/></details>}{role==='teacher'&&!f.published_at&&f.generation_state==='draft'&&<button className="button secondary" disabled={busy} onClick={()=>protect(()=>void act(async()=>{await request(`/teaching/feedback/${f.id}/publish`,body({expectedRevision:f.revision,content:f.content,teacherConfirmed:true}));await show(selected.submission.id,true);},'反馈已由教师确认发布'))}>我已核对内容，确认发布</button>}</article>)}
   {role==='teacher'&&<><DraftForm key={selected.submission.id} id={`feedback-${selected.submission.id}`} title="起草教师反馈" fields={[{key:'content',label:'指出依据、缺口与下一步',long:true}]} submit={async value=>{await request(`/teaching/submissions/${selected.submission.id}/feedback`,body(value));await show(selected.submission.id,true);}}/>
    <details><summary>AI 辅助点评（需学生授权和教师复核）</summary><p>只发送本次提交快照。不会执行代码，AI 建议不能替代教师决定。外部请求可能收费，未配置或超出完整上下文边界会明确拒绝。</p>{selected.submission.allow_ai_review?<><label className="teaching-check"><input type="checkbox" checked={aiConsent} onChange={e=>setAiConsent(e.target.checked)}/>确认向已配置模型发送快照并承担本次调用费用</label><button className="button secondary" disabled={busy||!aiConsent} onClick={()=>void act(async()=>{const result=await feedbackGeneration.run<Row>(request,`/teaching/submissions/${selected.submission.id}/feedback-ai`,body({requestKey:aiKey.current,acknowledgeExternalCall:true}));if(result.feedback.generation_state&&result.feedback.generation_state!=='draft')throw new Error('该次请求尚未完成或结果不确定，已阻止重复调用。请刷新核对草稿状态。');await show(selected.submission.id,true);},'AI 草稿已保存，核对后才能发布')}>请求 AI 点评草稿</button><GenerationPreview generation={feedbackGeneration}/></>:<p>学生未授权将此快照发送至外部模型，请人工反馈。</p>}</details>
    {!selected.decision&&<div className="teaching-decision"><fieldset><legend>教师评阅检查项</legend>{([['requirements','已核对需求完整性与原文'],['tests','已核对测试依据、执行来源与缺口'],['versions','已核对任务、需求及提交版本一致性']] as const).map(([key,label])=><label className="teaching-check" key={key}><input type="checkbox" disabled={busy} checked={reviewChecks[key]} onChange={e=>setReviewChecks(v=>({...v,[key]:e.target.checked}))}/>{label}</label>)}</fieldset>{selected.submission.snapshot.gaps.length>0&&<label>仍有缺口时的例外验收理由<textarea aria-label="例外验收理由" value={exceptionReason} maxLength={5000} disabled={busy} onChange={e=>setExceptionReason(e.target.value)}/><small>若选择验收，至少10字说明范围与后续处理；缺口和测试状态继续保留。</small></label>}<label>本次验收或退回的理由<textarea disabled={busy} aria-label="本次验收或退回的理由" value={decisionNote} onChange={e=>setDecisionNote(e.target.value)} rows={3} maxLength={5000}/></label><label className="teaching-check"><input disabled={busy} type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>已核对提交版本、实际缺口与证据；验收不会自动将测试改为通过</label><div className="teaching-actions">{(['return','accept'] as const).map(d=><button key={d} className={`button ${d==='accept'?'primary':'secondary'}`} disabled={busy||!reviewed||decisionNote.trim().length<3||(d==='accept'&&(!Object.values(reviewChecks).every(Boolean)||(selected.submission.snapshot.gaps.length>0&&exceptionReason.trim().length<10)))} onClick={()=>void act(async()=>{await request(`/teaching/submissions/${selected.submission.id}/decision`,body({expectedRevision:selected.submission.claim_revision,decision:d,note:decisionNote,reviewedEvidence:true,reviewChecks,exceptionReason}));setDecisionNote('');setExceptionReason('');await show(selected.submission.id,true);},d==='accept'?'教师验收决定已登记，测试状态未改变':'已退回，学生可修改并重新提交')}>{d==='accept'?'确认验收本次提交':'退回并要求修改'}</button>)}</div></div>}
   </>}
   </>}
  </section>}
 {role==='teacher' && <>{taskCatalogue}{classComposer}</>}
 </section>;
}
function GapList({gaps}:{gaps:Row[]}){return <div className="teaching-gaps"><h4>当前缺口与下一步</h4>{gaps.length?<ul>{gaps.map(g=><li key={g.code}><strong>{g.count} · {g.message}</strong><span>{g.next}</span></li>)}</ul>:<p>记录中未发现上述结构缺口，仍需人工核对证据是否支持结论。</p>}</div>;}
function Snapshot({snapshot:s}:{snapshot:Row}){return <details className="teaching-snapshot"><summary>核对原始快照：{s.tasks.length} 项任务 / {s.cases.length} 项测试 / {s.documents.length} 份文档</summary><p>{s.evidenceKind}</p><p>教师核对的是提交时固定快照，原项目后续修改不会改变这里。私人知识资料原文未共享，不能仅凭引用标识推断依据充分。</p><SubmissionTrace snapshot={s}/><h4>需求 v{s.requirement.version}</h4><p className="teaching-pre">{s.requirement.content}</p>{s.tasks.map((t:Row)=><div key={t.id}><h4>{t.title}</h4><p>{t.description}</p><p>验收方法：{t.deliverable}</p></div>)}{s.cases.map((t:Row)=><div key={t.id}><h4>{t.title} · {executionRecordLabel(t.result)}</h4><p className="muted-text">{materialSourceLabel(t.model_name)}</p><p>{t.steps}</p><p>预期：{t.expected}</p><p>实际说明：{t.execution_note||'未登记'}</p></div>)}{s.documents.map((d:Row)=><details key={d.id}><summary>{d.type} · 修订 {d.revision}</summary><p className="teaching-pre">{d.content}</p></details>)}</details>;}
const auditActions:Record<string,string> = {
 password_changed:'本人修改密码',admin_password_reset_issued:'管理员发放重置码',password_reset_completed:'完成密码重置',admin_sessions_revoked:'管理员结束会话',account_reauthentication_failed:'账号操作复核未通过',
 account_controls_changed:'更新账号设置', role_changed:'调整账号角色', membership_changed:'调整班级成员',
 class_created:'创建班级', class_joined:'加入班级', submission_created:'提交成果', submission_accept:'验收成果', submission_return:'退回成果',
 feedback_drafted:'起草反馈', feedback_draft_edited:'修订反馈', feedback_teacher_confirmed:'确认发布反馈', feedback_ai_requested:'请求辅助点评',
};
function Administration({request}:{request:Api}){
 const [rows,setRows]=useState<Row[]>([]),[events,setEvents]=useState<Row[]|null>(null),[readingAudit,setReadingAudit]=useState(false),[query,setQuery]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState<Row|null>(null),[reason,setReason]=useState(''),[limit,setLimit]=useState(''),[notice,setNotice]=useState('');
 const scope=useRef(new RequestScope()),pending=useRef(false),alive=useRef(true);const {protect}=useEditGuard();
 const [directoryReady,setDirectoryReady]=useState(false),[initialRead,setInitialRead]=useState(true);
 const [auditError,setAuditError]=useState('');
 const auditScope=useRef(new RequestScope());
 const load=useCallback(async(q='')=>{const ticket=scope.current.begin('admin');setBusy(true);setDirectoryReady(false);setNotice('');setError('');try{const d=await request<{accounts:Row[];hasMore:boolean}>(`/teaching/admin/accounts?query=${encodeURIComponent(q)}`,{signal:ticket.signal});if(scope.current.accepts(ticket,'admin')){setRows(d.accounts);setSelected(null);setReason('');setDirectoryReady(true);setNotice(d.hasMore?'仅显示前 50 个匹配账号，可用完整邮箱或账号 ID 精确查找。':'');}}catch(e){if(scope.current.accepts(ticket,'admin')){setRows([]);setSelected(null);setError(errorText(e));}}finally{if(scope.current.accepts(ticket,'admin')){setBusy(false);setInitialRead(false);}}},[request]);
 useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;scope.current.cancel();auditScope.current.cancel();};},[load]);
 useUnsavedEdit('admin-change',{manualOnly:true,label:'尚未提交的权限调整理由',dirty:!!selected&&(!!reason||limit!==(selected.monthly_call_limit?.toString()??'')),save:async()=>{setError('权限调整必须明确提交；不会在离开页面时自动授权。');return false;}});
 async function change(path:string,method:string,data:unknown){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await request(path,{method,body:JSON.stringify(data)});if(alive.current){setReason('');setSelected(null);await load(query);setNotice('授权变更已保存，并记录操作日志。');}}catch(e){if(alive.current)setError(errorText(e));}finally{pending.current=false;if(alive.current)setBusy(false);}}
 async function readAudit() {
  if (readingAudit) return;
  const ticket=auditScope.current.begin('audit');
  setReadingAudit(true);setAuditError('');setEvents(null);
  try { const result=await request<{events:Row[]}>('/teaching/admin/audit',{signal:ticket.signal}); if(auditScope.current.accepts(ticket,'audit'))setEvents(result.events); }
  catch(e) {if(auditScope.current.accepts(ticket,'audit'))setAuditError(errorText(e));}
  finally {if(auditScope.current.accepts(ticket,'audit'))setReadingAudit(false);}
 }
 if(initialRead)return <LoadingState>正在读取账号目录…</LoadingState>;
 return <section className="teaching-workspace admin-workspace" aria-label="账号与审计"><section className="teaching-section admin-directory" aria-busy={busy}><h2>账号目录</h2><p>管理账号授权和模型派发尝试额度；不读取私人项目、作业正文或知识资料。首次管理员须由平台负责人另行授权，系统不会自动提权。</p>{error&&<p className="alert error" role="alert">{error}</p>}<div className="admin-overview" role="status">
  {directoryReady?<><span>本次读取 <strong>{rows.length}</strong> 个账号</span>
    <span>可用 <strong>{rows.filter(row=>!row.disabled).length}</strong></span>
    <span>已禁用 <strong>{rows.filter(row=>row.disabled).length}</strong></span>
    <span>已授权教师 <strong>{rows.filter(row=>row.grants.some((g:Row)=>g.active&&g.role==='teacher')).length}</strong></span>
    <span>已授权管理员 <strong>{rows.filter(row=>row.grants.some((g:Row)=>g.active&&g.role==='admin')).length}</strong></span>
  </>:busy?'正在查询账号…':'账号目录暂不可用'}
  {notice&&<span className="admin-status-note">{notice}</span>}
 </div><form onSubmit={(e:FormEvent)=>{e.preventDefault();protect(()=>void load(query));}}><label>完整邮箱或账号 ID<input placeholder="输入完整邮箱或账号 ID" value={query} onChange={e=>setQuery(e.target.value)} maxLength={254}/></label><button className="button secondary" disabled={busy}>查找账号</button></form>{directoryReady&&!rows.length&&<p className="muted-text" role="status">没有匹配的账号。请核对完整邮箱或账号 ID，清空后可重新查看目录。</p>}{directoryReady&&!!rows.length&&<div className="teaching-table-wrap"><table className="teaching-records"><thead><tr>{['账号','授权角色','状态 / 月额度','操作'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id}><td data-label="账号"><div><strong>{r.name}</strong><small>{r.email}</small></div></td><td data-label="授权角色"><span className="role-pills"><span className="role-pill">学生</span>{r.grants.filter((g:Row)=>g.active).map((g:Row)=><span className="role-pill role-pill--elevated" key={g.role}>{roleLabels[g.role as TeachingRole]}</span>)}</span></td><td data-label="状态 / 月额度"><div><span className={`account-state ${r.disabled?'is-disabled':'is-active'}`}>{r.disabled?'已禁用':'可用'}</span><small>月额度：{r.monthly_call_limit??'未设限'}</small></div></td><td><button className="button secondary" disabled={busy} aria-label={'调整授权 · '+r.name} onClick={()=>protect(()=>{setSelected(r);setLimit(r.monthly_call_limit?.toString()??'');setReason('');})}>调整授权</button></td></tr>)}</tbody></table></div>}</section>
 {selected&&<div className="teaching-section admin-editor"><h3>调整 {selected.name}</h3><AdminSessionActions key={selected.id} target={{id:selected.id,name:selected.name}} request={request}/><label>调整理由<textarea disabled={busy} aria-label="调整理由" value={reason} onChange={e=>setReason(e.target.value)} maxLength={5000}/></label><label>每 UTC 月模型派发次数上限（留空不设限）<input disabled={busy} type="number" min="0" max="100000" value={limit} onChange={e=>setLimit(e.target.value)}/></label><p className="muted-text admin-quota-note">统计派发预留次数，失败和结果不确定也计入；不是金额预算或提供方账单。</p><div className="teaching-actions"><button className="button primary" disabled={busy||reason.trim().length<3} onClick={()=>void change(`/teaching/admin/accounts/${selected.id}`,'PATCH',{disabled:selected.disabled,monthlyCallLimit:limit===''?null:Number(limit),expectedRevision:selected.revision,reason})}>保存调用额度</button><button className={`button secondary${selected.disabled?'':' danger-subtle'}`} disabled={busy||reason.trim().length<3} onClick={()=>void change(`/teaching/admin/accounts/${selected.id}`,'PATCH',{disabled:!selected.disabled,monthlyCallLimit:selected.monthly_call_limit,expectedRevision:selected.revision,reason})}>{selected.disabled?'恢复账号':'禁用账号'}</button>{(['teacher','admin'] as const).map(role=>{const grant=selected.grants.find((g:Row)=>g.role===role);return <button key={role} className="button secondary" disabled={busy||reason.trim().length<3} onClick={()=>void change(`/teaching/admin/accounts/${selected.id}/roles`,'PUT',{role,active:!grant?.active,expectedRevision:grant?.revision??0,reason})}>{grant?.active?'撤销':'授予'}{roleLabels[role]}角色</button>;})}</div></div>}
 <details className="teaching-section admin-audit"><summary>操作审计（不含作业正文或凭据）</summary>
  <button type="button" className="button secondary" disabled={readingAudit} onClick={()=>void readAudit()}>{readingAudit?'正在读取…':'读取最近 100 条'}</button>
  {auditError&&<p role="alert" className="alert error">{auditError}</p>}
  {events&&(!events.length?<p className="muted-text" role="status">暂无操作审计记录。</p>:
   <ul aria-label="最近操作审计">{events.map(e=><li key={e.id}><strong>{auditActions[e.action]??'其他账号或教学操作'}</strong>
    <time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString('zh-CN')}</time><span>目标 <code>{e.target_id||'未记录'}</code></span></li>)}</ul>)}
 </details></section>;
}

function SubmissionTrace({snapshot:s}:{snapshot:Row}){return <details><summary>逐条核对需求与任务—测试关联（{s.items.length} 个原文条目）</summary><p>关联的建议/确认状态和人工执行记录分开呈现；存在关联不是验收结论。</p><div className="teaching-table-wrap"><table><thead><tr><th>需求原文与位置</th><th>任务与用例</th><th>关联来源 / 人工复核</th></tr></thead><tbody>{s.items.map((item:Row)=>{const chains=s.chains.filter((c:Row)=>c.item_id===item.id),links=s.links.filter((l:Row)=>l.item_id===item.id);return <tr key={item.id}><td><small>{item.key} · [{item.start}, {item.end}) UTF-16</small><p className="teaching-pre">{item.text}</p></td><td>{chains.length?chains.map((c:Row)=>{const t=s.tasks.find((t:Row)=>t.id===c.task_id),test=s.cases.find((t:Row)=>t.id===c.case_id);return <p key={c.id}>{t?.title??'任务未找到'} → {test?.title??'用例未找到'}<small>关联修订 {c.case_revision} / 用例修订 {test?.revision??'未知'} · {test?.revision===c.case_revision?'修订一致，仍需核对证据':'关联已失效'}</small><small>人工登记：{test?.result??'无记录'} · {test?.execution_note||'尚无执行说明'}</small></p>}):'尚无完整任务—测试配对'}</td><td>{links.map((l:Row)=><p key={l.id}>{l.origin==='model'?'模型建议':l.origin==='human'?'人工建立':l.origin} · {l.status==='confirmed'?'已人工确认关联':l.status==='rejected'?'已否决':'待人工确认'}<small>{l.review_note||'无复核说明'}</small></p>)}{chains.map((c:Row)=><p key={c.id}>配对审核：{c.status==='confirmed'?'人工已确认':c.status==='rejected'?'已否决':'待确认'}<small>{c.review_note||'无复核说明'}</small></p>)}{!links.length&&!chains.length&&'未登记关联'}</td></tr>})}</tbody></table></div></details>;}
