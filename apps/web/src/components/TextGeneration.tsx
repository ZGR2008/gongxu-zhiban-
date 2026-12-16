import {combineAbortSignals} from './abort-compat';
import {useEffect,useRef,useState} from 'react';
import {useVisibleActivity} from './WorkspaceMotion';
import './generation-preview.css';
import type {GenerationRequest} from './generation-transport';

type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Phase='waiting'|'interrupted';
export function useTextGeneration(owner:string){
  const pending=useRef<AbortController|null>(null);
  const [preview,setPreview]=useState<{owner:string;phase:Phase;text:string}|null>(null);
  useEffect(()=>{setPreview(null);return ()=>{pending.current?.abort();pending.current=null;};},[owner]);

  async function run<T>(request:Api,path:string,options:RequestInit):Promise<T>{
    if(pending.current)throw new Error('已有生成请求正在处理。');
    const controller=new AbortController();pending.current=controller;
    const combined=combineAbortSignals(options.signal?[controller.signal,options.signal]:[controller.signal]);
    const signal=combined.signal;
    setPreview({owner,phase:'waiting',text:''});
    try{
      const init:GenerationRequest={...options,headers:{...options.headers,Accept:'text/event-stream'},signal,
        onText:delta=>{if(!signal.aborted && pending.current===controller)setPreview(p=>p?.owner===owner?{...p,text:p.text+delta}:p);}};
      const result=await request<T>(path,init);
      if(pending.current===controller)setPreview(null);
      return result;
    }catch(error){
      if(pending.current===controller)setPreview(p=>p?{...p,phase:'interrupted'}:p);
      if(signal.aborted)throw new Error('已取消本地生成等待。请核对已保存记录与调用回执。');
      throw error;
    }finally{combined.cleanup();if(pending.current===controller)pending.current=null;}
  }
  return {run,preview:preview?.owner===owner?preview:null,cancel:()=>pending.current?.abort()};
}

export function GenerationPreview({generation}:{generation:ReturnType<typeof useTextGeneration>}){
  const preview=generation.preview;
  const activity = useVisibleActivity<HTMLElement>(preview?.phase==='waiting');
  if(!preview)return null;
  return <section ref={activity} data-phase={preview.phase} className="generation-preview" aria-label="生成预览">
    <div className="form-actions"><span role="status">{preview.phase==='waiting'?'正在生成 · AI 草稿，未经运行验证':'生成已中断 · 以下片段未收到保存回执'}</span>
    {preview.phase==='waiting'&&<button type="button" className="button secondary" onClick={generation.cancel}>取消生成</button>}</div>
    {(preview.text || preview.phase==='waiting')&&<pre tabIndex={0} role="region" aria-label="模型返回的草稿片段">{preview.text}{preview.phase==='waiting'&&<span className="stream-caret" aria-hidden="true"/>}</pre>}
  </section>;
}

