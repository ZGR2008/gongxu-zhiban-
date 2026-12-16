import { useEffect, useId, useRef, useState } from 'react';
import { RichContent, CopyButton } from './ContentView';
import { requirementText } from './line-diff';
import { LineDiff } from './LineDiff';
import {UiIcon} from './UiIcon';
import './requirement-history.css';

type Version = { id: string; version: number; content: unknown; status: string; createdAt: string };
export function RequirementHistory({ versions, draft, onRestore, busy, formatDate }: {
  versions: Version[]; draft: string; onRestore: (text: string, onApplied: () => void) => void; busy: boolean; formatDate: (value: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('draft');
  const [view, setView] = useState<'compare' | 'preview'>('compare');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const restoreCancel = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const sourceLabel = useId(); const targetLabel = useId();
  const ordered = [...versions].sort((a, b) => b.version - a.version);
  const versionOptions = open && ordered.map(item => (
    <option key={item.id} value={item.id}>版本 {item.version} · {item.status === 'confirmed' ? '已确认' : '草稿'}</option>
  ));
  const source = ordered.find(item => item.id === sourceId) ?? ordered[0];
  const target = ordered.find(item => item.id === targetId);
  const before = source ? requirementText(source.content) : '';
  const after = targetId === 'draft' ? draft : target ? requirementText(target.content) : '';
  useEffect(() => {
    if (!open) return;
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, [open]);
  useEffect(() => {
    if (!confirmRestore) return;
    restoreCancel.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    restoreCancel.current?.focus({ preventScroll: true });
  }, [confirmRestore]);
  const show = (id: string, mode: 'compare' | 'preview', trigger: HTMLButtonElement) => {
    opener.current = trigger;
    setSourceId(id); setTargetId(mode==='compare' && ordered.length>1 ? ordered[0].id : 'draft'); setView(mode); setConfirmRestore(false); setNotice(''); setOpen(true);
  };
  const resetComparison = () => setConfirmRestore(false);
  return <div className="requirement-history">
    <div className="history-heading"><h3>版本记录</h3>{ordered.length > 0 && <button className="button secondary compare-trigger" type="button" onClick={event => show(ordered[1]?.id ?? ordered[0].id, 'compare', event.currentTarget)}><UiIcon name="compare" size={16}/>比较版本</button>}</div>
    {ordered.length ? <ul className="version-list">{ordered.map(item => <li key={item.id}><button type="button" className="history-version" onClick={event => show(item.id, 'preview', event.currentTarget)}><span>版本 {item.version}<small>{item.status === 'confirmed' ? '已确认' : '草稿'}</small></span><time>{formatDate(item.createdAt)}</time><span className="history-view">查看</span></button></li>)}</ul> : <p>保存后可在这里查看版本记录。</p>}
    {notice && <p className="history-notice" role="status">{notice}</p>}
    <dialog className="history-dialog" ref={dialog} aria-labelledby={headingId} onClose={() => { setOpen(false); if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); }} onCancel={() => setConfirmRestore(false)}>
      {open && <><header className="history-dialog-header"><div><h2 id={headingId}>比较需求版本</h2><p>历史版本只读。按文本行对比，不判断语义或正确性。</p></div><button className="icon-button" type="button" aria-label="关闭需求版本对比" onClick={() => setOpen(false)}><UiIcon name="close" size={17} /></button></header>
        <div className="history-controls"><div className="history-selector"><label htmlFor={sourceLabel}>历史版本</label><select id={sourceLabel} value={source?.id ?? ''} onChange={event => { setSourceId(event.target.value); resetComparison(); }}>{versionOptions}</select></div><div className="history-selector"><label htmlFor={targetLabel}>对比目标</label><select id={targetLabel} value={targetId} disabled={view === 'preview'} onChange={event => { setTargetId(event.target.value); resetComparison(); }}><option value="draft">当前编辑区（含未保存内容）</option>{versionOptions}</select></div><div className="history-view-tabs" role="group" aria-label="版本阅读方式"><button type="button" aria-pressed={view === 'compare'} onClick={() => setView('compare')}>差异对比</button><button type="button" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>版本预览</button></div></div>
        {view === 'compare' ? <LineDiff key={source?.id+'-'+targetId} before={before} after={after} label="需求逐行差异" orientation={`V${source?.version} → ${targetId==='draft'?'当前编辑区':`V${target?.version}`}`}/> : <div className="history-preview" tabIndex={0} role="region" aria-label={`需求版本 ${source?.version} 正文`}><RichContent value={before} /></div>}
        <footer className="history-dialog-footer"><p>复制到编辑区后，需点击“保存需求草稿”才会形成新版本。</p><div><CopyButton value={before} label="复制历史文本"/><button className="button secondary" type="button" disabled={busy || !source || before === draft} onClick={() => setConfirmRestore(true)}>使用此版本编辑</button></div></footer>
        {confirmRestore && <div className="history-restore-confirm" role="group" aria-label="确认替换编辑区"><div><strong>将版本 {source?.version} 放入编辑区？</strong><p>下一步可选择保存、放弃或取消；已保存的历史版本会保留。</p></div><div><button ref={restoreCancel} className="button secondary" type="button" onClick={() => setConfirmRestore(false)}>保留当前编辑</button><button className="button primary" type="button" disabled={busy} onClick={() => { dialog.current?.close(); setOpen(false); setConfirmRestore(false); onRestore(before, () => setNotice(`版本 ${source?.version} 已放入编辑区，尚未保存。`)); }}>替换编辑区内容</button></div></div>}
      </>}
    </dialog>
  </div>;
}
