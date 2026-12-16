import {useEffect,useState} from 'react';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Filter={status:string;name:string};
type Result={submissions:Record<string,any>[];pendingTotal:number;page:{hasMore:boolean;nextCursor:string|null}};

export function useTeacherSubmissions(request:Api,enabled:boolean) {
  const [filters,setFilters]=useState<Filter>({status:'',name:''}),[cursors,setCursors]=useState<(string|null)[]>([null]);
  const [tick,setTick]=useState(0),[result,setResult]=useState<Result|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  const cursor=cursors[cursors.length-1];
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController(),params=new URLSearchParams({role:'teacher',limit:'20'});
    if(filters.name)params.set('name',filters.name);
    if(filters.status)params.set('status',filters.status);
    if(cursor)params.set('cursor',cursor);
    setLoading(true);setResult(null);setError('');
    void request<Result>('/teaching/submissions?'+params,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setResult(value);})
      .catch(error=>{if(!controller.signal.aborted)setError(error instanceof Error?error.message:'提交列表读取失败。');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[enabled,request,cursor,filters,tick]);
  const refresh=()=>{setCursors([null]);setTick(v=>v+1);};
  return {result,loading,error,filters,page:cursors.length,refresh,
    apply:(value:Filter)=>{setCursors([null]);setFilters(value);},
    previous:()=>setCursors(stack=>stack.length>1?stack.slice(0,-1):stack),
    next:()=>{const key=result?.page?.nextCursor;if(key)setCursors(stack=>[...stack,key]);}};
}
export function SubmissionFilters({list}:{list:ReturnType<typeof useTeacherSubmissions>}) {
  const [name,setName]=useState('');
  return <div className="submission-filters"><form onSubmit={event=>{event.preventDefault();list.apply({...list.filters,name:name.trim()});}}>
    <label>评阅状态<select value={list.filters.status} onChange={event=>list.apply({name:name.trim(),status:event.target.value})}>
      <option value="">全部状态</option><option value="pending">待评</option><option value="returned">已退回</option><option value="accepted">已验收</option>
    </select></label><label>学生姓名<input type="search" maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="输入姓名或其中几个字"/></label>
    <button className="button secondary">搜索提交</button>
  </form><div className="teaching-actions"><button type="button" className="button secondary" disabled={list.loading||list.page===1} onClick={list.previous}>上一页提交</button>
    <span role="status">{list.loading?'正在读取…':`第 ${list.page} 页 · 本页 ${list.result?.submissions.length??0} 条`}</span>
    <button type="button" className="button secondary" disabled={list.loading||!list.result?.page?.hasMore} onClick={list.next}>下一页提交</button></div>
    {list.error&&<p role="alert">{list.error} <button type="button" onClick={list.refresh}>重读提交</button></p>}</div>;
}
