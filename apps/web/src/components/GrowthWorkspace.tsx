import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadingState } from './LoadingState';
import { TaskDistribution } from './EvidenceViews';
import { ActivityChart } from './ActivityChart';
import { activityDateKey, activityTitle, coverageRows, eventNames, filterGrowthEvents, growthAction, growthActivityDays, type ActivityFilter, type GrowthData } from './growth-model';
import { RequestScope } from './request-scope';
import './growth-workspace.css';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;

export function GrowthWorkspace({ request, navigate }: { request: Api; navigate: (path: string) => void }) {
  const [scope, setScope] = useState<GrowthData['scope']>('current');
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [selectedDate, setSelectedDate] = useState<string|null>(null);
  const [data, setData] = useState<GrowthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reads = useRef(new RequestScope());

  const load = useCallback(async () => {
    const ticket = reads.current.begin(scope);
    setLoading(true); setError(''); setData(null);
    try {
      const result = await request<GrowthData>(`/growth?scope=${scope}`, { signal: ticket.signal });
      if (!reads.current.accepts(ticket, scope)) return;
      if (result.scope !== scope) throw Error('统计范围与本次选择不一致，请刷新后重试。');
      setData(result);
    } catch (error) {
      if (reads.current.accepts(ticket, scope)) setError(error instanceof Error ? error.message : '统计暂时无法读取，请重试。');
    } finally {
      if (reads.current.accepts(ticket, scope)) setLoading(false);
    }
  }, [request, scope]);
  useEffect(() => { void load(); return () => reads.current.cancel(); }, [load]);

  const shown = data?.scope === scope ? data : null;
  const history = scope === 'history';
  const byType = filterGrowthEvents(shown?.events ?? [], filter);
  const allDays = growthActivityDays(shown?.events ?? []);
  const activityDays = filter==='all' ? allDays : growthActivityDays(byType);
  const activeDate = activityDays.some(day => day.date === selectedDate) ? selectedDate : null;
  const events = activeDate ? byType.filter(event => activityDateKey(event.at) === activeDate) : byType;
  function chooseType(type: ActivityFilter) { setFilter(type); setSelectedDate(null); }

  return <section className="module-page growth-workspace">
    <div className="growth-heading">
      <div><h2>工程实践记录</h2><p>当前进度与历史记录分别核对，旧版本结果不会继承为新版本成果。</p></div>
      <div className="growth-scope-tools"><label htmlFor="growth-scope">任务与测试统计范围</label>
        <select id="growth-scope" value={scope} onChange={event => {setSelectedDate(null);setScope(event.target.value as GrowthData['scope']);}}>
          <option value="current">各项目当前已确认需求</option><option value="history">历史累计（含旧需求版本）</option>
        </select>
      </div>
    </div>
    {error && <div className="alert error" role="alert">{error}<button type="button" onClick={() => void load()}>重试</button></div>}
    {loading || (!shown && !error) ? <LoadingState>正在读取{history ? '历史累计记录' : '各项目当前确认版本'}…</LoadingState> : shown && <>
      <p className="growth-scope-note">{shown.disclaimer}</p>
      <section className="editor-panel growth-coverage" aria-label="工程实践记录覆盖">
        <header><h3>工程实践记录覆盖</h3><span>{shown.counts.projects} 个实训项目</span></header>
        <ul>{coverageRows(shown).map(row => <li key={row.name} data-tone={row.tone}>
          <div><strong>{row.name}</strong><span>{row.recorded === null ? '暂不可用' : <><b>{row.recorded}</b> / {row.total}</>}</span></div>
          <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            {Array.from({length: 10}, (_,i) => {
              const fill = Math.min(1,Math.max(0,row.fraction*10-i));
              return <g key={i}><rect className="coverage-track" x={i*10} width="8.4" height="8" rx=".8"/>
                {fill>0 && <rect className="coverage-fill" x={i*10} width={8.4*fill} height="8" rx=".8"/>}</g>;
            })}
          </svg>
          <small>{row.caption}</small>
        </li>)}</ul>
      </section>
      <section className="editor-panel growth-activity" data-surface="focus" aria-label="最近活动">
        <h3>最近活动</h3>
        <p className="muted-text">筛选最近 30 条已保存活动，含历史版本。</p>
        {allDays.length > 1 && activityDays.length > 0 &&
          <ActivityChart days={activityDays} selected={activeDate} onSelect={setSelectedDate}/>}
        <div className="growth-filters" role="group" aria-label="按活动类型筛选">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => chooseType('all')}>全部</button>
          {Object.entries(eventNames).map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => chooseType(key as ActivityFilter)}>{label}</button>)}
        </div>
        <div className="growth-event-count" role="status">{activeDate ? activeDate+' · ' : ''}显示 {events.length} 条活动
          {activeDate && <button type="button" className="text-link" onClick={()=>setSelectedDate(null)}>清除日期</button>}</div>
        {/* New result sets start at the first record even during an in-flight keyboard scroll. */}
        <div id="growth-event-list" key={scope+':'+filter+':'+(activeDate??'all')} tabIndex={events.length ? 0 : undefined} role="region" aria-label="近期活动明细，可滚动查看">{events.length ? <ul className="growth-events">{events.map((event, i) => <li key={`${event.type}-${event.projectId}-${event.at}-${i}`}>
          <span>{eventNames[event.type as keyof typeof eventNames] || '项目活动'}</span>
          <strong>{activityTitle(event)}</strong>
          <button type="button" className="text-link" onClick={() => navigate('/projects/' + encodeURIComponent(event.projectId))}>{event.projectName}</button>
          <time dateTime={event.at}>{new Date(event.at).toLocaleString('zh-CN')}</time>
        </li>)}</ul> : <p className="growth-empty" role="status">{filter === 'all' ? '暂无已保存活动。' : `最近记录中暂无「${eventNames[filter]}」活动。`}</p>}</div>
      </section>
      <section className="editor-panel growth-next" aria-label="下一步建议">
        <h3>下一步建议</h3>
        {history ? <p className="muted-text">切换到当前版本可查看下一步建议。</p> : shown.recommendations.length ?
          <ul className="growth-recommendations">{shown.recommendations.map(item => {
            const action = growthAction(item);
            return <li key={item.code}><div><strong>{item.text}</strong><p>{item.evidence}</p></div>
              <button className="button secondary" type="button" onClick={() => navigate(action.path)}>{action.label}</button>
            </li>;
          })}</ul> : <p className="muted-text">暂无基于当前记录的建议。</p>}
      </section>
      <div className="growth-panels">
        <section className="editor-panel" aria-label="任务与人工登记">
          <h3>{history ? '历史任务状态' : '当前版本任务进度'}</h3>
          <TaskDistribution counts={shown.counts.tasks}/>
        </section>
        <section className="editor-panel" aria-label="审查与测试登记">
          <h3>审查与测试登记</h3>
          <dl className="growth-records">
            <div><dt>已保存代码审查（历史）</dt><dd>{shown.counts.codeReviews} 次</dd></div>
            <div><dt>语法诊断（历史）</dt><dd>{shown.counts.syntaxFindings} 条</dd></div>
            <div><dt>人工通过 / 失败 / 阻塞</dt><dd>{shown.counts.testExecutions.passed} / {shown.counts.testExecutions.failed} / {shown.counts.testExecutions.blocked}</dd></div>
            <div><dt>未执行用例</dt><dd>{shown.counts.testCases - shown.counts.testExecutions.total} 条</dd></div>
          </dl>
          <p className="muted-text">用例状态按最近一次人工登记统计。</p>
        </section>
      </div>

    </>}
  </section>;
}
