import {useMemo,useRef,useState} from 'react';
import {compareLines} from './line-diff';
import './requirement-history.css';

const pageSize = 240;

export function LineDiff({before,after,label,orientation}: {
  before:string; after:string; label:string; orientation:string;
}) {
  const diff = useMemo(()=>compareLines(before,after),[before,after]);
  const [onlyChanges,setOnlyChanges] = useState(false);
  const [page,setPage] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const rows = useMemo(()=>onlyChanges?diff.rows.filter(row=>row.kind!=='same'):diff.rows,[diff,onlyChanges]);
  const pages = Math.max(1,Math.ceil(rows.length/pageSize));
  const index = Math.min(page,pages-1);
  function turn(next:number) {
    setPage(next);
    viewport.current?.scrollTo(0,0);
  }
  return <div className="line-diff-view">
    <div className="history-diff-summary">
      <span>{orientation}</span>
      <span className="diff-added-count">+ {diff.added} 行</span>
      <span className="diff-removed-count">− {diff.removed} 行</span>
      <label><input type="checkbox" checked={onlyChanges} onChange={event=>{setOnlyChanges(event.target.checked);turn(0);}}/><span>只看变化</span></label>
    </div>
    {diff.coarse && <p className="history-diff-hint">差异段较长，按整段替换展示，增删行数不代表最小修改量。原文仍可逐页核对。</p>}
    {!diff.added && !diff.removed && <p className="history-identical">两个版本内容相同，没有增删行。</p>}
    {pages>1 && <div className="diff-pagination" role="group" aria-label="逐行对比分页">
      <button type="button" className="button secondary" disabled={!index} onClick={()=>turn(index-1)}>上一页</button>
      <span role="status">第 {index+1} / {pages} 页 · 共 {rows.length} 行</span>
      <button type="button" className="button secondary" disabled={index+1===pages} onClick={()=>turn(index+1)}>下一页</button>
    </div>}
    {rows.length>0 && <div className="history-diff" tabIndex={0} ref={viewport} role="region" aria-label={label}>
      <div key={`${onlyChanges}-${index}`} className="diff-visible-rows"><div className="diff-column-labels"><span>原行</span><span>新行</span><span>变化</span><span>文本内容</span></div>
      {rows.slice(index*pageSize,(index+1)*pageSize).map((row,i)=><div key={i} className={`diff-line diff-line--${row.kind}`}>
        <span className="diff-line-number">{row.before??''}</span>
        <span className="diff-line-number">{row.after??''}</span>
        <span className="diff-line-kind" role="img" aria-label={row.kind==='added'?'新增':row.kind==='removed'?'删除':'相同'}>{row.kind==='added'?'+':row.kind==='removed'?'−':'·'}</span>
        <code>{row.text||' '}</code>
      </div>)}</div>
    </div>}
  </div>;
}
