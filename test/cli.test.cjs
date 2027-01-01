const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const cli = path.resolve(__dirname,'../dist/cli.js');
function run(cwd,...args){ return spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',env:{...process.env,MOBILE_ACCEPT_ANDROID_LICENSES:'0',MOBILE_HOME:path.join(cwd,'isolated-cache')}}); }
test('CLI init creates self-contained setup and never overwrites existing files',t=>{
  const dir = fs.mkdtempSync(path.join(process.cwd(),'test-project-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'cypress.mobile.config.cjs'),'// keep me');
  const first = run(dir,'init');
  assert.equal(first.status,0,first.stderr);
  assert.equal(fs.readFileSync(path.join(dir,'cypress.mobile.config.cjs'),'utf8'),'// keep me');
  for(const name of ['.cypress-mobile/compose.yml','.cypress-mobile/android/Dockerfile','.cypress-mobile/android/profile.ini','.cypress-mobile/android/demo/MainActivity.java','cypress/support/mobile.js','cypress/e2e/mobile/login.cy.js']) assert.ok(fs.existsSync(path.join(dir,name)),name);
  const second=run(dir,'init');
  assert.equal(second.status,0);
  assert.match(second.stdout,/kept/);
});
test('CLI lists devices, rejects unknown commands and auto-scaffolds before startup',t=>{
  const dir=fs.mkdtempSync(path.join(process.cwd(),'test-project-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  assert.match(run(dir,'devices').stdout,/samsung-s24/);
  assert.equal(run(dir,'--version').stdout.trim(),require('../package.json').version);
  assert.equal(run(dir,'unknown').status,1);
  if(process.platform==='linux'){
    const fakeBin=path.join(dir,'fake-bin');
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(fakeBin,'docker'),'#!/bin/sh\nexit 1\n',{mode:0o755});
    const result=spawnSync(process.execPath,[cli,'up'],{cwd:dir,encoding:'utf8',env:{...process.env,PATH:fakeBin+path.delimiter+process.env.PATH,MOBILE_BACKEND:'docker',MOBILE_ACCEPT_ANDROID_LICENSES:'0'}});
    assert.equal(result.status,1);
    assert.ok(fs.existsSync(path.join(dir,'.cypress-mobile','compose.yml')));
  }
  assert.match(run(dir,'up','--device','pixel').stderr,/Invalid arguments/);
  assert.match(run(dir,'--help').stdout,/inspect \[--no-browser\]/);
  assert.match(run(dir,'--help').stdout,/open \[--embedded\]/);
  assert.match(run(dir,'inspect','--bad').stderr,/Invalid arguments/);
});

test('CLI validates device arguments before provisioning and lists every supported profile',t=>{
  const dir=fs.mkdtempSync(path.join(process.cwd(),'test-project-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const list=run(dir,'devices').stdout;
  for(const id of ['samsung-s24','samsung-s25','pixel-8','pixel-9','tablet'])assert.ok(list.includes(id));
  assert.match(list,/pixel-9.*Android 15 \/ API 35/);
  for(const args of [['up','--device'],['open','--android','35'],['run','--device','pixel-9','--android','14'],['up','--device','tablet','--device','tablet']]){
    assert.equal(run(dir,...args).status,1);
  }
  assert.ok(!fs.existsSync(path.join(dir,'.cypress-mobile')));
  if(process.platform==='linux'){
    const result=run(dir,'up','--device','pixel-9','--android','15');
    assert.match(result.stderr,/Linux Docker currently supports samsung-s24/);
    assert.ok(!fs.existsSync(path.join(dir,'.cypress-mobile')));
  }
});

test('CLI validates conflicting boot modes and unsupported Linux flags before provisioning',t=>{
  const dir=fs.mkdtempSync(path.join(process.cwd(),'test-project-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const cmd of ['up','run','open']){
    assert.match(run(dir,cmd,'--quick-boot','--cold-boot').stderr,/not both/);
    if(process.platform==='linux')assert.match(run(dir,cmd,'--quick-boot').stderr,/Windows-only/);
  }
  assert.match(run(dir,'--help').stdout,/--quick-boot/);
  assert.ok(!fs.existsSync(path.join(dir,'.cypress-mobile')));
});
