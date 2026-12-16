export const eventNames = {
  project_created: '创建项目',
  requirement_confirmed: '确认需求',
  task_status_changed: '更新任务',
  code_reviewed: '代码审查',
  test_recorded: '记录测试',
} as const;

export type ActivityFilter = 'all' | keyof typeof eventNames;
export type GrowthEvent = { type: string; projectId: string; projectName: string; title: string; at: string };
export type GrowthRecommendation = { code: string; text: string; evidence: string; projectId?: string | null };
export type GrowthData = {
  scope: 'current' | 'history';
  counts: {
    projects: number;
    confirmedRequirements: number;
    tasks: { total: number; todo: number; doing: number; review: number; done: number; blocked: number };
    codeReviews: number;
    syntaxFindings: number;
    testCases: number;
    testExecutions: { total: number; passed: number; failed: number; blocked: number };
  };
  coverage?: { requirementsProjects: number; reviewedProjects: number };
  events: GrowthEvent[];
  recommendations: GrowthRecommendation[];
  disclaimer: string;
};

// Translate only the status suffix appended by the API, never user titles.
export function activityTitle({type,title}:Pick<GrowthEvent,'type'|'title'>){
  const labels:Record<string,string>={todo:'待开始',doing:'进行中',review:'待审核',done:'已完成',blocked:'阻塞',passed:'通过',failed:'失败'};
  if(type==='task_status_changed')return title.replace(/：(todo|doing|review|done|blocked) → (todo|doing|review|done|blocked)$/,(_,from,to)=>'：'+labels[from]+' → '+labels[to]);
  if(type==='test_recorded')return title.replace(/：(passed|failed|blocked)$/,(_,result)=>'：'+labels[result]);
  return title;
}

export function filterGrowthEvents(events: GrowthEvent[], filter: ActivityFilter) {
  return filter === 'all' ? events : events.filter(event => event.type === filter);
}

/** Group chart and detail rows by the same local calendar day as their displayed timestamp. */
export function activityDateKey(at: string) {
  const date = new Date(at);
  if (!at || !Number.isFinite(date.getTime())) return null;
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

export function growthActivityDays(events: GrowthEvent[]) {
  const counts = new Map<string, number>();
  for (const { at } of events) {
    const key = activityDateKey(at);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.keys()].sort().map(date => ({ date, count: counts.get(date)! }));
}

export function coverageRows(data: GrowthData) {
  const { counts, coverage } = data;
  return [
    { name: '需求确认', caption: '有已确认需求的项目', recorded: coverage?.requirementsProjects ?? (data.scope === 'current' ? counts.confirmedRequirements : null), total: counts.projects, tone: 'purple' },
    { name: '任务推进', caption: '标记完成的任务', recorded: counts.tasks.done, total: counts.tasks.total, tone: 'purple' },
    { name: '代码审查', caption: '有历史审查记录的项目', recorded: coverage?.reviewedProjects ?? null, total: counts.projects, tone: 'cyan' },
    { name: '测试人工登记', caption: '有人工结果的用例', recorded: counts.testExecutions.total, total: counts.testCases, tone: 'cyan' },
  ].map(row => {
    const { recorded, total } = row;
    const valid = recorded !== null && Number.isInteger(recorded) && Number.isInteger(total) && recorded >= 0 && recorded <= total;
    return { ...row, recorded:valid ? recorded : null, fraction:valid && total > 0 ? recorded / total : 0 };
  });
}

export function growthAction(item: GrowthRecommendation) {
  if (!item.projectId) return { path: '/dashboard', label: '前往项目工作台' };
  const base = '/projects/' + encodeURIComponent(item.projectId);
  switch (item.code) {
    case 'blocked_tasks': return { path: base + '/agent', label: '前往任务规划' };
    case 'syntax_findings': return { path: base + '/reviews', label: '前往代码审查' };
    case 'failed_tests':
    case 'unexecuted_tests': return { path: base + '/tests', label: '前往测试中心' };
    default: return { path: '/dashboard', label: '前往项目工作台' };
  }
}
