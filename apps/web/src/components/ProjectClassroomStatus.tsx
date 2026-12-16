import {createTimedAbortSignal} from './abort-compat';
import {useCallback,useEffect,useRef,useState} from 'react';
import {RequestScope} from './request-scope';
import {UiIcon} from './UiIcon';
import './workflow-extras.css';

type Classroom = {
  className:string;
  taskTitle:string;
  suggestedDueAt:string|null;
  state:'working'|'submitted'|'returned'|'accepted';
  change:'unsubmitted'|'same'|'changed'|'unavailable';
  lastSubmission:{number:number;submittedAt:string}|null;
};
const states = {working:'尚未提交',submitted:'已提交 · 等待教师',returned:'已退回',accepted:'教师已验收'};
const changes = {
  unsubmitted:'尚无提交快照',
  changed:'自上次提交后有新改动',
  same:'当前提交范围内的已保存内容与上次快照一致',
  unavailable:'暂时无法核对与上次快照的差异',
};
function stamp(value:string) {
  const date=new Date(value);
  return date.toLocaleString('zh-CN',{
    year:date.getFullYear()===new Date().getFullYear()?undefined:'numeric',
    month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',
  });
}
const eventName = 'gongxu:project-evidence-saved';

export function notifyProjectEvidenceSaved(projectId:string) {
  window.dispatchEvent(new CustomEvent(eventName,{detail:projectId}));
}

type Snapshot={id:string;status:Classroom|null;failed:boolean};
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;

/** Start the association read alongside project detail. A stale reply must never
 * be shown in a different project's header, including on A → B → A switches. */
export function useProjectClassroom(request:Api, projectId:string|undefined, path:string) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [reading,setReading]=useState(false);
  const reads=useRef(new RequestScope());
  const load=useCallback(async()=>{
    if(!projectId)return;
    const ticket=reads.current.begin(projectId);
    setReading(true);
    const deadline=createTimedAbortSignal(ticket.signal,12000);
    try {
      const result=await request<{classroom:Classroom|null}>(`/projects/${encodeURIComponent(projectId)}/classroom-status`,{
        signal:deadline.signal,
      });
      if(reads.current.accepts(ticket,projectId))setSnapshot({id:projectId,status:result.classroom,failed:false});
    } catch {
      if(reads.current.accepts(ticket,projectId))setSnapshot({id:projectId,status:null,failed:true});
    } finally {
      deadline.cleanup();
      if(reads.current.accepts(ticket,projectId))setReading(false);
    }
  },[request,projectId]);
  useEffect(()=>{
    setSnapshot(old=>old?.id===projectId?old:null);
    if(!projectId)return;
    void load();
    let refresh:ReturnType<typeof setTimeout>|undefined;
    const saved=(event:Event)=>{
      if((event as CustomEvent<string>).detail!==projectId)return;
      clearTimeout(refresh);
      refresh=setTimeout(()=>void load(),160);
    };
    window.addEventListener(eventName,saved);
    return()=>{
      window.removeEventListener(eventName,saved);
      clearTimeout(refresh);
      reads.current.cancel();
    };
  },[load,path,projectId]);
  const current=snapshot?.id===projectId?snapshot:null;
  return {status:current?.status,failed:current?.failed,reading,load};
}

export function ProjectClassroomStatus({state,navigate}:{
  state:ReturnType<typeof useProjectClassroom>;navigate:(path:string)=>void;
}) {
  const {status,failed,reading,load}=state;
  if(status===undefined && reading)return <div className="classroom-sync sync-loading" role="status">正在核对班级关联…</div>;
  if(failed)return <p className="classroom-sync-retry" role="status">班级关联暂时无法读取。 <button type="button" className="text-link" onClick={()=>void load()}>重试</button></p>;
  if(!status)return null;
  return <section className="classroom-sync" aria-label="班级提交同步状态" aria-busy={reading}>
    <div className="sync-task"><UiIcon name="layers" size={16}/><strong title={status.className+' · '+status.taskTitle}>{status.className} · {status.taskTitle}</strong></div>
    <span className="sync-date" title="建议截止仅作提醒，到期后仍可提交">{status.suggestedDueAt ? <>建议截止 <time dateTime={status.suggestedDueAt}>{stamp(status.suggestedDueAt)}</time></> : '无建议截止时间'}</span>
    <details className="sync-receipt"><summary>
      {status.lastSubmission ? '第 '+status.lastSubmission.number+' 次 · ' : ''}{states[status.state]??'待核对'}
      <span data-changed={status.change==='changed'}>{reading?'核对中':status.change==='changed'?'有新改动':status.change==='same'?'与快照一致':status.change==='unavailable'?'差异待核对':'尚无快照'}</span>
    </summary><div><strong>{status.className} · {status.taskTitle}</strong><p>建议截止仅作提醒，到期后仍可提交。</p>
      {status.lastSubmission && <p>上次第 {status.lastSubmission.number} 次提交 · {stamp(status.lastSubmission.submittedAt)}</p>}
      <p role="status">{reading?'正在核对已保存内容…':changes[status.change]}</p>
    </div></details>
    <button type="button" className="button secondary" onClick={()=>navigate('/classroom')}>前往班级实训 <UiIcon name="arrow" size={15}/></button>
  </section>;
}
