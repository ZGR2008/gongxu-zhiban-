import {useDisclosureMotion} from './WorkspaceMotion';
import {useState} from 'react';
import {UiIcon} from './UiIcon';
import {workflowRoute} from './project-pulse-model';
import './workflow-extras.css';

const storageKey='gongxu-tour-hidden';
export function useTourPreference() {
  const [hidden,setHidden]=useState(()=>{
    try { return localStorage.getItem(storageKey)==='true'; } catch { return false; }
  });
  return {hidden,setHidden(value:boolean){
    try { localStorage.setItem(storageKey,String(value)); } catch { /* Keep the current view usable without storage. */ }
    setHidden(value);
  }};
}

export function QuickTour({project,path,teacher,navigate,onDismiss}:{
  project:{id:string;name:string}|undefined;
  path:string;teacher:boolean;navigate:(path:string)=>void;onDismiss:()=>void;
}) {
  const disclosure=useDisclosureMotion();
  const projectRoute=(route:string)=>project?workflowRoute(project.id,route):'/projects';
  const steps=[
    {title:'需求版本',path:projectRoute('requirements'),detail:'比较已保存的需求原文。'},
    {title:'Agent 证据',path:projectRoute('agent'),detail:'核对规划步骤和工具记录。'},
    {title:'测试登记',path:projectRoute('tests'),detail:'查看用例与人工登记结果。'},
    {title:teacher?'教师快照批阅':'提交快照与反馈',path:teacher?'/teaching':'/classroom',detail:'查看已提交的固定快照。'},
    {title:'交付导出',path:project?projectRoute('delivery'):'/delivery',detail:'核对交付清单后打印或导出。'},
  ];
  return <section className="quick-tour" aria-label="3 分钟体验导览">
    <details ref={disclosure.ref}>
      <summary onClick={disclosure.toggle} aria-label="3 分钟体验导览" title="3 分钟体验导览"><UiIcon name="compass" size={17}/><span>体验导览</span></summary>
      <div className="tour-steps" data-disclosure-panel><div className="tour-panel-title"><strong>3 分钟体验导览</strong><button type="button" className="text-link" onClick={onDismiss} aria-label="隐藏体验导览入口">隐藏入口</button></div><p>按顺序查看已保存的实训证据。{project?`当前项目为「${project.name}」。`:'先从项目目录选择项目。'}</p>
      <ol>{steps.map((step,i)=><li key={step.title}>
        <a href={step.path} aria-current={path===step.path?'step':undefined} onClick={event=>{
          if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
          event.preventDefault();disclosure.close();navigate(step.path);
        }}>
          <span><b>{i+1}</b> {step.title}</span><small>{step.detail}</small>
        </a>
      </li>)}</ol></div>
    </details>
  </section>;
}
