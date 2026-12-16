import {createTimedAbortSignal} from './components/abort-compat';
import {apiErrorText} from './components/api-errors';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type MouseEventHandler } from 'react';
import { LoadingState } from './components/LoadingState';
import { recoverableLazy as lazy } from './components/recoverable-lazy';
import {AccountSecurity,PasswordForm} from './components/AccountSecurity';
import { RequestScope } from './components/request-scope';
import {checkProjectReceipt,fetchJsonResponse,invalidResponse} from './components/request-transport';
import {ProjectClassroomStatus,useProjectClassroom,notifyProjectEvidenceSaved} from './components/ProjectClassroomStatus';
import {workflowLabels} from './components/project-pulse-model';
import {NavigationIndicator,useRouteMotion} from './components/WorkspaceMotion';
import {QuickTour,useTourPreference} from './components/QuickTour';
import {ToastProvider,useToast} from './components/Toast';
import { EditGuardProvider, useEditGuard, useUnsavedEdit } from './components/EditGuard';
import { useGuardedRoute } from './components/useGuardedRoute';
import { ProjectCreateForm } from './components/ProjectCreateForm';
const Agent = lazy(() => import('./Modules').then(m => ({ default: m.Agent })));
const Knowledge = lazy(() => import('./Modules').then(m => ({ default: m.Knowledge })));
const Growth = lazy(() => import('./Modules').then(m => ({ default: m.Growth })));
const CodeReview = lazy(() => import('./Practice').then(m => ({ default: m.CodeReview })));
const Tests = lazy(() => import('./Practice').then(m => ({ default: m.Tests })));
const Documents = lazy(() => import('./Practice').then(m => ({ default: m.Documents })));
import { AuthOrbit } from './components/AuthOrbit';
import { WorkspacePlanet } from './components/WorkspacePlanet';
import {useTextGeneration,GenerationPreview} from './components/TextGeneration';
import { WorkspaceTools, ProjectExplorer, ProjectNavigation } from './components/WorkspaceTools';
import { UiIcon, type IconName } from './components/UiIcon';
import { MarkdownEditor } from './components/ContentView';
import { DisplaySettings, QuickNavigation } from './components/WorkspaceChrome';
const ProjectPulse = lazy(() => import('./components/ProjectPulse').then(module => ({ default: module.ProjectPulse })));
const RequirementHistory = lazy(() => import('./components/RequirementHistory').then(module => ({ default: module.RequirementHistory })));
const RequirementTrace = lazy(() => import('./components/RequirementTrace').then(m => ({default:m.RequirementTrace})));
const WorkbenchPages = lazy(() => import('./pages/WorkbenchPages'));
const TeachingWorkspace = lazy(() => import('./pages/TeachingWorkspace'));
type TeachingRole='student'|'teacher'|'admin';
const roleLabels={student:'学生',teacher:'教师',admin:'管理员'};

type Project = { id: string; name: string; description: string; status: string; createdAt: string; updatedAt: string };
type Requirement = { id: string; projectId?: string; version: number; content: unknown; status: string; createdAt: string };
type Detail = { project: Project; requirements: Requirement[] };
type Connection = 'checking' | 'online' | 'preparing' | 'offline';

function ConnectionStatus({ connection, onCheck }: { connection: Connection; onCheck: () => void }) {
  const labels: Record<Connection, string> = { checking: '检查服务中', online: '服务可使用', preparing: '数据服务准备中', offline: '服务未连接' };
  return <div className="connection" role="status" aria-live="polite"><span className={`connection-dot ${connection}`} aria-hidden="true" /><span className="connection-label">{labels[connection]}</span><button onClick={onCheck} disabled={connection === 'checking'} type="button" title="重新检查服务" aria-label="重新检查服务"><UiIcon name="refresh" size={13} /></button></div>;
}

function readSession() { try { return localStorage.getItem('gongxu_token') || ''; } catch { return ''; } }
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const session = readSession();
  const {response,data} = await fetchJsonResponse(`/api${path}`, { ...options, headers: { ...(options?.body != null ? { 'Content-Type': 'application/json' } : {}), ...(session ? { Authorization: `Bearer ${session}` } : {}), ...options?.headers } });
  // A reply belongs to the session that started it, even after logout/login in
  // another tab. Do not allow old success callbacks to navigate or populate UI.
  if (session !== readSession()) throw Object.assign(new Error('登录会话已变化，旧请求结果已忽略。'), {code:'session_changed'});
  if (!response.ok) {
    if (response.status === 401 && session && localStorage.getItem('gongxu_token') === session) { localStorage.removeItem('gongxu_token'); window.dispatchEvent(new Event('gongxu:expired')); }
    const result = data as {error?:unknown};
    const code = typeof result.error === 'string' ? result.error : '';
    throw Object.assign(new Error(apiErrorText(code,response.status)), {code,status:response.status});
  }
  if (options?.method?.toUpperCase()==='POST') checkProjectReceipt(path,data,options.body);
  if (options?.method && /^(POST|PUT|PATCH|DELETE)$/i.test(options.method)) {
    const project = path.match(/^\/projects\/([^/]+)\/(?:requirements|agent|tasks|test-cases|documents|trace|long-plan)(?:\/|$)/);
    if (project) notifyProjectEvidenceSaved(project[1]);
  }
  return data as T;
}

