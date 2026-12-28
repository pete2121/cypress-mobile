const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const util=require('node:util');
const {MobileViewer,makeAdbCapture,isPng}=require('../dist/viewer.js');
const {patchChildProcess,hiddenArgs}=require('../dist/windowless.js');
const {registerMobileTasks}=require('../dist/node.js');
const {installMobileCommands}=require('../dist/support.js');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRysAAAAASUVORK5CYII=','base64');

test('managed Windows child-process patch normalizes options and preserves callbacks and promisify',()=>{
  const callback=()=>{};
  const custom=util.promisify.custom;
  const cp={
    spawn(...args){return args},
    spawnSync(...args){return args},
    execFile(...args){return args},
    execFileSync(...args){return args},
    exec(...args){return args},
    execSync(...args){return args},
    fork(...args){return args}
  };
  cp.execFile[custom]=(...args)=>Promise.resolve(args);
  assert.equal(patchChildProcess(cp),true);
  assert.equal(patchChildProcess(cp),false);
  assert.deepEqual(cp.spawn('adb.exe',['devices']),['adb.exe',['devices'],{windowsHide:true}]);
  assert.deepEqual(cp.spawnSync('adb.exe',{cwd:'test',windowsHide:false}),['adb.exe',{cwd:'test',windowsHide:true}]);
  assert.deepEqual(cp.execFile('adb.exe',['devices'],callback),['adb.exe',['devices'],{windowsHide:true},callback]);
  assert.deepEqual(cp.execFile('adb.exe',callback),['adb.exe',{windowsHide:true},callback]);
  assert.deepEqual(cp.exec('some command',{encoding:'utf8'},callback),['some command',{encoding:'utf8',windowsHide:true},callback]);
  assert.deepEqual(cp.execSync('example'),['example',{windowsHide:true}]);
  assert.deepEqual(cp.fork('script.js',['a'],{silent:true}),['script.js',['a'],{silent:true,windowsHide:true}]);
  return util.promisify(cp.execFile)('adb.exe',['version']).then(args=>assert.deepEqual(args,['adb.exe',['version'],{windowsHide:true}]));
});
test('windowless options preserve common optional-argument overloads',()=>{
  const original={windowsHide:false,env:{EXAMPLE:'1'}};
  assert.deepEqual(hiddenArgs(['adb.exe',undefined,original],true),['adb.exe',undefined,{...original,windowsHide:true}]);
  assert.equal(original.windowsHide,false);
  assert.deepEqual(hiddenArgs(['cmd',null],false),['cmd',{windowsHide:true}]);
});
test('viewer fits the AUT viewport and serves only cached PNGs; HTTP cannot trigger ADB',async t=>{
  let captures=0;
  const viewer=new MobileViewer(async()=>{captures++;return png;},1000);
  t.after(()=>viewer.close());
  const url=await viewer.url();
  assert.equal(await viewer.url(),url);
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/$/);
  const html=await fetch(url);
  assert.equal(html.status,200);
  assert.match(html.headers.get('content-type'),/text\/html/);
  const page=await html.text();
  assert.match(page,/position:absolute;inset:0;display:none;width:100%;height:100%;object-fit:contain/);
  assert.match(page,/html,body\{width:100%;height:100%;margin:0;overflow:hidden/);
  assert.equal(captures,0);
  assert.equal((await fetch(new URL('/frame.png',url))).status,404);
  assert.equal((await fetch(url,{method:'POST'})).status,405);
  assert.deepEqual(await (await fetch(url+'state.json')).json(),{hasFrame:false,revision:0});
  assert.equal((await fetch(url+'frame.png')).status,503);
  assert.equal(captures,0);
  assert.equal(await viewer.captureStep(),true);
  const frame=await fetch(url+'frame.png?v=1');
  assert.equal(frame.status,200);
  assert.equal(frame.headers.get('content-type'),'image/png');
  assert.equal(frame.headers.get('cache-control'),'no-store, max-age=0');
  assert.deepEqual(Buffer.from(await frame.arrayBuffer()),png);
  assert.deepEqual(await (await fetch(url+'state.json')).json(),{hasFrame:true,revision:1});
  await Promise.all(Array.from({length:10},()=>fetch(url+'frame.png')));
  assert.equal(captures,1);
  assert.equal(await viewer.captureStep(),false);
  viewer.publish(png);
  assert.deepEqual(await (await fetch(url+'state.json')).json(),{hasFrame:true,revision:2});
  assert.equal(captures,1);
});
test('viewer coalesces explicit capture requests and backs off on failure',async t=>{
  let captures=0;
  const viewer=new MobileViewer(async()=>{captures++;await new Promise(r=>setTimeout(r,40));if(captures===1)throw new Error('private capture error');return png;},30,80);
  t.after(()=>viewer.close());
  const url=await viewer.url();
  assert.deepEqual(await Promise.all([viewer.captureStep(),viewer.captureStep()]),[false,false]);
  assert.equal(captures,1);
  assert.equal(await viewer.captureStep(),false);
  const frame=await fetch(url+'frame.png');
  assert.equal(frame.status,503);
  assert.doesNotMatch(await frame.text(),/private/);
  await new Promise(r=>setTimeout(r,90));
  assert.equal(await viewer.captureStep(),true);
  assert.equal((await fetch(url+'frame.png')).status,200);
  assert.equal(captures,2);
});
test('ADB capture accepts only managed absolute executable/serial and uses binary output',async t=>{
  assert.equal(isPng(png),true);
  assert.equal(isPng(Buffer.from('not PNG')),false);
  assert.throws(()=>makeAdbCapture('adb','emulator-5554'),/managed ADB/);
  assert.throws(()=>makeAdbCapture(process.execPath,'untrusted;command'),/managed ADB/);
  if(process.platform==='win32')return;
  const dir=await fs.mkdtemp(path.join(process.cwd(),'viewer-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const adb=path.join(dir,'adb');
  await fs.writeFile(adb,'#!/usr/bin/env node\nif(JSON.stringify(process.argv.slice(2))!==JSON.stringify(["-s","emulator-5554","exec-out","screencap","-p"]))process.exit(2);process.stdout.write(Buffer.from('+JSON.stringify(png.toString('base64'))+',"base64"));\n',{mode:0o755});
  const capture=makeAdbCapture(adb,'emulator-5554');
  assert.deepEqual(await capture(),png);
});
test('Cypress support visits embedded viewer before mobile launch when enabled',()=>{
  const calls=[];
  const runtime={
    Cypress:{env:()=>({viewerEnabled:true}),Commands:{add:()=>{}}},
    cy:{
      task:(name,arg,opts)=>{calls.push({name,arg,opts});return {then:f=>f('http://127.0.0.1:12345/example/')};},
      visit:(url,opts)=>calls.push({name:'visit',url,opts})
    }
  };
  installMobileCommands(runtime);
  runtime.cy.mobile.launchApp();
  assert.deepEqual(calls.map(c=>c.name),['mobile:viewerUrl','visit','mobile:launch']);
  assert.ok(calls[0].opts.log===false && calls[1].opts.log===false);
});
test('viewer stays opt-in for managed Windows open; task is safe when disabled',async t=>{
  const prior=process.env.CYPRESS_MOBILE_VIEWER;
  delete process.env.CYPRESS_MOBILE_VIEWER;
  t.after(()=>{if(prior!==undefined)process.env.CYPRESS_MOBILE_VIEWER=prior;});
  const events={};
  const config=registerMobileTasks((event,callback)=>events[event]=callback,{});
  assert.equal(config.env.cypressMobile.viewerEnabled,false);
  assert.equal(await events.task['mobile:viewerUrl'](),null);
  await events['after:run']();
});
test('enabled viewer task serves HTML and closes at Cypress after:run',async t=>{
  const vars=['CYPRESS_MOBILE_VIEWER','CYPRESS_MOBILE_BACKEND','CYPRESS_MOBILE_ADB','CYPRESS_MOBILE_UDID','CYPRESS_MOBILE_DEMO_APK'];
  const old=Object.fromEntries(vars.map(key=>[key,process.env[key]]));
  t.after(()=>{for(const key of vars){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}});
  process.env.CYPRESS_MOBILE_VIEWER='1';
  process.env.CYPRESS_MOBILE_BACKEND='windows';
  process.env.CYPRESS_MOBILE_ADB=process.execPath;
  process.env.CYPRESS_MOBILE_UDID='emulator-5554';
  process.env.CYPRESS_MOBILE_DEMO_APK='C:\\demo.apk';
  const events={};
  const config=registerMobileTasks((event,callback)=>events[event]=callback,{});
  assert.equal(config.env.cypressMobile.viewerEnabled,true);
  const url=await events.task['mobile:viewerUrl']();
  t.after(()=>events['after:run']());
  const html=await (await fetch(url)).text();
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(()=>new (require('node:vm').Script)(script));
  await events['after:spec']();
  assert.equal((await fetch(url)).status,200);
  await events['after:run']();
  await assert.rejects(fetch(url));
});
test('Windows open defaults to native live device; embedded is explicit and run stays headless',async t=>{
  const {WindowsNative,resolveWindowsMode}=require('../dist/windows.js');
  const keys=['MOBILE_VIEWER','MOBILE_HEADLESS'];
  const old=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  t.after(()=>{for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}});
  assert.deepEqual(resolveWindowsMode('open',new Set(),{}),{viewerEnabled:false,headless:false});
  assert.deepEqual(resolveWindowsMode('open',new Set(['--embedded']),{}),{viewerEnabled:true,headless:true});
  assert.deepEqual(resolveWindowsMode('run',new Set(),{MOBILE_VIEWER:'1'}),{viewerEnabled:false,headless:true});
  assert.deepEqual(resolveWindowsMode('open',new Set(['--embedded']),{MOBILE_HEADLESS:'0'}),{viewerEnabled:true,headless:false});
  assert.deepEqual(resolveWindowsMode('open',new Set(),{MOBILE_VIEWER:'1'}),{viewerEnabled:true,headless:true});
  const calls=[];
  const native=Object.assign(Object.create(WindowsNative.prototype),{
    root:'mock-project',up:async()=>calls.push(['up',process.env.MOBILE_HEADLESS]),
    bin:()=>'/mock/cypress.js',
    invoke:(file,args,opts)=>{calls.push(['invoke',opts.env.CYPRESS_MOBILE_VIEWER]);return {status:0}}
  });
  delete process.env.MOBILE_VIEWER;delete process.env.MOBILE_HEADLESS;
  assert.equal(await native.execute('open',new Set(),[]),0);
  assert.deepEqual(calls,[['up','0'],['invoke','0']]);
  calls.length=0;delete process.env.MOBILE_HEADLESS;
  assert.equal(await native.execute('open',new Set(['--embedded']),[]),0);
  assert.deepEqual(calls,[['up','1'],['invoke','1']]);
  calls.length=0;delete process.env.MOBILE_HEADLESS;
  assert.equal(await native.execute('run',new Set(),[]),0);
  assert.deepEqual(calls,[['up','1'],['invoke','0']]);
});
