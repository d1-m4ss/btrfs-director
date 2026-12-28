import {readFile,readdir} from 'node:fs/promises';
import {PHP} from '@php-wasm/universal';
import {loadNodeRuntime} from '@php-wasm/node';

// Private virtual filesystem; no host mounts, SSH or native commands.
export async function runtime() {
  const php = new PHP(await loadNodeRuntime('8.3',{emscriptenOptions:{processId:process.pid}}));
  async function copy(from,to) {
    php.mkdir(to);
    for(const entry of await readdir(from,{withFileTypes:true})) {
      if(entry.name.startsWith('.')||entry.name==='vendor'||entry.name==='native') continue;
      if(entry.isDirectory()) await copy(`${from}/${entry.name}`,`${to}/${entry.name}`);
      else php.writeFile(`${to}/${entry.name}`,await readFile(`${from}/${entry.name}`));
    }
  }
  await copy('src','/app/src');
  // Model the host's timezone dependency inside the isolated WASM filesystem.
  // Native suites independently verify the actual Linux/Unraid TZif database.
  for(const name of ['UTC','Asia/Kathmandu','Asia/Katmandu','Europe/Athens','Etc/GMT+3']) {
    const path='/usr/share/zoneinfo/'+name;php.mkdir(path.slice(0,path.lastIndexOf('/')));
    php.writeFile(path,await readFile(path));
  }
  php.mkdir('/run');
  await php.run({code:`<?php foreach(['/run','/usr','/usr/share','/usr/share/zoneinfo','/usr/share/zoneinfo/Asia','/usr/share/zoneinfo/Europe','/usr/share/zoneinfo/Etc']as$p)chmod($p,0755);foreach(['UTC','Asia/Kathmandu','Asia/Katmandu','Europe/Athens','Etc/GMT+3']as$n)chmod('/usr/share/zoneinfo/'.$n,0644);`});
  php.writeFile('/app/php-runner.php',await readFile('tests/php-runner.php'));
  return php;
}

export async function call(name,args=[],fixture={}) {
  const php=await runtime();
  try {
    php.writeFile('/app/request.json',JSON.stringify({name,args,fixture}));
    const response=await php.run({scriptPath:'/app/php-runner.php'});
    if(response.errors) throw new Error(response.errors+'\n'+response.text);
    let value;
    try {value=JSON.parse(response.text);} catch {throw new Error(`PHP output: ${response.text}`);}
    if(value.error) {const error=new Error(value.error.message);error.code=value.error.code;throw error;}
    return value.result;
  } finally {php.exit();}
}

export async function scenario(script,fixture={}) {
  return call('test-script',[],{...fixture,script});
}
