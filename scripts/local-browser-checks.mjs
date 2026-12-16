import assert from 'node:assert/strict';

// Inspect only browser responses. Synthetic API-only negative cases are checked separately.
export function watchLocalPage(page) {
  const failures=[];
  let exceptions=0;
  page.on('pageerror',()=>{exceptions++;});
  page.on('response',response=>{
    if(response.status()<400)return;
    failures.push({method:response.request().method(),path:new URL(response.url()).pathname,status:response.status()});
  });
  return (expected=[])=>{
    assert.equal(exceptions,0,'Uncaught page exception');
    assert.deepEqual(failures,expected,'Unexpected or missing browser error response');
  };
}

