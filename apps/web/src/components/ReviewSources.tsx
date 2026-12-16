import {SourceRuler} from './SourceRuler';
import {CopyButton} from './ContentView';

export type ReviewContext={schemaVersion:1;scope:'project'|'code_only';capturedAt:string;
  requirement:{id:string;version:number;content:string}|null;
  retrieval:{status:string;segments:{part:number;start:number;end:number;sourceIds:string[]}[];
    sources:{id:string;documentName:string;page:number|null;content:string;distance:number;startOffset?:number|null;endOffset?:number|null}[]}};
const statuses:Record<string,string>={not_requested:'本次明确选择仅代码，未检索资料',no_confirmed_requirement:'当时没有已确认需求，未检索资料',not_configured:'当时未配置向量服务，未检索资料',retrieved:'已按确认需求分段检索',no_matches:'已实际检索，但没有匹配片段'};

type ReviewSource = ReviewContext['retrieval']['sources'][number];

function SourceExcerpt({source}: {source: ReviewSource}) {
  const {startOffset: start,endOffset: end} = source;
  const valid = start != null && end != null && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start;
  return <>
    <strong className="evidence-document">{source.documentName}<small>{source.page != null ? '第 '+source.page+' 页' : '页码未记录'}</small></strong>
    <SourceRuler start={start} end={end} scope={source.page!=null?'页内':'文本'}/>
    <pre className="review-source-text"><mark>{source.content}</mark></pre>
    <details className="source-metadata"><summary>片段标识与复制</summary><p>资料 ID <code>{source.id}</code></p>
      {valid && end-start!==source.content.length && <p>保存的文本为摘录，坐标沿用来源记录。</p>}
      <CopyButton value={source.content} label="复制来源原文"/></details>
  </>;
}

export function ReviewSources({context,currentVersionId}:{context?:ReviewContext|null;currentVersionId?:string}){
  return <section className="editor-panel review-sources" data-surface="focus" aria-label="本次审查依据"><h3>本次审查依据</h3>
    {!context?<p className="muted-text">历史记录未保存来源快照，无法确认当时使用了哪些需求或资料。</p>:<>
      <p className="muted-text">{context.scope==='code_only'?'审查范围：仅代码，不代表检查了项目需求。':context.requirement?`审查范围：提交时已确认需求 V${context.requirement.version}`:'审查范围：代码；当时没有已确认的项目需求。'}</p>
      {context.requirement&&context.requirement.id!==currentVersionId&&<p className="review-source-warning" role="status">依据为历史需求；这份建议不代表当前确认版本已经审查。</p>}
      <p className="muted-text">{statuses[context.retrieval.status]??'资料状态未知'}{context.retrieval.segments.length?' · '+context.retrieval.segments.length+' 段检索':''}</p>
      {context.retrieval.sources.length>0&&<ul className="review-source-list">{context.retrieval.sources.map((source,index)=>
        <li key={source.id}>{index===0 ? <SourceExcerpt source={source}/> : <details><summary>{source.documentName}{source.page != null && ' · 第 '+source.page+' 页'}</summary><SourceExcerpt source={source}/></details>}</li>)}</ul>}
      {context.retrieval.sources.length>0 && <p className="muted-text">以上原文在提交时提供给模型，建议与来源的对应关系须人工复核。</p>}
      {context.requirement&&<details><summary>核对提交时的完整需求 · V{context.requirement.version}</summary><pre className="review-source-text">{context.requirement.content}</pre></details>}
    </>}
  </section>;
}
