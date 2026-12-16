import {useEffect,useRef,useState} from 'react';
import {useUnsavedEdit} from '../components/EditGuard';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Row=Record<string,any>;
const progressColumns = [
 ['unclaimed','未领取'],['working','已领取未提交'],['submitted','待评'],['returned','退回'],['accepted','已验收'],
] as const;
export function ClassProgress({request,classId}:{request:Api;classId:string}){
 const download=useRef<AbortController|null>(null),[exporting,setExporting]=useState(false),[exportError,setExportError]=useState('');
 useEffect(()=>{setExporting(false);setExportError('');return()=>{download.current?.abort();download.current=null;};},[classId]);
 async function exportCsv(){
  if(download.current)return;
  const controller=new AbortController();download.current=controller;setExporting(true);setExportError('');
  try {const blob=await request<Blob>(`/teaching/classes/${classId}/progress.csv`,{headers:{Accept:'text/csv'},signal:controller.signal});
   if(controller.signal.aborted)return;
   const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`班级进度-${classId}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){if(!controller.signal.aborted)setExportError(e instanceof Error?e.message:'导出失败，请重试。');}
  finally{if(!controller.signal.aborted){download.current=null;setExporting(false);}}
 }
 const [data,setData]=useState<{members:number;assignments:Row[]}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),[tick,setTick]=useState(0);
 useEffect(()=>{let alive=true;const controller=new AbortController();setLoading(true);setError('');setData(null);void request<{members:number;assignments:Row[]}>(`/teaching/classes/${classId}/progress`,{signal:controller.signal}).then(d=>{if(alive)setData(d);}).catch(()=>{if(alive){setData(null);setError('班级进度暂不可用，请重试。');}}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;controller.abort();};},[request,classId,tick]);
 return <section className="class-progress" aria-label="本班进度概览">
  <div className="teaching-actions">
   <h3>本班进度概览</h3>
   <button type="button" className="button secondary" disabled={loading} onClick={()=>setTick(v=>v+1)}>刷新班级进度</button>
   <button type="button" className="button secondary" disabled={exporting||loading||!data} onClick={()=>void exportCsv()}>{exporting?'正在导出…':'导出本班进度 CSV'}</button>
  </div>
  {exportError&&<p role="alert">{exportError}</p>}
  {error?<p role="alert">{error}</p>:<p role="status">{loading?'正在读取授权班级状态…':data?`${data.members} 名有效成员。仅统计领取与提交状态，不读取私人正文。`:''}</p>}
  {data&&(data.assignments.length?<div className="teaching-table-wrap"><table className="teaching-records">
   <thead><tr><th scope="col">任务</th>{progressColumns.map(([key,label])=><th key={key} scope="col">{label}</th>)}</tr></thead>
   <tbody>{data.assignments.map(a=><tr key={a.id}>
    <td><strong>{a.title}</strong></td>
    {progressColumns.map(([key,label])=><td key={key} data-label={label}>{a[key]}</td>)}
   </tr>)}</tbody>
  </table></div>:<p className="muted-text">本班暂无可统计的任务。</p>)}
 </section>;
}
export function AssignmentChange({request,assignment:a,onSaved}:{request:Api;assignment:Row;onSaved:()=>Promise<void>}){
 const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useUnsavedEdit(`assignment-change-${a.claim_id}`,{label:'尚未确认的任务变更处理',dirty:!!reason,manualOnly:true,save:async()=>false});
 async function decide(decision:'adopt'|'keep'){if(busy)return;setBusy(true);setError('');try{await request(`/teaching/claims/${a.claim_id}/assignment-update`,{method:'POST',body:JSON.stringify({expectedRevision:a.claim_revision,versionId:a.latest_version_id,decision,reason,requirementsReviewed:true})});setReason('');setConfirmed(false);await onSaved();}catch{setError('变更处理未完成或版本已变化，当前说明保留。请刷新比较。');}finally{setBusy(false);}}
 return <section className="assignment-change" aria-label="已领取任务变更"><strong>任务有新版本 v{a.latest_version}，你当前按 v{a.assignment_version} 进行</strong><p>{a.change_note}</p><details><summary>比较新版要求与验收依据</summary><p className="teaching-pre">新版：{a.latest_brief}</p><p className="teaching-pre">新版验收：{a.latest_rubric}</p><p>新版建议截止时间：{a.latest_suggested_due_at?new Date(a.latest_suggested_due_at).toLocaleString('zh-CN'):'未设置'}。到期后仍可提交。</p><p>原版要求仍在上方保留；采纳只改变任务适用版本，不会改写个人项目。</p></details>{!['working','returned'].includes(a.claim_state)?<p>当前提交已交教师或已验收。需教师退回后才能处理，已有快照继续保留。</p>:<><label>变更处理说明<textarea aria-label="变更处理说明" disabled={busy} value={reason} maxLength={5000} onChange={e=>setReason(e.target.value)}/></label><label className="teaching-check"><input disabled={busy} type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>已阅读版本差异；个人需求、测试和文档由我手动核对与修订</label><div className="teaching-actions"><button className="button secondary" disabled={busy||!confirmed||reason.trim().length<10} onClick={()=>void decide('adopt')}>采纳任务新版，保留个人项目</button><button className="button secondary" disabled={busy||!confirmed||reason.trim().length<10} onClick={()=>void decide('keep')}>保留原任务版本并说明</button></div></>}{error&&<p role="alert">{error}</p>}</section>;
}
export function LeaveClass({request,entry,onSaved}:{request:Api;entry:Row;onSaved:()=>Promise<void>}){
 const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <details className="teaching-section teaching-leave"><summary>{entry.name} · 班级成员操作</summary><p className="muted-text">退出会停止访问班级任务与提交反馈；已有个人项目及历史记录保留，重新加入需教师恢复。</p><label className="teaching-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>确认退出此班级并保留历史</label><button className="button secondary danger-subtle" disabled={busy||!confirmed} onClick={async()=>{setBusy(true);try{await request(`/teaching/classes/${entry.id}/leave`,{method:'POST',body:JSON.stringify({expectedRevision:entry.membership_revision,confirmed:true})});await onSaved();}catch{setError('退出未完成，成员状态可能变化，请刷新核对。');}finally{setBusy(false);}}}>退出班级</button>{error&&<p role="alert">{error}</p>}</details>;
}
