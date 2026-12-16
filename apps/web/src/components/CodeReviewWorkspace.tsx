import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {useToast} from './Toast';
import {useTextGeneration,GenerationPreview} from './TextGeneration';
import {codeLanguages,languageName,hasLocalParser} from './code-languages';
import {CodeEditor,RichContent,CopyButton,ModuleGuide} from './ContentView';
import {useEditGuard,useUnsavedEdit} from './EditGuard';
import {RequestScope} from './request-scope';
import {EmbeddingActivity} from './EmbeddingActivity';
import {ReviewSources,type ReviewContext} from './ReviewSources';
import './code-review-workspace.css';

type Api=<T>(path:string,options?:RequestInit)=>Promise<T>;
type Draft={language:string;code:string;revision:number;updatedAt?:string};
type Review={id:string;language:string;code:string;syntaxScope?:'syntax_only'|'not_parsed'|null;syntaxFindings:{code:number;line:number;column:number;message:string}[];aiAdvice:string;modelName:string;createdAt:string;reviewContext?:ReviewContext|null};
const readingModes = [['editor', '编辑代码'], ['history', '审查记录'], ['guide', '使用指引']] as const;
const empty:Draft={language:'typescript',code:'',revision:0};
const message=(error:unknown)=>error instanceof Error?error.message:'操作失败，当前输入已保留。';
const same=(a:Pick<Draft,'code'|'language'>,b:Pick<Draft,'code'|'language'>)=>a.code===b.code&&a.language===b.language;
const date=(value:string)=>new Date(value).toLocaleString('zh-CN');

