// Cuts real functions out of a helper source and builds them on this host against stubs of the Linux calls.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export function cut(file,from,to){
  const source=readFileSync(file,'utf8'),start=source.indexOf(from),end=to?source.indexOf(to,start):source.length;
  if(start<0||end<0)throw new Error(`Not found in ${file}: ${from}`);
  return source.slice(start,end);
}

export function build(code){
  const dir=mkdtempSync(join(tmpdir(),'btrd-c-'));
  process.on('exit',()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'t.c'),code);
  execFileSync('cc',['-std=gnu11','-o',join(dir,'t'),join(dir,'t.c')],{stdio:['ignore','pipe','pipe']});
  return (args=[])=>spawnSync(join(dir,'t'),args.map(String),{encoding:'utf8',maxBuffer:1<<26});
}
