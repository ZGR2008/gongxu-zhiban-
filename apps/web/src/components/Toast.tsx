import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import './workflow-extras.css';

type Tone='success'|'error';
type Notify=(message:string,tone?:Tone,dialog?:HTMLDialogElement|null)=>void;
const ToastContext=createContext<Notify>(()=>{});
export const useToast=()=>useContext(ToastContext);

export function ToastProvider({children}:{children:ReactNode}) {
  const [item,setItem]=useState<{message:string;tone:Tone;dialog?:HTMLDialogElement|null;id:number;leaving?:boolean}|null>(null);
  const next=useRef(0);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const notify=useCallback<Notify>((message,tone='success',dialog)=>{
    clearTimeout(timer.current);
    setItem({message,tone,dialog,id:++next.current});
    timer.current=setTimeout(()=>{
      setItem(current=>current?{...current,leaving:true}:null);
      timer.current=setTimeout(()=>setItem(null),140);
    },4000);
  },[]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  const dialog=item?.dialog?.isConnected && item.dialog.open ? item.dialog : null;
  const content=<div key={item?.id} className="workspace-toast" data-tone={item?.tone} data-leaving={item?.leaving}>{item?.message}</div>;
  return <ToastContext.Provider value={notify}>
    {children}
    <div className="workspace-toast-live" aria-live="polite" aria-atomic="true">{!dialog && item && content}</div>
    {dialog && createPortal(<div className="workspace-toast-live" aria-live="polite" aria-atomic="true">{content}</div>,dialog)}
  </ToastContext.Provider>;
}
