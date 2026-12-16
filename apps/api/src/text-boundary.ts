// PostgreSQL text/jsonb cannot represent NUL. An unpaired surrogate would be
// re-encoded as U+FFFD, changing both evidence and version identity.
const unsupported = /[\u0000\ud800-\udfff]/u;
export function hasInvalidText(value:unknown):boolean {
  const pending=[value];
  while(pending.length){
    const entry=pending.pop();
    if(typeof entry==='string'){
      if(unsupported.test(entry))return true;
    }else if(entry && typeof entry==='object'){
      // HTTP and model inputs are JSON values. Avoid recursive calls for deep inputs.
      for(const [key,child] of Object.entries(entry)){
        if(unsupported.test(key))return true;
        pending.push(child);
      }
    }
  }
  return false;
}

/** A bounded summary, never a replacement for the original source or offsets. */
export function utf16Prefix(source:string,limit:number){
  return source.slice(0,limit).replace(/[\ud800-\udbff]$/,'');
}
