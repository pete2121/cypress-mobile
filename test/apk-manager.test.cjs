const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {ApkManager,parseBadging,uploadedName,configFiles}=require('../dist/apk-manager.js');
const {InspectorServer}=require('../dist/inspector.js');
const fixture=Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]),Buffer.from('mock APK bytes')]);
const badging=`package: name='com.example.mobile' versionCode='42' versionName='1.2.3' platformBuildVersionName='14'
sdkVersion:'23'
launchable-activity: name='com.example.mobile.Launcher' label='Sample app' icon=''
launchable-activity: name='.AnotherLauncher' label='' icon=''
`;
async function* stream(bytes){yield bytes.subarray(0,2);yield bytes.subarray(2,7);yield bytes.subarray(7);}
async function setup(t,opts={}){
  const root=await fs.mkdtemp(path.join(process.cwd(),'apk-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  let sessions=[],verified=0,responseBadging=badging,launch='Status: ok\nActivity: com.example.mobile/.Launcher\nComplete',install='Performing Streamed Install\nSuccess\n',afterInstall;
  const calls=[],metadataCalls=[];
  const manager=new ApkManager({
    root,pathForTools:relative=>'/work/'+relative,
    badging:async relative=>{
      metadataCalls.push(relative);
      assert.match(relative,/^apps\/\.cypress-mobile-upload-[^/]+\/upload\.apk$/);
      assert.deepEqual(await fs.readFile(path.join(root,relative)),fixture);
      return responseBadging;
    }
  },{
    serial:'emulator-5554',verify:async()=>{verified++;},
    sessions:async()=>sessions,
    adb:async(args,timeout)=>{
      calls.push({args,timeout});
      if(args[2]==='install'){afterInstall?.();return Buffer.from(install);}
      if(args[2]==='shell'&&args[3]==='am')return Buffer.from(launch);
      throw new Error('unexpected ADB call');
    }
  },opts.maxBytes??1024);
  return {root,manager,calls,metadataCalls,verified:()=>verified,setSessions:x=>sessions=x,setBadging:x=>responseBadging=x,setLaunch:x=>launch=x,setInstall:x=>install=x,onInstall:x=>afterInstall=x,
    load:()=>manager.load(stream(fixture),encodeURIComponent('my app.apk'),fixture.length)};
}
test('AAPT2 badging parser detects package, version, launcher aliases and rejects missing or invalid activity',()=>{
  const parsed=parseBadging(badging);
  assert.deepEqual(parsed,{packageName:'com.example.mobile',activity:'com.example.mobile.Launcher',versionCode:'42',versionName:'1.2.3',launchableActivities:['com.example.mobile.Launcher','com.example.mobile.AnotherLauncher']});
  assert.equal(parseBadging("package: name='com.example.app'\nlaunchable-activity: name='Main'").activity,'com.example.app.Main');
  assert.equal(parseBadging("package: name='com.example.app'\nlaunchable-activity: name='com.example.app.Main$Nested'").activity,'com.example.app.Main$Nested');
  assert.throws(()=>parseBadging("package: name='com.example.app'"),/No launchable/);
  assert.throws(()=>parseBadging("package: name='com.example;evil'\nlaunchable-activity: name='Main'"),/valid Android package/);
  assert.throws(()=>parseBadging("package: name='com.example.app'\nlaunchable-activity: name='com.foo.Bad;command'"),/No launchable/);
  assert.equal(uploadedName(encodeURIComponent('δοκιμή app.APK')),'δοκιμή app.APK');
  for(const name of ['../foo.apk','C:\\work\\foo.apk','foo.aab','foo.apk\n'])assert.throws(()=>uploadedName(encodeURIComponent(name)),/standalone/);
});
test('APK load streams bytes, validates manifest, retains original name, saves hash-addressed file and reuses identical bytes',async t=>{
  const {root,manager,load,metadataCalls,calls}=await setup(t);
  const loaded=await load();
  assert.equal(loaded.packageName,'com.example.mobile');
  assert.equal(loaded.activity,'com.example.mobile.Launcher');
  assert.equal(loaded.filename,'my app.apk');assert.equal(loaded.bytes,fixture.length);
  assert.equal(loaded.sha256,crypto.createHash('sha256').update(fixture).digest('hex'));
  assert.match(loaded.relativePath,/^apps\/com-example-mobile-[a-f0-9]{12}\.apk$/);
  assert.deepEqual(await fs.readFile(path.join(root,loaded.relativePath)),fixture);
  assert.deepEqual(await fs.readdir(path.join(root,'apps')),[path.basename(loaded.relativePath)]);
  assert.equal(calls.length,0,'load must not install');
  const second=await load();assert.equal(second.relativePath,loaded.relativePath);assert.notEqual(second.id,loaded.id);
  assert.equal(metadataCalls.length,2);
  assert.deepEqual(await fs.readdir(path.join(root,'apps')),[path.basename(loaded.relativePath)]);
  await assert.rejects(manager.install(loaded.id),/selection has changed/);
});
test('APK load rejects fake/truncated/oversized/nonlaunchable uploads and cleans temporary files',async t=>{
  const {root,manager,load,setBadging}=await setup(t,{maxBytes:64});
  await assert.rejects(manager.load(stream(Buffer.from('not an apk')),'fake.apk',10),/Invalid, empty, or incomplete|exceeds/);
  await assert.rejects(manager.load(stream(fixture),'truncated.apk',fixture.length+1),/incomplete/);
  await assert.rejects(manager.load(stream(Buffer.alloc(65)),'huge.apk',65),/between/);
  await assert.rejects(manager.load(stream(Buffer.alloc(65)),'huge.apk'),/exceeds/);
  setBadging("package: name='com.example.mobile'");await assert.rejects(load(),/No launchable/);
  assert.deepEqual(await fs.readdir(path.join(root,'apps')),[]);
  assert.equal(manager.status(),null);
});
test('APK manager never overwrites an unrelated file and rejects changes after manifest detection',async t=>{
  const {root,manager,load,calls}=await setup(t);
  const hash=crypto.createHash('sha256').update(fixture).digest('hex').slice(0,12);
  await fs.mkdir(path.join(root,'apps'));const occupied=path.join(root,'apps','com-example-mobile-'+hash+'.apk');
  await fs.writeFile(occupied,'unrelated');
  const app=await load();assert.notEqual(path.join(root,app.relativePath),occupied);
  assert.equal(await fs.readFile(occupied,'utf8'),'unrelated');
  await fs.writeFile(path.join(root,app.relativePath),'changed');
  await assert.rejects(manager.install(app.id),/changed/);
  await assert.rejects(manager.generate(app.id),/changed/);
  assert.equal(calls.length,0);
});
test('Install & Launch uses exact managed serial, preserves existing data (-r) and requires confirmed launch',async t=>{
  const {manager,load,calls,verified}=await setup(t);
  const app=await load();
  const result=await manager.install(app.id);
  assert.equal(result.installed,true);assert.equal(result.launched,true);
  assert.deepEqual(calls,[
    {args:['-s','emulator-5554','install','-r','/work/'+app.relativePath],timeout:180000},
    {args:['-s','emulator-5554','shell','am','start','-W','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n','com.example.mobile/com.example.mobile.Launcher'],timeout:30000}
  ]);
  assert.equal(verified(),3);
});
test('installation is blocked by any active Appium session and detects a session started mid-install before launch',async t=>{
  const {manager,load,calls,setSessions,onInstall}=await setup(t);
  const app=await load();
  setSessions([{id:'active'}]);
  await assert.rejects(manager.install(app.id),/Appium session is active/);
  assert.equal(calls.length,0);
  setSessions([]);onInstall(()=>setSessions([{id:'new'}]));
  const result=await manager.install(app.id);
  assert.equal(result.installed,true);assert.equal(result.launched,false);assert.match(result.message,/Appium session is active/);
  assert.equal(calls.length,1);
});
test('installation failure never launches; activity error is reported as partial success',async t=>{
  const {manager,load,calls,setInstall,setLaunch}=await setup(t);
  const app=await load();setInstall('Failure [INSTALL_FAILED_NO_MATCHING_ABIS]');
  await assert.rejects(manager.install(app.id),/NO_MATCHING_ABIS/);
  assert.equal(calls.length,1);
  setInstall('Success');setLaunch('Error: Activity class does not exist');
  const result=await manager.install(app.id);assert.equal(result.installed,true);assert.equal(result.launched,false);
  assert.match(result.message,/Activity class/);
});
test('generated Cypress files isolate the new app, produce a usable command, and never overwrite existing source',async t=>{
  const {root,manager,load}=await setup(t);
  const app=await load();await fs.writeFile(path.join(root,'cypress.mobile.config.cjs'),'// original demo config');
  const config=await manager.generate(app.id);assert.equal(config.created.length,3);assert.equal(config.kept.length,0);
  assert.equal(await fs.readFile(path.join(root,'cypress.mobile.config.cjs'),'utf8'),'// original demo config');
  const js=await fs.readFile(path.join(root,config.configPath),'utf8');
  let options;
  const ctx={module:{exports:{}},require:(name)=>{assert.equal(name,'cypress-mobile');return {registerMobileTasks:(on,config,o)=>{options=o;return config;}};}};
  vm.runInNewContext(js,ctx);ctx.module.exports.e2e.setupNodeEvents(()=>{},{});
  assert.equal(options.app.path,app.relativePath);
  assert.equal(options.app.package,app.packageName);
  assert.equal(options.app.activity,app.activity);
  assert.ok(ctx.module.exports.e2e.specPattern.includes('mobile-apps/'+app.key));
  assert.equal(ctx.module.exports.e2e.supportFile,config.supportPath);
  assert.match(config.command,/^npx cypress-mobile open -- --config-file cypress\.mobile\./);
  assert.match(await fs.readFile(path.join(root,config.specPath),'utf8'),/cy\.mobile\.launchApp\(\)/);
  assert.doesNotThrow(()=>new vm.Script(configFiles(app)[1].content));
  await fs.writeFile(path.join(root,config.specPath),'// user customized test');
  const again=await manager.generate(app.id);assert.equal(again.created.length,0);assert.equal(again.kept.length,3);
  assert.equal(await fs.readFile(path.join(root,config.specPath),'utf8'),'// user customized test');
});
test('local HTTP APK workflow requires same-origin POST, supports binary upload and generates+installs only selected ID',async t=>{
  const {manager,calls,root}=await setup(t);
  const inspector=new InspectorServer(async()=>{throw new Error('no automatic capture');},undefined,manager);
  t.after(()=>inspector.close());const url=await inspector.url();const origin=new URL(url).origin;
  const upload={method:'POST',headers:{'Content-Type':'application/vnd.android.package-archive','X-APK-Name':encodeURIComponent('sample.apk'),Origin:origin},body:fixture};
  assert.equal((await fetch(url+'apk/load',{...upload,headers:{...upload.headers,Origin:'https://example.org'}})).status,403);
  assert.equal((await fetch(url+'apk/load',{...upload,headers:{...upload.headers,Origin:undefined}})).status,403);
  assert.equal((await fetch(url+'apk/load',{...upload,headers:{...upload.headers,'Content-Type':'application/json'}})).status,415);
  assert.equal((await fetch(url+'apk/status')).status,200);
  const response=await fetch(url+'apk/load',upload);assert.equal(response.status,200,await response.clone().text());
  const app=await response.json();assert.equal(app.packageName,'com.example.mobile');assert.equal(calls.length,0);
  const status=await(await fetch(url+'apk/status')).json();assert.equal(status.app.id,app.id);
  const action=id=>({method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({id})});
  assert.equal((await fetch(url+'apk/install',action(crypto.randomUUID()))).status,409);
  assert.equal(calls.length,0);
  const generated=await(await fetch(url+'apk/generate',action(app.id))).json();
  assert.ok(await fs.stat(path.join(root,generated.configPath)));
  const installed=await(await fetch(url+'apk/install',action(app.id))).json();
  assert.equal(installed.launched,true);assert.equal(calls.length,2);
});