export function CodeReviewWorkspace({request,projectId,requirements=[]}:{request:Api;projectId:string;requirements?:{id:string;status:string;version:number}[]}){
  const notify=useToast();
  const base=`/projects/${projectId}`,{protect}=useEditGuard();
  const [saved,setSaved]=useState<Draft>(empty),[code,setCode]=useState(''),[language,setLanguage]=useState('typescript');
  const [ready,setReady]=useState(false),[reading,setReading]=useState(true),[saving,setSaving]=useState(false),[reviewing,setReviewing]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[conflict,setConflict]=useState<Draft|null>(null);
  const [reviews,setReviews]=useState<Review[]>([]),[selected,setSelected]=useState<Review|null>(null),[loadingReviews,setLoadingReviews]=useState(true);
  const [readingMode,setReadingMode]=useState<(typeof readingModes)[number][0]>('editor');
  const [scope,setScope]=useState<'project'|'code_only'>('project');
  const confirmed=requirements.filter(row=>row.status==='confirmed').sort((a,b)=>b.version-a.version)[0];
  const generation=useTextGeneration(projectId);
  const reviewController=useRef<AbortController|null>(null);
  const draftScope=useRef(new RequestScope()),reviewScope=useRef(new RequestScope()),pendingSave=useRef<Promise<boolean>|null>(null),pendingReview=useRef(false),selection=useRef(0),mounted=useRef(true);
  const current=useRef({code,language});current.current={code,language};
  const dirty=!same(current.current,saved);

  const loadDraft=useCallback(async()=>{
    const ticket=draftScope.current.begin(projectId);setReading(true);setError('');
    try{const result=await request<{draft:Draft|null}>(`${base}/code-draft`,{signal:ticket.signal});if(!draftScope.current.accepts(ticket,projectId))return;
      const next=result.draft??empty;setSaved(next);setCode(next.code);setLanguage(next.language);setConflict(null);setReady(true);
    }catch(error){if(draftScope.current.accepts(ticket,projectId)){setError(message(error));setReady(false);}}
    finally{if(draftScope.current.accepts(ticket,projectId))setReading(false);}
  },[request,base,projectId]);
  const loadReviews=useCallback(async()=>{
    const ticket=reviewScope.current.begin(projectId);setLoadingReviews(true);
    try{const result=await request<{reviews:Review[]}>(`${base}/code-reviews`,{signal:ticket.signal});if(!reviewScope.current.accepts(ticket,projectId))return;
      setReviews(result.reviews);setSelected(value=>result.reviews.find(row=>row.id===value?.id)??result.reviews[0]??null);
    }catch(error){if(reviewScope.current.accepts(ticket,projectId))setError(message(error));}
    finally{if(reviewScope.current.accepts(ticket,projectId))setLoadingReviews(false);}
  },[request,base,projectId]);
  useEffect(()=>{mounted.current=true;void loadDraft();void loadReviews();return()=>{mounted.current=false;draftScope.current.cancel();reviewScope.current.cancel();reviewController.current?.abort();};},[loadDraft,loadReviews]);

  function saveDraft():Promise<boolean>{
    if(pendingSave.current)return pendingSave.current;
    if(!ready||reading||conflict){setError('请先读取并核对已保存的代码草稿，再保存当前输入。');return Promise.resolve(false);}
    if(!dirty)return Promise.resolve(true);
    const snapshot={...current.current},revision=saved.revision;setSaving(true);setError('');setNotice('');
    const promise=(async()=>{try{
      const result=await request<{draft:Draft}>(`${base}/code-draft`,{method:'PUT',body:JSON.stringify({...snapshot,expectedRevision:revision})});
      if(mounted.current){setSaved(result.draft);notify('代码草稿已保存。');setNotice(same(current.current,snapshot)?'代码草稿已保存，仅存入本项目，未调用 AI。':'已保存提交时的代码草稿；随后输入的内容仍未保存。');}return true;
    }catch(error){if(mounted.current){setError(message(error));if(error instanceof Error&&'code' in error&&error.code==='code_draft_conflict'){
      try{const latest=await request<{draft:Draft|null}>(`${base}/code-draft`);if(mounted.current)setConflict(latest.draft??empty);}catch{if(mounted.current)setError('草稿发生冲突，但最新草稿读取失败。当前输入已保留，请稍后重试。');}
    }}return false;}
    finally{pendingSave.current=null;if(mounted.current)setSaving(false);}})();pendingSave.current=promise;return promise;
  }
  useUnsavedEdit(`code-draft:${projectId}`,{label:'代码审查草稿（仅保存，不调用AI）',dirty,save:saveDraft});

  async function submit(event:FormEvent){
    event.preventDefault();if(pendingReview.current||!ready||reading||!current.current.code.trim())return;
    const snapshot={...current.current,context:scope,...(scope==='project'?{requirementId:confirmed?.id??null}:{})},selectedAtStart=selection.current;
    const controller=new AbortController();reviewController.current=controller;
    pendingReview.current=true;setReviewing(true);setError('');setNotice('');
    try{
      if(!(await saveDraft()))return;
      if(controller.signal.aborted)return;
      reviewScope.current.cancel();setLoadingReviews(false);
      const result=await generation.run<{review:Review}>(request,`${base}/code-reviews`,{method:'POST',body:JSON.stringify(snapshot),signal:controller.signal});
      if(!mounted.current)return;
      setReviews(rows=>[result.review,...rows.filter(row=>row.id!==result.review.id)]);
      if(selection.current===selectedAtStart){
        setSelected(result.review);
        if(same(current.current,snapshot))setReadingMode('history');
      }
      setNotice('审查记录已保存，结果对应提交时的代码。AI建议未经运行验证。');
    }catch(error){if(mounted.current&&!controller.signal.aborted)setError(message(error));}
    finally{pendingReview.current=false;reviewController.current=null;if(mounted.current){setReviewing(false);if(controller.signal.aborted)setNotice('本地等待已取消。已发出的模型请求可能仍计费或完成写入，请核对审查记录；代码草稿保留。');}}
  }

  return <section className="module-page code-review-page" aria-label="项目代码审查">
    <p className="review-boundary">{hasLocalParser(language)?'JS / TS 仅作本地语法解析。':'当前语言未执行本地语法解析。'}AI 建议未经运行验证，须人工复核。</p>
    {error&&<div className="alert error" role="alert">{error}</div>}{notice&&<p className="alert success" role="status">{notice}</p>}
    <div className="module-grid code-review-layout" data-panel={readingMode}><div className="review-edit-column"><form className="editor-panel" onSubmit={submit}>
      <div className="panel-heading code-draft-heading"><h3>代码工作区</h3><button type="button" className="text-link" disabled={reading||saving||reviewing} onClick={()=>protect(()=>void loadDraft())}>重新读取草稿</button></div>
      <p className="muted-text code-draft-scope" role="status">{reading?'正在读取当前项目草稿…':'草稿仅存本项目，提交审查才发送到配置的 AI 服务。'}</p>
      <fieldset className="code-draft-fields" disabled={!ready||reading}>
        <div className="code-draft-toolbar"><div><label htmlFor="code-language">语言</label><select id="code-language" value={language} onChange={event=>setLanguage(event.target.value)}>{Object.entries(codeLanguages).map(([key,info])=><option key={key} value={key}>{info.name}</option>)}</select></div>
          <div className="form-actions"><button type="button" className="button secondary" disabled={saving||reviewing||!dirty||!!conflict} onClick={()=>void saveDraft()}>{saving?'保存草稿中…':'保存代码草稿'}</button><button className="button primary" aria-label={reviewing?'审查中…':'提交审查'} disabled={saving||reviewing||!!conflict||!code.trim()}>{reviewing?'审查中…':'提交审查'}</button></div>
        </div>
        <label htmlFor="code-input">代码内容</label><CodeEditor value={code} onChange={setCode} language={language} disabled={!ready||reading}/>
        <p className="muted-text code-draft-state" role="status">{dirty?'有尚未保存的编辑':saved.revision?`草稿修订 ${saved.revision} · 已保存`:'尚无已保存草稿'} · 最多 50000 字符</p>
<label htmlFor="review-scope">审查依据</label><select id="review-scope" value={scope} disabled={reviewing} onChange={event=>setScope(event.target.value as 'project'|'code_only')}><option value="project">结合当前确认需求与检索资料</option><option value="code_only">仅代码</option></select>
        <details className="review-scope-details"><summary>解析范围与外部模型使用说明</summary><p className="muted-text">{hasLocalParser(language)?'JS / TS 将使用本地 TypeScript 解析器进行语法诊断，代码不会被执行。':'未执行本地语法解析，仅提供 AI 审查参考。'}</p><p className="muted-text review-scope-note">{scope==='code_only'?'只发送本次代码和语法结果，不检查项目需求或检索知识库。':confirmed?`本次会发送代码、已确认需求 V${confirmed.version}，以及实际检索到的本账号资料片段。未配置或无匹配会如实标注；需求超过20000字符会阻止本次完整审查。`:'当前没有已确认需求，本次只审查代码；不会伪造需求或知识来源。'}</p></details>
        <GenerationPreview generation={generation}/>{reviewing&&!generation.preview&&<div className="form-actions"><span className="muted-text" role="status">正在保存提交稿、检索实际资料或等待模型…</span><button type="button" className="button secondary" onClick={()=>{reviewController.current?.abort();setNotice('本地等待已取消。已发出的模型请求可能仍计费或完成写入，请核对审查记录；代码草稿保留。');}}>取消审查等待</button></div>}
      </fieldset>
      {conflict&&<section className="code-draft-conflict" aria-label="代码草稿冲突"><h4>另一个窗口的草稿 · 修订 {conflict.revision}</h4><p>当前输入仍保留在编辑器中。请比较后手动合并，再明确选择继续编辑；这一步不会立即覆盖服务器草稿。</p><pre className="code-preview">{conflict.code||'（空草稿）'}</pre><CopyButton value={code} label="复制当前输入"/><button type="button" className="button secondary" onClick={()=>{setSaved(conflict);setConflict(null);setError('');setNotice('已采用最新修订作为保存依据；当前编辑内容尚未提交。');}}>已核对，以当前输入继续编辑</button></section>}
    </form>{reviewing&&<EmbeddingActivity request={request} active={reviewing}/>}</div>
    <aside className="review-read-column" aria-label="代码审查资料">
      <div className="review-reading-tabs" role="group" aria-label="切换代码审查区">
        {readingModes.map(([mode,label])=><button key={mode} type="button" className="button secondary" data-mode={mode} aria-pressed={mode===readingMode} onClick={()=>{selection.current++;setReadingMode(mode);}}>{mode==='editor'?<><span className="read-desktop">本次依据</span><span className="read-mobile">编辑代码</span></>:label}</button>)}
      </div>
      {readingMode!=='guide' && <div className="review-evidence-slot">{selected
        ? <ReviewSources context={selected.reviewContext} currentVersionId={confirmed?.id}/>
        : <section className="editor-panel" data-surface="focus"><h3>本次审查依据</h3><p className="muted-text">{loadingReviews?'正在读取审查记录…':'尚无可核对的审查快照。'}</p></section>}</div>}
      {readingMode==='history'?<>
    <section className="editor-panel"><div className="panel-heading"><h3>审查记录</h3><button className="text-link" type="button" disabled={loadingReviews||reviewing} onClick={()=>void loadReviews()}>刷新审查记录</button></div>
      {loadingReviews?<p role="status" className="muted-text">正在加载…</p>:reviews.length?<ul className="module-list">{reviews.map(row=><li key={row.id}><button type="button" className="run-link" aria-pressed={selected?.id===row.id} onClick={()=>{selection.current++;setSelected(row);}}><strong>{languageName(row.language)} · {date(row.createdAt)}</strong><small>模型：{row.modelName}</small></button></li>)}</ul>:<p className="muted-text">暂无审查记录。</p>}
    </section>{selected&&<>
      <section className="editor-panel"><h3>本地语法诊断</h3>{hasLocalParser(selected.language)&&selected.syntaxScope==='syntax_only'&&<span className="review-provenance">TypeScript 解析器 · 精确行列</span>}{!hasLocalParser(selected.language)||selected.syntaxScope==='not_parsed'?<p>未执行本地语法解析，仅提供 AI 审查参考。</p>:<><p className="muted-text">单文件语法诊断，代码未运行。</p>{selected.syntaxFindings.length?<ul className="finding-list">{selected.syntaxFindings.map((finding,index)=><li key={index}>第 {finding.line} 行，第 {finding.column} 列 · TS{finding.code}<p>{finding.message}</p></li>)}</ul>:<p className="muted-text">{selected.syntaxScope==='syntax_only'?'语法检查未报告问题，仍需人工测试。':'历史记录没有诊断条目，解析状态未单独记录。'}</p>}</>}</section>
      <section className="editor-panel"><h3>AI 审查建议</h3><span className="review-provenance review-provenance--ai">未经运行验证 · 需人工复核</span><RichContent value={selected.aiAdvice}/><div className="result-copy"><CopyButton value={selected.aiAdvice}/></div></section>
      <details className="editor-panel"><summary>查看本次提交的代码</summary><pre className="code-preview">{selected.code}</pre></details>
    </>}</>:readingMode==='guide'?<div className="review-guide"><ModuleGuide kind="review"/></div>:null}
    </aside></div>
  </section>;
}
