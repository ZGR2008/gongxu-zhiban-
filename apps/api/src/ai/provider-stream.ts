import {withAbort} from './abortable.js';

// Accept only complete SSE events. Connection loss or a missing finish marker cannot create a draft.
export async function readProviderStream(reader:ReadableStreamDefaultReader<Uint8Array>, signal:AbortSignal,
  onText:(delta:string)=>void|Promise<void>) {
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='',fields:string[]=[],eventBytes=0,size=0,content='',finish:string|null=null,usage:unknown,ended=false;
  async function line(value:string) {
    if(value) {
      eventBytes+=value.length;
      if(eventBytes>160000)throw new Error('invalid_stream');
      if(value.startsWith('data:'))fields.push(value.slice(5).replace(/^ /,''));
      return;
    }
    const data=fields.join('\n'); fields=[];eventBytes=0;
    if(!data)return;
    if(data==='[DONE]'){ended=true;return;}
    const part=JSON.parse(data);
    if(!part||part.error||!Array.isArray(part.choices))throw new Error('invalid_stream');
    if(part.usage)usage=part.usage;
    const choice=part.choices.find((c:{index?:number})=>c.index===0||c.index===undefined);
    if(!choice)return;
    const delta=choice.delta?.content;
    if(delta!=null&&typeof delta!=='string')throw new Error('invalid_stream');
    if(delta){
      if(finish||content.length+delta.length>45000)throw new Error('invalid_stream');
      content+=delta;await withAbort(signal,async()=>onText(delta));
    }
    if(choice.finish_reason!=null){
      if(finish!==null||!['stop','length'].includes(choice.finish_reason))throw new Error('invalid_stream');
      finish=choice.finish_reason;
    }
  }
  while(!ended){
    const {value,done}=await withAbort(signal,()=>reader.read());
    if(value){size+=value.byteLength;if(size>8*1024*1024)throw new Error('invalid_stream');}
    buffer+=decoder.decode(value,{stream:!done});
    let index:number;
    while(!ended&&(index=buffer.search(/[\r\n]/))!==-1){
      if(!done&&buffer[index]==='\r'&&index===buffer.length-1)break;
      const next=buffer[index]==='\r'&&buffer[index+1]==='\n'?2:1;
      const current=buffer.slice(0,index);buffer=buffer.slice(index+next);await line(current);
    }
    if(buffer.length>160000)throw new Error('invalid_stream');
    if(done)break;
  }
  if(!ended||!['stop','length'].includes(finish??'')||!content.trim())throw new Error('invalid_stream');
  return {choices:[{finish_reason:finish,message:{content}}],usage};
}

