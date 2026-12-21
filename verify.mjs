import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const [root,portable,patched,resident] = process.argv.slice(2);
assert.equal(process.platform,'win32');
assert.equal(process.version,'v26.15.1');
const cmd = path.join(process.env.SystemRoot,'System32','cmd.exe');
const installed = path.join(portable,'node_modules','openclaw');
assert.equal(JSON.parse(fs.readFileSync(path.join(installed,'package.json'))).version,'2026.12.17');
const shim = path.join(portable,'openclaw.cmd');
assert.match(fs.readFileSync(shim,'utf8'), /%dp0%\\node\.exe/i);
const baseRoot = path.join(resident,'releases','base','openclaw');
const headRoot = path.join(resident,'releases','head','openclaw');
const home = path.join(root,'home');
const cwd = path.join(root,'cwd');
for (const dir of [home,cwd]) fs.mkdirSync(dir,{recursive:true});
const slot = path.join(resident,'openclaw');
const config = path.join(home,'openclaw.json');
const marker=path.join(installed,'.openclaw-launcher');
fs.writeFileSync(config,'{}\n');
const env = {
  SystemRoot:process.env.SystemRoot, WINDIR:process.env.SystemRoot, ComSpec:cmd,
  TEMP:root,TMP:root,USERPROFILE:home,HOME:home,LOCALAPPDATA:home,APPDATA:home,
  OPENCLAW_HOME:home,OPENCLAW_STATE_DIR:path.join(home,'state'),OPENCLAW_CONFIG_PATH:config,
  CI:'true',npm_config_offline:'true',npm_config_fetch_retries:'0',
  PATHEXT:'.COM;.EXE;.BAT;.CMD'
};
assert.equal(resident,path.join(env.OPENCLAW_STATE_DIR,'git-install'),'Managed slot must be under the configured state directory');
const initFile=path.join(root,'launcher.mjs');
const writer=new URL('file:///' + path.join(baseRoot,'src','update','launcher.ts').replaceAll('\\','/')).href;
fs.writeFileSync(initFile,"import {writeLauncher} from "+JSON.stringify(writer)+";\nconsole.log(await writeLauncher(process.argv[2]));\n");
const setup = spawnSync(process.execPath,['--import','./scripts/tsx.mjs',initFile,resident],{cwd:baseRoot,encoding:'utf8',timeout:90000});
if(setup.status!==0) throw new Error('writeLauncher failed: '+setup.stderr);
const launcher=path.join(resident,'openclaw-launcher.mjs');
assert.ok(fs.existsSync(launcher));
fs.writeFileSync(marker,launcher+'\n');
const observe=path.join(root,'observe.cjs');
fs.writeFileSync(observe,"const fs=require('node:fs');if(process.argv.includes('status')&&process.argv.includes('--json'))fs.appendFileSync(process.env.PROOF_TRACE,JSON.stringify({version:process.version,platform:process.platform,exe:process.execPath,argv:process.argv.slice(1),prefix:Object.entries(process.env).find(([k])=>k.toUpperCase()==='NPM_CONFIG_PREFIX')?.[1],retried:process.env.OPENCLAW_NODE_UPDATE_RESPAWNED==='1'})+'\\n');\n");
const immutable=[shim,path.join(portable,'node.exe'),path.join(installed,'openclaw.mjs'),marker,launcher,config];
const hashes=()=>immutable.map(f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
const initial=hashes();
const mask=(x)=>String(x??'').replaceAll(patched,'<patched>').replaceAll(portable,'<portable>').replaceAll(root,'<isolated>');
const system=path.join(env.SystemRoot,'System32');
function run(label,target,candidate,override) {
  if(fs.existsSync(slot)) fs.unlinkSync(slot);
  fs.symlinkSync(target,slot,'junction');
  assert.equal(fs.realpathSync(slot),fs.realpathSync(target));
  const trace=path.join(root,label+'.jsonl');
  const caseEnv={...env,PATH:[...(candidate?[patched]:[]),portable,system,env.SystemRoot].join(';'),PROOF_TRACE:trace,NODE_OPTIONS:'--require="'+observe.replaceAll('\\','/')+'"'};
  if(override) caseEnv.npm_config_prefix=override;
  const proc=spawnSync(cmd,['/d','/s','/c','call "'+shim+'" update status --json --timeout 3'],{env:caseEnv,cwd,encoding:'utf8',windowsVerbatimArguments:true,timeout:120000});
  const records=fs.existsSync(trace)?fs.readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse):[];
  const versions=records.map(x=>x.version).filter((v,i,a)=>i===0||v!==a[i-1]);
  const final=records.at(-1);
  let json;
  try{json=JSON.parse(proc.stdout);}catch{}
  const prefixEnv={...caseEnv};
  delete prefixEnv.NODE_OPTIONS; delete prefixEnv.npm_config_prefix;
  if(final?.prefix) prefixEnv.NPM_CONFIG_PREFIX=final.prefix;
  const effective=final&&spawnSync(final.exe,[path.join(path.dirname(final.exe),'node_modules','npm','bin','npm-cli.js'),'prefix','-g'],{cwd,env:prefixEnv,encoding:'utf8',timeout:10000});
  const summary={label,status:proc.status,signal:proc.signal,versions,retries:versions.length-1,marked:final?.retried,npmPrefix:mask(effective?.stdout?.trim()),inheritedPrefix:mask(final?.prefix),installKind:json?.update?.installKind,packageManager:json?.update?.packageManager,warning:/SECURITY WARNING/i.test(proc.stderr||''),records:records.map(v=>({...v,exe:mask(v.exe),prefix:mask(v.prefix),argv:v.argv.map(mask)})),stderr:mask(proc.stderr),stdout:mask(proc.stdout),error:mask(proc.error?.message)};
  console.log(JSON.stringify(summary,null,2));
  assert.equal(proc.status,0);
  assert.equal(records[0]?.version,'v26.12.1');
  assert.ok(records.every(x=>x.platform==='win32'));
  assert.ok(json?.update,'Missing update status JSON');
  assert.equal(effective?.status,0,'npm prefix -g failed');
  assert.deepEqual(hashes(),initial);
  return summary;
}
const a=run('base',baseRoot,true);
const b=run('head',headRoot,true);
const c=run('head-fallback',headRoot,false);
const d=run('head-explicit-prefix',headRoot,true,patched);
assert.deepEqual([a.versions,a.retries,a.npmPrefix,a.packageManager,a.warning],[['v26.12.1'],0,'<portable>','npm',true]);
assert.deepEqual([b.versions,b.retries,b.marked,b.inheritedPrefix,b.npmPrefix,b.packageManager,b.warning],[['v26.12.1','v26.15.1'],1,true,'<portable>','<portable>','npm',false]);
assert.deepEqual([c.versions,c.retries,c.npmPrefix,c.packageManager,c.warning],[['v26.12.1'],0,'<portable>','npm',true]);
assert.deepEqual([d.versions,d.retries,d.inheritedPrefix,d.npmPrefix,d.warning],[['v26.12.1','v26.15.1'],1,'<patched>','<patched>',false]);
for (const result of [a,b,c,d]) {
  assert.equal((result.stderr.match(/openclaw: Retrying with /g)??[]).length,result.retries,result.label+' runtime replacements');
  assert.equal(result.installKind,'package');
}
console.log('All native Windows behavior assertions passed. Original install files unchanged.');
