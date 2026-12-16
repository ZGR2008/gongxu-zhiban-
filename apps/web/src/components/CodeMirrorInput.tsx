import {useEffect,useRef} from 'react';
import {Annotation,Compartment,EditorState,Transaction} from '@codemirror/state';
import {EditorView,keymap,lineNumbers,highlightActiveLineGutter} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,indentWithTab} from '@codemirror/commands';
import {bracketMatching} from '@codemirror/language';
import {oneDark} from '@codemirror/theme-one-dark';

async function languageSupport(language:string){
  switch(language){
    case 'typescript':case 'javascript':return (await import('@codemirror/lang-javascript')).javascript({typescript:language==='typescript'});
    case 'python':return (await import('@codemirror/lang-python')).python();
    case 'java':return (await import('@codemirror/lang-java')).java();
    case 'c':case 'cpp':return (await import('@codemirror/lang-cpp')).cpp();
    case 'sql':return (await import('@codemirror/lang-sql')).sql();
    default:return [];
  }
}
const fromProps=Annotation.define<boolean>();
type Props={value:string;language:string;disabled:boolean;onChange:(text:string)=>void;onEscape:()=>void};
export default function CodeMirrorInput(props:Props){
  const host=useRef<HTMLDivElement>(null),view=useRef<EditorView|null>(null),current=useRef(props);
  current.current=props;
  const lang=useRef(new Compartment()),editable=useRef(new Compartment());
  useEffect(()=>{
    const editor=new EditorView({parent:host.current!,state:EditorState.create({doc:current.current.value,extensions:[
      lineNumbers(),highlightActiveLineGutter(),history(),bracketMatching(),EditorView.lineWrapping,
      oneDark,lang.current.of([]),editable.current.of([]),
      EditorView.contentAttributes.of({id:'code-input','aria-label':'代码内容','aria-describedby':'code-keyboard-help','aria-multiline':'true',spellcheck:'false'}),
      EditorState.transactionFilter.of(tr=>tr.docChanged&&tr.newDoc.length>50000&&!tr.annotation(fromProps)?[]:tr),
      keymap.of([{key:'Escape',run:view=>{current.current.onEscape();view.setTabFocusMode(2000);return true;}},indentWithTab,...defaultKeymap,...historyKeymap]),
      EditorView.updateListener.of(update=>{if(update.docChanged&&!update.transactions.some(tr=>tr.annotation(fromProps)))current.current.onChange(update.state.doc.toString());}),
    ]})});
    view.current=editor;return()=>{view.current=null;editor.destroy();};
  },[]);
  useEffect(()=>{
    let live=true;const editor=view.current!;
    editor.dispatch({effects:lang.current.reconfigure([])});
    void languageSupport(props.language).then(ext=>{if(live)editor.dispatch({effects:lang.current.reconfigure(ext)});}).catch(()=>{ /* Editing stays available without a highlighting grammar. */ });
    return()=>{live=false;};
  },[props.language]);
  useEffect(()=>{view.current?.dispatch({effects:editable.current.reconfigure([EditorState.readOnly.of(props.disabled),EditorView.editable.of(!props.disabled)])});},[props.disabled]);
  useEffect(()=>{const editor=view.current;if(editor&&editor.state.doc.toString()!==props.value)editor.dispatch({
    changes:{from:0,to:editor.state.doc.length,insert:props.value},annotations:[fromProps.of(true),Transaction.addToHistory.of(false)],
  });},[props.value]);
  return <div ref={host} className="cm-workspace"/>;
}