const nav = [
  { icon: 'dashboard', title: '项目工作台', route: '/dashboard' },
  { icon: 'projects', title: '我的项目', route: '/projects' },
  { icon: 'layers', title: '实训任务库', route: '/missions' },
  { icon: 'knowledge', title: '知识库', route: '/knowledge' },
  { icon: 'activity', title: '运行记录', route: '/runs' },
  { icon: 'delivery', title: '交付检查', route: '/delivery' },
  { icon: 'growth', title: '学习成长', route: '/growth' },
];

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}
function textContent(content: unknown) {
  if (typeof content === 'string') return content;
  if (content && typeof content === 'object' && 'text' in content && typeof content.text === 'string') return content.text;
  return JSON.stringify(content, null, 2);
}
function message(error: unknown) { return error instanceof Error ? error.message : '发生未知错误，请稍后重试。'; }

function BrandLink({href, onClick}: {href: string; onClick?: MouseEventHandler<HTMLAnchorElement>}) {
  return (
    <a className="brand" href={href} onClick={onClick} aria-label="工序智伴 软件工程实训台">
      <img className="brand-mark" src="/brand/logo-mark-64.png" srcSet="/brand/logo-mark-64.png 64w, /brand/apple-touch-icon.png 180w" sizes="36px" width="36" height="36" alt="" />
      <span className="brand-copy"><strong>工序智伴</strong><small>软件工程实训台</small></span>
    </a>
  );
}

function Auth({ onAuthenticated, connection, onCheck, connectionReason }: { onAuthenticated: (token: string) => void; connection: Connection; onCheck: () => void; connectionReason:string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const {protect}=useEditGuard();
  const pending=useRef(false);
  const loginScope=useRef(new RequestScope());
  useEffect(()=>()=>loginScope.current.cancel(),[]);
  function switchMode(next:'login'|'register'){
    if(next===mode||pending.current)return;
    protect(()=>{setMode(next);setPassword('');setError('');},'password-reset');
  }
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();if(pending.current)return;
    const ticket=loginScope.current.begin(mode);pending.current=true;setBusy(true);setError('');
    try { const result = await request<{ token: string }>(`/auth/${mode}`, { method: 'POST', signal:ticket.signal, body: JSON.stringify({ email: email.trim(), password, ...(mode === 'register' ? { name: name.trim() } : {}) }) });
      if(!loginScope.current.accepts(ticket,mode))return;
      if(typeof result.token!=='string'||!result.token.trim())throw invalidResponse();
      try{localStorage.setItem('gongxu_token',result.token);}catch{throw new Error('浏览器无法保存会话，请允许此站点使用本地存储后再登录。');}
      onAuthenticated(result.token);
    } catch (err) {if(!ticket.signal.aborted)setError(message(err));}
    finally {if(!ticket.signal.aborted){pending.current=false;setBusy(false);}}
  }
  return <div className="auth-page"><div className="auth-intro"><BrandLink href="/" /><div className="auth-story"><h1>从需求原文，<br/>追到交付记录。</h1><ol className="auth-principles">{['需求确认','人工复核','交付检查'].map((step,index)=><li key={step}>{index > 0 && <UiIcon name="arrow" size={13} />}{step}</li>)}</ol><AuthOrbit/></div><ul className="auth-capabilities">{['六步人工把关','UTF-16 原文溯源','冻结快照行级 Diff'].map(label=><li key={label}>{label}</li>)}</ul></div><div className="auth-main"><div className="auth-form" data-surface="focus"><h2>{mode === 'login' ? '欢迎回来' : '创建你的账号'}</h2><p>{mode === 'login' ? '登录工作空间，继续你的项目实践。' : '填写姓名、邮箱和密码，创建你的实训账号。'}</p><ConnectionStatus connection={connection} onCheck={onCheck} />{connection === 'offline' && <p role="status">{connectionReason}</p>}{connection === 'preparing' && <p role="status">数据服务暂未就绪，请稍后重新检查，再登录或注册。</p>}<div className="auth-tabs"><button type="button" aria-pressed={mode==='login'} disabled={busy} className={mode === 'login' ? 'selected' : ''} onClick={()=>switchMode('login')}>登录</button><button type="button" aria-pressed={mode==='register'} disabled={busy} className={mode === 'register' ? 'selected' : ''} onClick={()=>switchMode('register')}>注册</button></div>{error && <div className="alert error" role="alert">{error}</div>}<form onSubmit={submit}>{mode === 'register' && <><label htmlFor="auth-name">姓名</label><input id="auth-name" value={name} onChange={e => setName(e.target.value)} required maxLength={80} autoComplete="name" placeholder="你的名字"/></>}<label htmlFor="email">邮箱</label><input id="email" type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com"/><label htmlFor="password">密码</label><input id="password" type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={10} maxLength={128} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="至少 10 位"/><button type="submit" className="button primary auth-submit" disabled={busy || connection !== 'online'}>{busy ? '处理中…' : mode === 'login' ? '登录工作空间' : '注册并进入'}</button></form>{mode==='login'&&<details className="password-recovery"><summary>使用管理员提供的重置码</summary><PasswordForm request={request} reset/></details>}<p className="auth-help">项目数据与当前账号关联保存。请勿使用重要密码进行公开演示。</p></div></div></div>;
}

