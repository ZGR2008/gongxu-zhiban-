import {useCallback,useEffect,useId,useMemo,useRef,useState} from 'react';
import {CopyButton} from './ContentView';
import {LineDiff} from './LineDiff';
import {LoadingState} from './LoadingState';
import {RequestScope} from './request-scope';
import {requirementText,snapshotText} from './line-diff';

type Api = <T>(path:string,options?:RequestInit)=>Promise<T>;
type SavedSubmission = {id:string;number:number;submittedAt:string};
type Versions = {anchor:SavedSubmission;versions:SavedSubmission[];nextBefore:number|null};
type Snapshot = {id:string;number:number;snapshot:{requirement?:{content?:unknown}}};
type Comparison = {before:Snapshot;after:Snapshot};

export function SnapshotComparison({request,id,role}: {request:Api;id:string;role:'student'|'teacher'}) {
  const [open,setOpen] = useState(false);
  return <details className="snapshot-comparison" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>比较本任务的提交快照</summary>
    {open && <CompareSubmissions key={id} request={request} id={id} role={role}/>}
  </details>;
}

function CompareSubmissions({request,id,role}: {request:Api;id:string;role:'student'|'teacher'}) {
  const base = `/teaching/submissions/${encodeURIComponent(id)}`;
  const [rows,setRows] = useState<SavedSubmission[]>([]);
  const [before,setBefore] = useState('');
  const [after,setAfter] = useState('');
  const [next,setNext] = useState<number|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const listScope = useRef(new RequestScope());
  const beforeLabel = useId();
  const afterLabel = useId();
  const read = useCallback(async (cursor?:number)=>{
    const ticket=listScope.current.begin(id);
    setLoading(true);setError('');
    try {
      const data=await request<Versions>(`${base}/versions?role=${role}${cursor?`&beforeNumber=${cursor}`:''}`,{signal:ticket.signal});
      if(!listScope.current.accepts(ticket,id))return;
      if(cursor) setRows(values=>[...new Map([...values,...data.versions].map(value=>[value.id,value])).values()].sort((a,b)=>b.number-a.number));
      else {
        const initial=[...new Map([data.anchor,...data.versions].map(value=>[value.id,value])).values()].sort((a,b)=>b.number-a.number);
        const previous=initial.find(value=>value.number<data.anchor.number);
        const companion=previous??initial.find(value=>value.id!==id);
        setRows(initial);
        setBefore(previous?.id??id);
        setAfter(previous?id:companion?.id??id);
      }
      setNext(data.nextBefore);
    } catch(error) {
      if(listScope.current.accepts(ticket,id))setError(error instanceof Error?error.message:'无法读取提交版本。');
    } finally {
      if(listScope.current.accepts(ticket,id))setLoading(false);
    }
  },[base,id,request,role]);
  useEffect(()=>{void read();return()=>listScope.current.cancel();},[read]);

  const versions=rows.map(row=><option key={row.id} value={row.id}>第 {row.number} 次 · {new Date(row.submittedAt).toLocaleString('zh-CN')}</option>);
  return <>
    <p className="muted-text">仅对比同一领取记录中已提交的固定快照。需求原文与完整快照均可逐行核对。</p>
    {error && <div className="snapshot-version-retry"><p role="alert">{error}</p><button type="button" className="button secondary" onClick={()=>void read(rows.length?next??undefined:undefined)}>重读版本</button></div>}
    {loading && <LoadingState compact>正在读取提交版本…</LoadingState>}
    {!loading && !error && rows.length===1 && <p className="muted-text">目前只有一次提交，再次提交后可对比。</p>}
    {rows.length>1 && <>
      <div className="snapshot-compare-select">
        <label htmlFor={beforeLabel}>基准提交<select id={beforeLabel} value={before} onChange={event=>setBefore(event.target.value)}>{versions}</select></label>
        <label htmlFor={afterLabel}>目标提交<select id={afterLabel} value={after} onChange={event=>setAfter(event.target.value)}>{versions}</select></label>
      </div>
      {next!==null && <button type="button" className="button secondary" disabled={loading} onClick={()=>void read(next)}>读取更早提交</button>}
      {before===after ? <p className="muted-text">请选择两次不同的提交。</p>
        : <SavedSnapshotDiff key={before+'-'+after} request={request} url={`${base}/compare?role=${role}&before=${encodeURIComponent(before)}&after=${encodeURIComponent(after)}`}/>}
    </>}
  </>;
}

function SavedSnapshotDiff({request,url}:{request:Api;url:string}) {
  const scope=useRef(new RequestScope());
  const [data,setData]=useState<Comparison|null>(null);
  const [error,setError]=useState('');
  const [mode,setMode]=useState<'requirement'|'full'>('requirement');
  const load=useCallback(async()=>{
    const ticket=scope.current.begin(url);
    setError('');
    try {
      const response=await request<Comparison>(url,{signal:ticket.signal});
      if(scope.current.accepts(ticket,url))setData(response);
    } catch(error) {
      if(scope.current.accepts(ticket,url))setError(error instanceof Error?error.message:'无法读取对比快照。');
    }
  },[request,url]);
  useEffect(()=>{void load();return()=>scope.current.cancel();},[load]);

  const texts=useMemo(()=>{
    if(!data)return null;
    const text=(row:Snapshot)=>mode==='full'?snapshotText(row.snapshot):requirementText(row.snapshot.requirement?.content);
    return {before:text(data.before),after:text(data.after)};
  },[data,mode]);
  if(error)return <div className="snapshot-version-retry"><p role="alert">{error}</p><button type="button" className="button secondary" onClick={()=>void load()}>重读快照</button></div>;
  if(!data||!texts)return <LoadingState compact>正在读取两次提交的固定快照…</LoadingState>;
  return <>
    <div className="snapshot-compare-tabs history-view-tabs" role="group" aria-label="比较内容">
      <button type="button" aria-pressed={mode==='requirement'} onClick={()=>setMode('requirement')}>需求原文</button>
      <button type="button" aria-pressed={mode==='full'} onClick={()=>setMode('full')}>完整快照（JSON）</button>
    </div>
    <LineDiff key={mode} {...texts} label="班级提交逐行差异" orientation={`第 ${data.before.number} 次 → 第 ${data.after.number} 次`}/>
    <div className="snapshot-compare-copy"><CopyButton value={texts.before} label="复制基准原文"/><CopyButton value={texts.after} label="复制目标原文"/></div>
  </>;
}
