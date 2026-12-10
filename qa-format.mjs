import { readFile } from 'node:fs/promises'; import { spawnSync } from 'node:child_process'; import prettier from 'prettier';
const base='1d63c704c163663b5a3dfca20c34ebc8e205bd57';
const paths=spawnSync('git',['diff','--name-only',base,'HEAD'],{encoding:'utf8'}).stdout.trim().split('\n').filter(p=>/\.(js|mjs|json|html|css)$/.test(p)&&!p.includes('/vendor/')&&p!=='package-lock.json'&&p!=='qa-format.mjs'&&p!=='qa-online-browser.mjs');
for(const file of paths){const original=await readFile(file,'utf8');const formatted=await prettier.format(original,{...await prettier.resolveConfig(file),filepath:file});if(original!==formatted){const d=spawnSync('diff',['-u',file,'-'],{input:formatted,encoding:'utf8'});console.log('FORMAT_BEGIN '+file+'\n'+d.stdout+'FORMAT_END');}}