export default function App() {
  const [token, setToken] = useState(readSession);
  useEffect(() => {
    const onExpired = () => setToken('');
    const onStorage = (event: StorageEvent) => { if (event.key === 'gongxu_token' || event.key === null) setToken(readSession()); };
    window.addEventListener('gongxu:expired', onExpired); window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener('gongxu:expired', onExpired); window.removeEventListener('storage', onStorage); };
  }, []);
  // All caches, pending UI callbacks and editor registrations belong to one
  // session. A different account must never reuse the previous workspace state.
  return <EditGuardProvider key={token || 'signed-out'}><ToastProvider><Workspace token={token} onAuthenticated={setToken} /></ToastProvider></EditGuardProvider>;
}
function Workspace({token,onAuthenticated}:{token:string;onAuthenticated:(token:string)=>void}) {
  const notify=useToast();
  const tour=useTourPreference();
  const [roles,setRoles]=useState<TeachingRole[]>(['student']);
  const [roleError,setRoleError]=useState('');
  const [rolesVerified, setRolesVerified] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavToggle = useRef<HTMLButtonElement>(null);
  const [activeRole,setActiveRole]=useState<TeachingRole>('student');
  const roleRead=useRef(new RequestScope());
  const refreshRoles=useCallback(async()=>{
    const scope=roleRead.current,ticket=scope.begin('roles');
    try{
      const d=await request<{roles:TeachingRole[]}>('/teaching/me',{signal:ticket.signal});
      if(!scope.accepts(ticket,'roles'))return;
      if(!Array.isArray(d.roles)||d.roles.some(r=>!['student','teacher','admin'].includes(r)))throw invalidResponse();
      setRoles(d.roles);setRolesVerified(true);setRoleError('');
      setActiveRole(current=>d.roles.includes(current)?current:'student');
    }catch{
      if(!scope.accepts(ticket,'roles'))return;
      setRoles(['student']);setRolesVerified(false);setActiveRole('student');setRoleError('授权状态暂不可用，请刷新核对。');
    }
  },[]);
  useEffect(()=>{if(!token)return;void refreshRoles();return()=>roleRead.current.cancel();},[token,refreshRoles]);
  const [connection, setConnection] = useState<Connection>('checking');
  const [connectionReason,setConnectionReason]=useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const actionAlert=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(error&&!document.querySelector('dialog[open]'))actionAlert.current?.scrollIntoView({block:'nearest',behavior:'instant'});
  },[error]);
  const [showCreate, setShowCreate] = useState(false);
  function openCreate() {
    if (showCreate) document.getElementById('name')?.focus();
    else setShowCreate(true);
  }
  useEffect(() => {
    if (!showCreate) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.getElementById('create-title')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    document.getElementById('name')?.focus({ preventScroll: true });
    return () => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); };
  }, [showCreate]);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState('');
  const [requirementNeedsRefresh, setRequirementNeedsRefresh] = useState(false);
  const [notice, setNotice] = useState('');
  const [aiStatus, setAiStatus] = useState<'checking' | 'ready' | 'unconfigured' | 'unavailable'>('checking');
  const [aiModel, setAiModel] = useState('');
  const aiBlockReason = aiStatus === 'ready' ? null : aiStatus === 'checking' ? '正在检查模型配置…' : aiStatus === 'unconfigured' ? '未配置模型，AI 生成暂不可用。' : '暂时无法读取模型状态，AI 生成暂不可用。';
  const detailScope = useRef(new RequestScope());
  const projectScope = useRef(new RequestScope());
  const activeProject = useRef<string | undefined>(location.pathname.match(/^\/projects\/([^/]+)/)?.[1]);
  const draftOwner = useRef<string | undefined>(undefined);
  const baselineDraft = useRef('');
  const savePending = useRef<Promise<boolean> | null>(null);
  const confirmationPending = useRef<{owner:string} | null>(null);
  const operationEpoch = useRef(0);
  useEffect(() => () => { detailScope.current.cancel(); projectScope.current.cancel(); operationEpoch.current++; }, []);
  const { protect } = useEditGuard();
  const { path: routePath, navigate } = useGuardedRoute(next => {
    setMobileNavOpen(false);
    const owner = next.match(/^\/projects\/([^/]+)/)?.[1];
    if (owner !== activeProject.current) {
      operationEpoch.current++;
      detailScope.current.cancel(); projectScope.current.cancel();
      draftOwner.current = undefined; setDetail(null); setDraft(''); setSaving(false);
      savePending.current = null;
      setRequirementNeedsRefresh(false);
    }
    activeProject.current = owner;
    setError(''); setNotice(''); setShowCreate(false);
  });
  // The explicit portal shares the dashboard destination once its session is authenticated.
  const path = routePath === '/login' ? '/dashboard' : routePath;
  const match = path.match(/^\/projects\/([^/]+)(?:\/(requirements|agent|reviews|tests|documents))?\/?$/);
  const projectId = match?.[1];
  const classroom=useProjectClassroom(request,token?projectId:undefined,path);
  const isRequirements = match?.[2] === 'requirements';
  const isAgent = match?.[2] === 'agent';
  const isReview = match?.[2] === 'reviews';
  const isTests = match?.[2] === 'tests';
  const isDocuments = match?.[2] === 'documents';
  const isKnowledge = path === '/knowledge';
  const isGrowth = path === '/growth';
  const isList = path === '/projects';
  const teachingRole:TeachingRole|null=path==='/classroom'?'student':path==='/teaching'?'teacher':path==='/admin'?'admin':null;
  useEffect(()=>{if(teachingRole&&roles.includes(teachingRole))setActiveRole(teachingRole);},[teachingRole,roles]);
  const visibleNav=[{icon:'layers',title:activeRole==='teacher'?'教学工作台':activeRole==='admin'?'管理工作台':'班级实训',route:activeRole==='teacher'?'/teaching':activeRole==='admin'?'/admin':'/classroom'},...nav];
  const deliveryPath = /^\/delivery(?:\/[^/]+)?\/?$/.test(path);
  const isWorkbenchPage = path === '/missions' || /^\/missions\/[^/]+\/?$/.test(path) || path === '/missions/' || path === '/runs' || deliveryPath;
  const knownRoute = Boolean(projectId || teachingRole || isKnowledge || isGrowth || isList || isWorkbenchPage || path === '/' || path === '/dashboard');
  const contentMotion = useRouteMotion(path);
  const activeNavRoute = isList || projectId ? '/projects' : path.startsWith('/missions') ? '/missions' : deliveryPath ? '/delivery' : isKnowledge || isGrowth || isWorkbenchPage ? path : '/dashboard';
  const pageTitle = projectId ? (isRequirements ? '需求分析' : isAgent ? 'Agent 任务规划' : isReview ? '代码审查' : isTests ? '测试中心' : isDocuments ? '文档中心' : '项目概览') : path.startsWith('/missions') ? '实训任务库' : path === '/runs' ? '运行记录' : deliveryPath ? '交付检查' : isKnowledge ? '知识库' : isGrowth ? '学习成长' : isList ? '我的项目' : '项目工作台';

  const healthRead=useRef(new RequestScope());
  const checkHealth = useCallback(async () => {
    const scope=healthRead.current,ticket=scope.begin('health');
    setConnection('checking');
    const get = async <T,>(path:string) => {
      const deadline=createTimedAbortSignal(ticket.signal,8000);
      try{return await request<T>(path,{signal:deadline.signal});}finally{deadline.cleanup();}
    };
    for(let attempt=0;attempt<2;attempt++){
      try {
        const health=await get<{status:string;service:string}>('/health');
        if(health.status!=='ok'||health.service!=='gongxu-api')throw invalidResponse();
        const ready=await get<{status:string}>('/ready');
        if(scope.accepts(ticket,'health')){setConnectionReason('');setConnection(ready.status==='ready'?'online':'preparing');}
        return;
      } catch(error) {
        if(!scope.accepts(ticket,'health'))return;
        if(attempt===0){await new Promise(resolve=>setTimeout(resolve,600));if(!scope.accepts(ticket,'health'))return;continue;}
        const e=error as {code?:string;status?:number;name?:string};
        setConnectionReason(e.status && e.status>=400 && e.status<=599 ? '接口返回异常状态（HTTP '+e.status+'）' : e.code==='request_timeout'||e.name==='TimeoutError' ? '请求超时，请检查网络后重试。' : '网络连接失败，请检查网络或证书后重试。');
        setConnection('offline');
      }
    }
  }, []);
  useEffect(() => { void checkHealth();return()=>healthRead.current.cancel(); }, [checkHealth]);
  useEffect(()=>{const retry=()=>{if((connection==='offline'||connection==='preparing')&&document.visibilityState==='visible')void checkHealth();};window.addEventListener('online',retry);document.addEventListener('visibilitychange',retry);return()=>{window.removeEventListener('online',retry);document.removeEventListener('visibilitychange',retry);};},[connection,checkHealth]);
  const loadProjects = useCallback(async () => {
    const ticket = projectScope.current.begin('list');
    setLoading(true); setError('');
    const current = () => projectScope.current.accepts(ticket, activeProject.current ? undefined : 'list');
    try {
      const data = await request<{ projects: Project[] }>('/projects', { signal: ticket.signal });
      if (!current()) return;
      if (!Array.isArray(data.projects) || data.projects.some(row=>!row || typeof row.id!=='string' || typeof row.name!=='string' || typeof row.description!=='string' || typeof row.updatedAt!=='string')) throw invalidResponse();
      setProjects(data.projects);
    }
    catch (err) { if (current()) setError(message(err)); }
    finally { if (current()) setLoading(false); }
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    if (activeProject.current !== id) return;
    const ticket = detailScope.current.begin(id);
    const current = () => detailScope.current.accepts(ticket, activeProject.current);
    draftOwner.current = undefined;
    setLoading(true); setError(''); setDetail(null);
    setRequirementNeedsRefresh(false);
    try {
      const data = await request<Detail>(`/projects/${encodeURIComponent(id)}`, { signal: ticket.signal });
      if (!current()) return;
      if (!data.project || typeof data.project.name!=='string' || typeof data.project.description!=='string' || !Array.isArray(data.requirements) || data.requirements.some(row=>!row || typeof row.id!=='string' || !Number.isInteger(row.version) || typeof row.status!=='string'||row.content==null||(row.projectId!==undefined&&row.projectId!==id))) throw invalidResponse();
      if (data.project.id !== id) throw new Error('项目响应归属不一致，已阻止载入。请重新读取。');
      const text = data.requirements[0] ? textContent(data.requirements[0].content) : data.project.description;
      draftOwner.current = id; baselineDraft.current = text;
      setDetail(data); setDraft(text);
    } catch (err) { if (current()) setError(message(err)); }
    finally { if (current()) setLoading(false); }
  }, []);
  useEffect(() => { if (!token || !knownRoute || isKnowledge || isGrowth) return; if (projectId) void loadDetail(projectId); else void loadProjects(); }, [token, projectId, knownRoute, isKnowledge, isGrowth, loadDetail, loadProjects]);
  useEffect(() => {
    if (!token || !projectId) return;
    setAiStatus('checking');
    const controller = new AbortController();
    request<{ configured: boolean; model?: string }>('/ai/status', { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setAiStatus(result.configured === true ? 'ready' : result.configured === false ? 'unconfigured' : 'unavailable');
      setAiModel(result.model || '');
    }).catch(() => { if (!controller.signal.aborted) setAiStatus('unavailable'); });
    return () => controller.abort();
  }, [token, projectId]);

  function persistRequirement(): Promise<boolean> {
    if (savePending.current) return savePending.current;
    if (saving) { setError('当前操作尚未结束，请等待后再保存。'); return Promise.resolve(false); }
    const owner = draftOwner.current, original = draft, content = draft.trim();
    if (!owner || owner !== projectId || owner !== activeProject.current || detail?.project.id !== owner || !content) {
      setError('需求内容与当前项目尚未对应，已阻止保存。请等待项目读取完成。'); return Promise.resolve(false);
    }
    setSaving(true); setError(''); setNotice('');
    const generation = detailScope.current.begin(owner);
    const current = () => detailScope.current.accepts(generation, activeProject.current) && draftOwner.current === owner;
    const pending: Promise<boolean> = (async () => {
      try {
        const result = await request<{ requirement: Requirement }>(`/projects/${encodeURIComponent(owner)}/requirements`, { method: 'POST', body: JSON.stringify({ content }) });
        if (!current()) return false;
        baselineDraft.current = content;
        setDraft(value => value === original ? content : value);
        setDetail(value => value?.project.id === owner ? { ...value, requirements: [result.requirement, ...value.requirements] } : value);
        setRequirementNeedsRefresh(false); setNotice('需求草稿已保存为新版本。'); notify('需求草稿已保存为新版本。'); return true;
      } catch (err) { if (current()) setError(message(err)); return false; }
      finally { if (current()) { setSaving(false); savePending.current = null; } }
    })();
    savePending.current = pending; return pending;
  }
  async function saveRequirement(event: FormEvent) { event.preventDefault(); await persistRequirement(); }
  useUnsavedEdit('requirement', { label: '需求草稿', dirty: Boolean(token && isRequirements && draftOwner.current === projectId && draft !== baselineDraft.current), save: persistRequirement });
  const analysisLimit = 10_000;
  const ideaLength = draft.trim().length;
  const analysisBlocked = ideaLength > analysisLimit;
  const analysis=useTextGeneration(token+'|'+path);
  async function analyze() {
    if (!projectId || !draft.trim() || saving || draftOwner.current !== projectId || detail?.project.id !== projectId) return;
    if (analysisBlocked) { setError('AI 分析最多接收 10,000 字符，仍可保存完整草稿。'); return; }
    setSaving(true); setError(''); setNotice('');
    const epoch = ++operationEpoch.current, snapshot = draft;
    const current = () => epoch === operationEpoch.current && activeProject.current === projectId;
    try {
      const result = await analysis.run<{ model: string; requirement: Requirement }>(request,`/projects/${encodeURIComponent(projectId)}/requirements/analyze`, { method: 'POST', body: JSON.stringify({ idea: snapshot.trim() }) });
      if (!current()) return;
      notifyProjectEvidenceSaved(projectId);
      const generated = textContent(result.requirement.content); baselineDraft.current = generated; setRequirementNeedsRefresh(false);
      setDetail(value => value?.project.id === projectId ? { ...value, requirements: [result.requirement, ...value.requirements] } : value);
      setDraft(value => value === snapshot ? generated : value);
      setNotice(`AI 需求分析草稿已保存（${result.model}），建议未经运行验证。等待期间继续输入的内容会保留；可在版本记录中查看生成稿。`);
    } catch (err) { if (current()) setError(message(err)); }
    finally { if (current()) setSaving(false); }
  }
  async function confirmRequirement() {
    const latest = detail?.requirements[0];
    if (!projectId || !latest || saving || requirementNeedsRefresh || confirmationPending.current?.owner === projectId || detail?.project.id !== projectId || draftOwner.current !== projectId || draft !== textContent(latest.content)) return;
    const pending = {owner:projectId}; confirmationPending.current = pending;
    setSaving(true); setError(''); setNotice('');
    const epoch = ++operationEpoch.current;
    const current = () => epoch === operationEpoch.current && activeProject.current === projectId;
    try {
      const result = await request<{ requirement: Requirement }>(`/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(latest.id)}/confirm`, {method:'POST', body:JSON.stringify({expectedContent:textContent(latest.content)})});
      if (current()) { setDetail(value => value?.project.id === projectId ? {...value, requirements:value.requirements.map(row => row.id === latest.id ? result.requirement : row)} : value); setNotice('需求版本已确认。'); notify('需求版本已确认。'); }
    } catch (err) {
      if (current()) {
        setError(message(err));
        if (['requirement_content_changed','requirement_newer_draft_exists','requirement_snapshot_required','not_found_or_confirmed'].includes((err as {code?:string}).code ?? '')) setRequirementNeedsRefresh(true);
      }
    } finally {
      if (confirmationPending.current === pending) confirmationPending.current = null;
      if (current()) setSaving(false);
    }
  }
  async function logout() { try { await request('/auth/logout', { method: 'POST' }); } catch { /* Local logout remains available if the service is offline. */ } finally { if(readSession()===token){detailScope.current.cancel(); projectScope.current.cancel(); localStorage.removeItem('gongxu_token'); onAuthenticated('');} } }
  const link = (event: React.MouseEvent<HTMLAnchorElement>, to: string) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) { event.preventDefault(); navigate(to); } };

  if (!knownRoute) return <main className="route-not-found">
    <section className="editor-panel"><span className="small-tag">404</span><h1>页面未找到</h1>
      <p>这个地址没有对应的工作区。可以返回项目工作台重新选择。</p>
      <button type="button" className="button secondary" onClick={() => navigate('/dashboard')}>返回项目工作台</button>
    </section>
  </main>;
  if (!token) return <Auth onAuthenticated={session=>{
    if (routePath === '/login') history.replaceState(history.state,'','/dashboard');
    onAuthenticated(session);
  }} connection={connection} connectionReason={connectionReason} onCheck={() => void checkHealth()} />;
  return <div className="app-shell">
    <a className="skip-to-main" href="#workspace-main" tabIndex={0} onClick={event=>{event.preventDefault();document.getElementById('workspace-main')?.focus();}}>跳到主要内容</a>
    <aside className="sidebar" aria-label="工作空间导航" data-mobile-open={mobileNavOpen} onKeyDown={event => {
      if (event.key === 'Escape' && mobileNavOpen && !event.defaultPrevented && !document.querySelector('dialog[open]')) { setMobileNavOpen(false); mobileNavToggle.current?.focus(); }
    }}>
      <BrandLink href="/dashboard" onClick={e => link(e, '/dashboard')} />
      <button type="button" className="mobile-nav-toggle" ref={mobileNavToggle} aria-expanded={mobileNavOpen} aria-controls="workspace-navigation" onClick={() => setMobileNavOpen(value => !value)}><UiIcon name="list" size={17} />{mobileNavOpen ? '收起导航' : '工作区导航'}</button>
      <div className="sidebar-navigation" id="workspace-navigation">
      <div className="teaching-role"><label htmlFor="workspace-role">当前工作身份</label><div className="role-choice"><span className="role-compact-label" aria-hidden="true">{roleLabels[activeRole]}</span><select id="workspace-role" value={activeRole} onChange={e=>{const next=e.target.value as TeachingRole;if(roles.includes(next))navigate(next==='teacher'?'/teaching':next==='admin'?'/admin':'/classroom');}}>{roles.map(r=><option key={r} value={r}>{roleLabels[r]}</option>)}</select></div>{roleError&&<p role="status">{roleError}</p>}<button type="button" aria-label="刷新已授权身份" title="刷新已授权身份" onClick={()=>void refreshRoles()}><span className="role-refresh-full">刷新已授权身份</span><span className="role-refresh-short" aria-hidden="true">刷新</span></button></div>
      <nav className="side-nav" aria-label="主导航"><NavigationIndicator axis="vertical" active={teachingRole?path:activeNavRoute}/>{visibleNav.map(item => <a key={item.title} className={item.route === (teachingRole?path:activeNavRoute) ? 'nav-item active' : 'nav-item'} aria-current={item.route === (teachingRole?path:activeNavRoute) ? 'page' : undefined} aria-label={item.title} title={item.title} href={item.route} onClick={e => link(e, item.route)}><span className="nav-icon"><UiIcon name={item.icon as IconName} size={19} /></span><span className="nav-title">{item.title}</span></a>)}</nav>
      <div className="sidebar-footer-actions">
        <AccountSecurity request={request} onChanged={()=>{if(readSession()===token){localStorage.removeItem('gongxu_token');onAuthenticated('');}}}/>
        <button type="button" className="logout-button" aria-label="退出登录" title="退出登录" onClick={() => protect(() => void logout())}><span className="sidebar-action-label">退出登录</span><span className="sidebar-action-icon"><UiIcon name="logout" size={16} /></span></button>
      </div>
      </div>
    </aside>
    <main className="main-area" id="workspace-main" tabIndex={-1} aria-labelledby="workspace-page-title">
      <header className="topbar"><div><h1 id="workspace-page-title">{teachingRole==='admin'?'管理工作台':teachingRole?`${roleLabels[teachingRole]}工作台`:pageTitle}</h1></div><div className="header-tools"><QuickNavigation roles={rolesVerified ? roles : []} request={request} projects={loading ? [] : detail && projectId ? [detail.project, ...projects.filter(project => project.id !== detail.project.id)] : projects} projectId={projectId} navigate={navigate} onCreate={openCreate} />{!tour.hidden && <QuickTour project={projectId?(detail?.project.id===projectId?detail.project:undefined):projects.find(p=>deliveryPath&&path.split('/')[2]===p.id)??projects[0]} path={path} teacher={rolesVerified&&roles.includes('teacher')} navigate={navigate} onDismiss={()=>tour.setHidden(true)}/>}<DisplaySettings tourHidden={tour.hidden} onTourChange={tour.setHidden} /><ConnectionStatus connection={connection} onCheck={() => void checkHealth()} /></div></header>
      <div className="content" data-creating={showCreate || undefined} ref={contentMotion}>

        {teachingRole&&(!rolesVerified&&!roleError ? <LoadingState>正在核对工作身份…</LoadingState>
          : roles.includes(teachingRole) ? <Suspense fallback={<LoadingState>正在准备教学工作台…</LoadingState>}><TeachingWorkspace key={teachingRole} request={request} role={teachingRole} navigate={navigate}/></Suspense>
          : <div className="state-block" role="alert">{roleError||'当前账号未获此身份授权。切换身份不会授予权限。'} <button className="text-link" type="button" onClick={()=>void refreshRoles()}>重新核对身份</button></div>)}

        {!teachingRole && !projectId && !isKnowledge && !isGrowth && !isWorkbenchPage && <>
          <section className="hero hero--cosmic">
            <div className="hero-copy">
              <h2>从需求到交付</h2>
              <p>在项目中确认需求、规划任务、登记测试结果，逐项核对交付证据。</p>
              <div className="hero-actions"><button type="button" className={showCreate ? "button secondary" : "button primary"} aria-expanded={showCreate} aria-controls={showCreate ? "project-create" : undefined} onClick={openCreate}>创建实训项目 <UiIcon name="plus" size={16}/></button>{!isList && <button type="button" className="button secondary" onClick={()=>navigate(activeRole==='teacher'?'/teaching':activeRole==='admin'?'/admin':'/classroom')}>进入{activeRole==='teacher'?'教学工作台':activeRole==='admin'?'管理工作台':'班级实训'} <UiIcon name="arrow" size={15}/></button>}</div>
            </div>
            <WorkspacePlanet />
          </section>
          {!isList && <WorkspaceTools request={request} projects={projects} loading={loading} unavailable={Boolean(error)} navigate={navigate} onCreate={openCreate} />}
          <div className="section-heading"><div><h2>{isList ? '全部项目' : '实训项目'}</h2></div>{!isList && <a href="/projects" onClick={e => link(e, '/projects')} className="text-link">查看全部</a>}</div>
        </>}
        {error && <div className="alert error" role="alert" ref={actionAlert}><div><strong>操作未完成</strong><p>{error}</p></div><button type="button" onClick={() => protect(() => projectId ? void loadDetail(projectId) : void loadProjects())}>{projectId&&detail?'重新读取':'重试'}</button></div>}
        {notice && <div className="alert success" role="status">{notice}</div>}
        {showCreate && <ProjectCreateForm request={request} onCreated={project=>{projectScope.current.cancel();setProjects(rows=>[project,...rows.filter(row=>row.id!==project.id)]);if(!activeProject.current)setLoading(false);}} onOpen={project=>navigate(`/projects/${project.id}`)} onClose={()=>setShowCreate(false)}/>}
        {isKnowledge && <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><Knowledge request={request} /></Suspense>}
        {isGrowth && <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><Growth request={request} navigate={navigate} /></Suspense>}
        {isWorkbenchPage && <Suspense fallback={<LoadingState>正在准备工作页面…</LoadingState>}><WorkbenchPages path={path} request={request} projects={projects} loading={loading} unavailable={Boolean(error)} navigate={navigate}/></Suspense>}
        {!teachingRole && !isKnowledge && !isGrowth && !isWorkbenchPage && (loading ? <LoadingState>正在读取项目数据…</LoadingState> : !error && !projectId && (projects.length ? <ProjectExplorer projects={projects} all={isList} navigate={navigate} onCreate={openCreate} /> : <div className="empty-state"><span className="empty-icon"><UiIcon name="projects" size={24} /></span><h3>暂无实训项目</h3><p>创建项目后，可以保存需求草稿并开始实训。</p><button type="button" className="button secondary" onClick={openCreate}>创建项目</button></div>))}
        {!loading && detail && projectId && detail.project.id === projectId && <><div className="breadcrumb"><a href="/projects" onClick={e => link(e, '/projects')}>我的项目</a><span>/</span><a href={`/projects/${projectId}`} onClick={e => link(e, `/projects/${projectId}`)}>{detail.project.name}</a>{isRequirements && <><span>/</span>需求分析</>}{isAgent && <><span>/</span>Agent 任务规划</>}{isReview && <><span>/</span>代码审查</>}{isTests && <><span>/</span>测试中心</>}{isDocuments && <><span>/</span>文档中心</>}</div>
          <section className="detail-heading project-context-heading" data-review={isReview || undefined}><div><h2>{detail.project.name}</h2><p>{isRequirements ? '保存草稿会新建需求版本，可对照查看历次修改。' : isAgent ? '查看真实规划、执行过程与人工审核结果。' : isReview || isTests || isDocuments ? '围绕当前项目开展工程实践。' : detail.project.description || '这个项目还没有填写简介。'}</p></div><span className="status-pill">{detail.project.status === 'archived' ? '已归档' : '进行中'}</span></section>
          <ProjectClassroomStatus key={projectId} state={classroom} navigate={navigate}/>
          <ProjectNavigation projectId={projectId} path={path} navigate={navigate} />
          {isRequirements ? <div className="requirements-layout"><form className="editor-panel" onSubmit={saveRequirement}><div className="panel-heading"><div><h3>需求草稿</h3><p>描述目标用户、希望解决的问题和主要功能。</p></div><span className="small-tag">人工编辑</span></div><label className="sr-only" htmlFor="requirement">需求内容</label><MarkdownEditor id="requirement" value={draft} onChange={setDraft} maxLength={50000} placeholder="例如：为校园学生提供闲置物品发布、搜索和联系卖家的服务…" required /><div className="form-actions"><span id="analysis-limits" role="status" className="muted-text">
            {analysisBlocked ? '已超出 AI 分析的 10,000 字符上限，仍可保存完整草稿。' : '保存会新建版本，草稿最多 50,000 字符。AI 分析限 10,000 字符。'}
            {ideaLength > 20_000 && '需求超过 20,000 字符，保存并确认后请到 Agent 页分段规划。'}
          </span><button className="button secondary" type="button" aria-describedby="analysis-limits" onClick={() => protect(() => void analyze())} disabled={saving || !ideaLength || analysisBlocked || aiStatus !== 'ready'}>AI 分析</button><button className="button primary" type="submit" disabled={saving || !draft.trim()}>{saving ? '处理中…' : '保存需求草稿'}</button></div><GenerationPreview generation={analysis}/></form><aside className="context-panel" aria-label="AI 导师与需求版本"><div className="mentor-heading"><UiIcon name="mentor" size={22} /><h3>AI 项目导师</h3></div><p>根据项目说明生成需求草稿，结果需要由你检查、修改和确认。</p><span className="small-tag model-status" role="status">{aiBlockReason ?? `模型已配置${aiModel ? ` · ${aiModel}` : ''}`}</span>{detail.requirements[0]?.status === 'draft' && <div className="confirm-wrap"><p>请先保存修改，再确认最新版本。</p><button type="button" className="button secondary" onClick={() => void confirmRequirement()} disabled={saving || requirementNeedsRefresh || draft !== textContent(detail.requirements[0].content)}>确认最新版本</button></div>}<div className="confirm-wrap"><button type="button" className="button secondary" disabled={saving} onClick={() => protect(() => void loadDetail(projectId))}>重新读取需求</button>{requirementNeedsRefresh && <p role="status">服务端需求已变化。当前编辑保留，重新读取前会先询问如何处理未保存内容。</p>}</div><div className="context-divider"/><Suspense fallback={<LoadingState section>正在准备视图…</LoadingState>}><RequirementHistory key={projectId} versions={detail.requirements} draft={draft} onRestore={(content,onApplied)=>protect(()=>{setDraft(content);onApplied();})} busy={saving} formatDate={formatDate} /></Suspense></aside></div> : isAgent ? <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><Agent aiBlockReason={aiBlockReason} key={projectId} request={request} projectId={projectId} requirements={detail.requirements} onRefreshProject={() => protect(() => void loadDetail(projectId))} /></Suspense> : isReview ? <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><CodeReview key={projectId} request={request} projectId={projectId} requirements={detail.requirements} /></Suspense> : isTests ? <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><Tests aiBlockReason={aiBlockReason} key={projectId} request={request} projectId={projectId} requirements={detail.requirements} /></Suspense> : isDocuments ? <Suspense fallback={<LoadingState section>正在准备工作区…</LoadingState>}><Documents aiBlockReason={aiBlockReason} key={projectId} request={request} projectId={projectId} requirements={detail.requirements} /></Suspense> : <><Suspense fallback={<LoadingState section>正在准备视图…</LoadingState>}><ProjectPulse key={projectId} request={request} projectId={projectId} projectName={detail.project.name} requirements={detail.requirements} navigate={navigate} /></Suspense></>}
          {isRequirements && <Suspense fallback={<LoadingState compact>正在准备追踪视图…</LoadingState>}><RequirementTrace key={projectId} request={request} projectId={projectId} versionId={detail.requirements.find(r=>r.status==='confirmed')?.id}/></Suspense>}
        </>}
        {!teachingRole && !projectId && !isKnowledge && !isGrowth && !isWorkbenchPage && <section className="process"><div><h2>工程实训流程</h2></div><div className="process-grid">{workflowLabels.map((item, i) => <div key={item}><span>0{i + 1}</span><strong>{item}</strong><small>{i === 0 ? '需求草稿已开放' : '已开放'}</small></div>)}</div></section>}
      </div>
      <footer className="workspace-footer"><span>工序智伴 · AI 软件工程实训平台</span></footer>
    </main>
  </div>;
}

