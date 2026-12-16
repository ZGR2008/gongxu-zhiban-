type Day = {date: string; count: number};

/** Each column is a native button. Groups share a scale even across a long date range. */
export function ActivityChart({days,selected,onSelect}: {
  days: Day[]; selected: string|null; onSelect: (date: string|null) => void;
}) {
  const peak = Math.max(...days.map(day => day.count));
  const middle = Math.floor(peak / 2);
  const groups: Day[][] = [];
  for (let i = 0; i < days.length; i += 6) groups.push(days.slice(i, i + 6));
  return <figure className="growth-activity-days">
    <figcaption><strong>每日活动</strong><span>{days.length} 天有记录 · 峰值 {peak} 条</span></figcaption>
    {groups.map(group => <div className="activity-plot" key={group[0].date}>
      <div className="activity-scale" aria-hidden="true"><span>{peak}</span>{middle > 0 && <span style={{bottom:(middle / peak * 100)+'%'}}>{middle}</span>}<span>0</span></div>
      <div className="activity-columns" style={{gridTemplateColumns:'repeat('+group.length+',minmax(0,1fr))'}}>
        <svg className="activity-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[0,...(middle > 0 ? [middle] : []),peak].map(tick=><path key={tick} d={'M0 '+(100-100*tick/peak)+' h100'} vectorEffect="non-scaling-stroke"/>)}
        </svg>
        {group.map(day => <button type="button" className="activity-day" key={day.date} aria-pressed={day.date===selected}
          data-date={day.date} data-count={day.count} aria-controls="growth-event-list"
          aria-description={day.date+'，'+day.count+' 条活动，点击筛选或取消'} title={day.date+' · '+day.count+' 条，点击筛选或取消'}
          onClick={()=>onSelect(selected===day.date?null:day.date)}>
          <span className="activity-ink"><svg viewBox="0 0 40 100" preserveAspectRatio="none" aria-hidden="true">
            <rect x="9" y={100-100*day.count/peak} width="22" height={100*day.count/peak} rx="1.5"/>
          </svg><b style={{bottom:(100*day.count/peak)+'%'}}>{day.count}</b></span>
          <span className="activity-date">{day.date.slice(5).replace('-','/')}</span>
        </button>)}
      </div>
    </div>)}
  </figure>;
}
