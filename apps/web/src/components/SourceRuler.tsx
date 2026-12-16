import './source-ruler.css';

type Props = {start?: number | null; end?: number | null; scope: '原文' | '页内' | '文本'; compact?: boolean};

/** Half-open coordinates always come from the saved source, never from a trimmed excerpt. */
export function SourceRuler({start,end,scope,compact=false}: Props) {
  if (start == null || end == null || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    return <span className="muted-text">未记录可用的原文区间</span>;
  }
  return <div className="source-ruler" data-compact={compact} role="group" aria-label={scope+' UTF-16 区间 ['+start+', '+end+')'}>
    <div><span>{scope} UTF-16</span><code>[{start}, {end})</code></div>
    <svg viewBox="0 0 200 16" preserveAspectRatio="none" aria-hidden="true">
      <path className="ruler-line" d="M2 8H198" vectorEffect="non-scaling-stroke"/>
      {[2,51,100,149,198].map((x,index)=><path key={x} d={'M'+x+' '+(index%4===0?1:6)+'V'+(index%4===0?15:10)} vectorEffect="non-scaling-stroke"/>)}
    </svg>
    {compact ? <span className="ruler-hint">末位不含</span> : <div className="ruler-endpoints"><span>{start} 起</span><span>{end} 止（不含）</span></div>}
  </div>;
}
