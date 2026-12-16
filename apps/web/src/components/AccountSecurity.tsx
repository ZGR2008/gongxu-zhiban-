import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import './account-security.css';
import {useEditGuard,useUnsavedEdit} from './EditGuard';
import {RequestScope} from './request-scope';
import {UiIcon} from './UiIcon';
type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
const body=(value:unknown)=>({method:'POST',body:JSON.stringify(value)});
const problem=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请重新核对。';

export function PasswordForm({request,reset=false,onChanged}:{request:Api;reset?:boolean;onChanged?:()=>void}) {
  const [credential,setCredential]=useState(''),[next,setNext]=useState(''),[repeat,setRepeat]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const owner=reset?'password-reset':'account-password';
  const write=useRef(new RequestScope()),pending=useRef(false);
  useEffect(()=>()=>write.current.cancel(),[]);
  useUnsavedEdit(owner,{label:'密码表单',dirty:!!(busy||credential||next||repeat),manualOnly:true,save:async()=>false});
  async function submit(event:FormEvent){
    event.preventDefault();if(pending.current)return;setError('');setNotice('');
    if(next!==repeat){setError('两次输入的新密码不同。');return;}
    const ticket=write.current.begin(owner);
    const current=()=>write.current.accepts(ticket,owner);
    pending.current=true;setBusy(true);
    try{
      const payload=reset?{resetCode:credential.trim(),newPassword:next}:{currentPassword:credential,newPassword:next};
      await request(reset?'/auth/reset-password':'/auth/change-password',{...body(payload),signal:ticket.signal});
      if(!current())return;
      setCredential('');setNext('');setRepeat('');setNotice('密码已更新，请使用新密码重新登录。');onChanged?.();
    }catch(e){if(current())setError(problem(e));}finally{if(current()){pending.current=false;setBusy(false);}}
  }
  return <form className="account-security-form" onSubmit={submit}>
    <label>{reset?'一次性重置码':'当前密码'}<input type="password" disabled={busy} autoComplete={reset?'one-time-code':'current-password'} required value={credential} maxLength={reset?64:128} onChange={e=>setCredential(e.target.value)}/></label>
    <label>新密码<input type="password" disabled={busy} autoComplete="new-password" required minLength={10} maxLength={128} value={next} onChange={e=>setNext(e.target.value)}/></label>
    <label>确认新密码<input type="password" disabled={busy} autoComplete="new-password" required maxLength={128} value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>
    <p>新密码至少 10 位。保存后，所有设备都需要重新登录。</p>
    <button className={reset?"button secondary":"button primary"} disabled={busy}>{busy?'正在保存…':'保存新密码'}</button>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </form>;
}
export function AccountSecurity({request,onChanged}:{request:Api;onChanged:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null),[session,setSession]=useState(0),{protect}=useEditGuard();
  const close=()=>protect(()=>ref.current?.close(),'account-password');
  function show() {
    setSession(value=>value+1);
    ref.current?.showModal();
  }
  useEffect(()=>{if(session)ref.current?.querySelector<HTMLInputElement>('input')?.focus({preventScroll:true});},[session]);
  return <><button type="button" className="logout-button" aria-label="账号安全" title="账号安全" onClick={()=>protect(show)}><span className="sidebar-action-label">账号安全</span><span className="sidebar-action-icon"><UiIcon name="shield" size={16} /></span></button>
    <dialog ref={ref} className="account-security-dialog" aria-label="修改登录密码" onCancel={event=>{event.preventDefault();close();}} onClose={()=>{if(!ref.current?.open)setSession(0);}}>
      {Boolean(session)&&<><header><h2>修改登录密码</h2><button className="icon-button" type="button" aria-label="关闭账号安全" onClick={close}><UiIcon name="close" size={18}/></button></header><PasswordForm key={session} request={request} onChanged={onChanged}/></>}
    </dialog></>;
}
export function AdminSessionActions({request,target}:{request:Api;target:{id:string;name:string}}) {
  const [password,setPassword]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
  const [kind,setKind]=useState('revoke-sessions'),[notice,setNotice]=useState(''),[code,setCode]=useState('');
  const [error,setError]=useState(''),panel=useRef<HTMLDetailsElement>(null),actionId=useId();
  const write=useRef(new RequestScope()),pending=useRef(false);
  useEffect(()=>()=>write.current.cancel(),[target.id]);
  useUnsavedEdit('account-action:'+target.id,{label:'账号安全操作',dirty:!!(busy||password||reason),manualOnly:true,save:async()=>false});
  async function submit(event:FormEvent){
    event.preventDefault();if(pending.current)return;
    const ticket=write.current.begin(target.id);
    const current=()=>write.current.accepts(ticket,target.id);
    pending.current=true;setBusy(true);setError('');setNotice('');setCode('');
    try{
      const result=await request<{resetCode?:string;expiresAt?:string;revokedSessions:number}>(`/teaching/admin/accounts/${target.id}/${kind}`,{...body({reason,currentPassword:password}),signal:ticket.signal});
      if(!current()||!panel.current?.open)return;
      setReason('');setCode(result.resetCode??'');
      setNotice(`已结束 ${result.revokedSessions} 个会话。`+(result.expiresAt?`重置码到期时间为 ${new Date(result.expiresAt).toLocaleString('zh-CN')}。请核实身份后通过私密渠道交给本人。`:''));
    }catch(e){if(current())setError(problem(e));}finally{if(current()){pending.current=false;setPassword('');setBusy(false);}}
  }
  return <details ref={panel} className="account-actions" onToggle={e=>{if(!e.currentTarget.open){setPassword('');setCode('');setNotice('');}}}><summary aria-disabled={busy} onClick={event=>{if(pending.current)event.preventDefault();}}>重置密码或强制下线</summary>
    <form className="account-security-form" onSubmit={submit}><label htmlFor={actionId}>账号操作</label><select id={actionId} value={kind} disabled={busy} onChange={e=>{setKind(e.target.value);setPassword('');setError('');setCode('');setNotice('');}}>
      <option value="revoke-sessions">结束所有设备会话</option><option value="password-reset">发放一次性密码重置码</option></select>
    <p>{kind==='password-reset'?'确认后，旧密码和现有会话立即失效。重置码仅展示一次，15 分钟内可用。':'确认后，该账号所有设备都需要重新登录。'}</p>
    <label>操作理由<input required minLength={3} maxLength={500} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
    <label>管理员当前密码<input type="password" autoComplete="current-password" required maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
    <button className="button secondary" disabled={busy}>确认对 {target.name} 执行</button></form>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{code&&<label>一次性重置码<input readOnly value={code} onFocus={e=>e.target.select()}/></label>}
  </details>;
}
