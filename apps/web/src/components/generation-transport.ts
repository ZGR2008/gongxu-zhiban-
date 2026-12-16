export type GenerationRequest = RequestInit & {onText?:(delta:string)=>void};

/** The application server emits one JSON data line per SSE event. Ignore comments/heartbeats. */
export async function readGeneration(response:Response,onText:(delta:string)=>void) {
  if(!response.body)throw new Error('生成连接没有正文，请核对记录。');
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='',kind='',lines:string[]=[],size=0,textLength=0;
  const malformed=()=>new Error('生成响应格式无效，请核对保存记录和调用回执。');
  try{
    while(true){
      const {value,done}=await reader.read();
      if(value){size+=value.length;if(size>8*1024*1024)throw new Error('生成响应超过大小上限。');}
      try{buffer+=decoder.decode(value,{stream:!done});}catch{throw malformed();}
      let end:number;
      while((end=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,end).replace(/\r$/,'');buffer=buffer.slice(end+1);
        if(line.startsWith('event:'))kind=line.slice(6).trim();
        else if(line.startsWith('data:'))lines.push(line.slice(5).trimStart());
        else if(!line&&!lines.length)kind='';
        else if(!line){
          let data;
          try{data=JSON.parse(lines.join('\n'));}catch{throw malformed();}
          lines=[];
          if(kind==='delta'){
            if(typeof data?.text!=='string'||(textLength+=data.text.length)>45000)throw new Error('生成分片格式无效。');
            onText(data.text);
          }else if(kind==='result' && data && typeof data==='object' && !Array.isArray(data) && Object.keys(data).length>0)return {response,data};
          else if(kind==='error' && Number.isInteger(data?.status) && data.status>=400 && data.status<=599 && data.body && typeof data.body==='object' && !Array.isArray(data.body))
            return {response:new Response(null,{status:data.status}),data:data.body};
          else throw malformed();
          kind='';
        }
      }
      if(done)throw new Error('生成连接提前结束，尚未收到完成回执。请核对记录。');
    }
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}

