import {createPortal} from 'react-dom';
import {RichContent} from './ContentView';
import {useToast} from './Toast';
import './print-report.css';

export function PrintReport({title,meta,report,sections=[],disabled=false}:{
  title?:string;meta?:string;report:string;sections?:string[];disabled?:boolean;
}) {
  const notify=useToast();
  return <>
    <button type="button" className="button secondary" disabled={disabled} onClick={()=>{
      try {
        window.print();
      } catch {
        notify('打印对话框未能打开，请重新尝试。','error');
      }
    }}>打印 / 导出 PDF</button>
    {!disabled && createPortal(<article className="print-report" aria-label={title??'实训交付清单'}>
      {title && <header><h1>{title}</h1>{meta&&<p>{meta}</p>}</header>}
      <RichContent value={report}/>
      {sections.map((section,index)=><section className="print-report-section" key={index}><RichContent value={section}/></section>)}
    </article>,document.body)}
  </>;
}
