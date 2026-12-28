import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
const suite=process.argv[process.argv.indexOf('--suite')+1];
const files=readdirSync('tests/gui').filter(x=>x.endsWith('.test.mjs')&&(!process.argv.includes('--suite')||x.includes(suite)||suite==='all'));
if(!files.length){console.error('Unknown GUI suite');process.exit(2);}
const result=spawnSync(process.execPath,['--test','--test-concurrency=1',...files.map(x=>'tests/gui/'+x)],{stdio:'inherit'});process.exit(result.status??1);
