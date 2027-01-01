const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const {selectBackend,emulatorPort}=require('../dist/backend.js');
const {WindowsNative,mergeAvdProfile,parseChecksum,verifyState,portAvailable,getPort}=require('../dist/windows.js');
const {AndroidBridge}=require('../dist/node.js');

test('auto selects Windows native or Linux Docker; unsupported combinations fail explicitly',()=>{
  assert.equal(selectBackend('win32','x64','auto'),'windows');
  assert.equal(selectBackend('linux','x64','auto'),'docker');
  assert.equal(selectBackend('win32','x64','windows'),'windows');
  assert.equal(selectBackend('linux','x64','docker'),'docker');
  assert.throws(()=>selectBackend('win32','x64','docker'),/WSL2/);
  assert.throws(()=>selectBackend('linux','x64','windows'),/requires Windows/);
  assert.throws(()=>selectBackend('darwin','x64','auto'),/Linux host/);
  assert.throws(()=>selectBackend('win32','arm64','auto'),/ARM/);
});
test('native emulator and Appium port validation',async t=>{
  assert.equal(emulatorPort('5554'),5554);
  assert.equal(emulatorPort('5682'),5682);
  for(const p of ['5555','5552','5684','nope'])assert.throws(()=>emulatorPort(p));
  assert.equal(getPort(undefined,4723),4723);
  assert.throws(()=>getPort('80',4723));
  const server=net.createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  assert.equal(await portAvailable(server.address().port),false);
});
test('official archive checksum parsing and AVD profile merge',()=>{
  const hash='A'.repeat(64);
  assert.equal(parseChecksum(hash+'  download.zip'),'a'.repeat(64));
  assert.throws(()=>parseChecksum('not a checksum'));
  const config=mergeAvdProfile('hw.lcd.width=720\r\nhw.ramSize=2048\r\na=b\r\n','hw.lcd.width=1080\nhw.ramSize=4096\n');
  assert.equal(config,'a=b\nhw.lcd.width=1080\nhw.ramSize=4096\n');
});
test('native process state validates ownership metadata and port/serial relationship',()=>{
  const s={version:1,avd:'owned',serial:'emulator-5554',consolePort:5554,appiumPort:4723,emulatorPid:85,appiumPid:86,appiumEntry:'C:\\tools\\appium.js',emulatorExe:'C:\\sdk\\emulator.exe',log:'C:\\project\\appium.log'};
  assert.equal(verifyState(s,'owned'),true);
  assert.equal(verifyState({...s,serial:'emulator-5556'},'owned'),false);
  assert.equal(verifyState({...s,appiumPid:-1},'owned'),false);
  assert.equal(verifyState(s,'other'),false);
});
test('Windows native bridge resolves APKs locally rather than Docker /work mapping',t=>{
  const keys=['CYPRESS_MOBILE_BACKEND','CYPRESS_MOBILE_DEMO_APK','CYPRESS_MOBILE_UDID','CYPRESS_MOBILE_URL'];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  t.after(()=>{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});
  process.env.CYPRESS_MOBILE_BACKEND='windows';
  process.env.CYPRESS_MOBILE_DEMO_APK='C:\\project\\.cypress-mobile\\native\\demo.apk';
  process.env.CYPRESS_MOBILE_UDID='emulator-5556';
  process.env.CYPRESS_MOBILE_URL='http://127.0.0.1:4724';
  const config={projectRoot:'C:\\project'};
  const demo=new AndroidBridge({},config);
  assert.equal(demo.options.caps['appium:app'],process.env.CYPRESS_MOBILE_DEMO_APK);
  assert.equal(demo.options.caps['appium:udid'],'emulator-5556');
  assert.equal(demo.options.serverUrl,'http://127.0.0.1:4724');
  assert.equal(new AndroidBridge({app:{path:'apps/foo.apk'}},config).options.caps['appium:app'],'C:\\project\\apps\\foo.apk');
  assert.equal(new AndroidBridge({app:{path:'D:\\myapp.apk'}},config).options.caps['appium:app'],'D:\\myapp.apk');
  assert.throws(()=>new AndroidBridge({app:{path:'../private.apk'}},config),/stay inside/);
});
test('managed Windows bootstrap stops before downloading without SDK license acceptance',async t=>{
  const home=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  // Exercise the real consent gate without constructing a Windows system or downloading SDK assets.
  const native=Object.assign(Object.create(WindowsNative.prototype),{
    home,java:path.join(home,'jdk'),readyFile:path.join(home,'ready.json'),sdkmanager:path.join(home,'sdkmanager.bat'),
    adb:path.join(home,'adb.exe'),emulator:path.join(home,'emulator.exe'),sdk:path.join(home,'sdk')
  });
  await assert.rejects(native.install(false,false),/accept-android-licenses/);
  assert.deepEqual(await fs.readdir(home),[]);
});
test('lifecycle lock rejects simultaneous operations, releases after errors',async t=>{
  const projectDir=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(projectDir,{recursive:true,force:true}));
  const native=Object.assign(Object.create(WindowsNative.prototype),{projectDir});
  await assert.rejects(native.withLifecycleLock(async()=>{
    await assert.rejects(native.withLifecycleLock(async()=>{}),/Another up\/down/);
    throw new Error('test failure');
  }),/test failure/);
  assert.equal(await native.withLifecycleLock(async()=>42),42);
});
test('native up reuses healthy owned state and rejects changing ports',async t=>{
  const root=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'cypress.mobile.config.cjs'),'module.exports = {};');
  const native=Object.assign(Object.create(WindowsNative.prototype),{
    root,baseAvd:'project-owned',selectionFile:path.join(root,'.cypress-mobile','native','device.json'),projectDir:path.join(root,'.cypress-mobile','native'),appiumPort:4723,consolePort:5554,
    doctor:async()=>true,state:()=>({avd:'project-owned',serial:'emulator-5554',appiumPort:4723,consolePort:5554}),ready:async()=>true,adbRun:()=>({status:0,stdout:'34\r\n'}),
    install:async()=>{throw new Error('must not reinstall ready stack');}
  });
  await native.up(new Set());
  await assert.rejects(native.up(new Set(['--quick-boot'])),/down before changing boot policy/);
  await native.up(new Set(['--cold-boot']));
  await assert.rejects(native.up(new Set(),{device:'pixel-9',android:15}),/Run cypress-mobile down before switching/);
  native.ready=async()=>false;native.alive=()=>true;
  await assert.rejects(native.up(new Set()),/close any active tests/);
  native.ready=async()=>true;
  native.consolePort=5556;
  await assert.rejects(native.up(new Set()),/different ports/);
});
test('Android readiness requires package manager after boot completes',()=>{
  let booted=false, checks=0, pmOK=false;
  const native=Object.assign(Object.create(WindowsNative.prototype),{
    booted:()=>booted,
    adbRun:(serial,args)=>{checks++;assert.deepEqual(args,['shell','pm','path','android']);return {status:pmOK?0:1,stdout:pmOK?'package:/system/framework/framework-res.apk\n':''}}
  });
  const state={serial:'emulator-5554'};
  assert.equal(native.androidServicesReady(state),false);
  assert.equal(checks,0);
  booted=true;
  assert.equal(native.androidServicesReady(state),false);
  pmOK=true;
  assert.equal(native.androidServicesReady(state),true);
  assert.equal(checks,2);
});
test('Windows inspector attaches only to the project-owned running state and never calls up/down',async t=>{
  const mod=require('../dist/inspector.js'),saved={makeAdbCommand:mod.makeAdbCommand,runInspector:mod.runInspector};
  t.after(()=>Object.assign(mod,saved));
  const owned={avd:'project-owned-pixel-9-api35',serial:'emulator-5556',appiumPort:4724,appiumPid:123,emulatorPid:456,appiumEntry:'C:\\tools\\appium.js',log:'C:\\project\\appium.log'};
  let current=owned,captured,launched;
  const native=Object.assign(Object.create(WindowsNative.prototype),{
    baseAvd:'project-owned',root:path.join(process.cwd(),'mock-project'),sdk:path.join(process.cwd(),'mock-sdk'),adb:'C:\\sdk\\adb.exe',state:()=>current,booted:()=>true,processMatches:()=>true,env:()=>({TEST:'1'}),
    up:()=>{throw new Error('Inspector must not start/restart the stack');},down:()=>{throw new Error('Inspector must not stop the stack');}
  });
  const aapt2=path.join(native.sdk,'build-tools','34.0.0','aapt2.exe');
  mod.makeAdbCommand=(file,prefix,env)=>{assert.ok([native.adb,aapt2].includes(file));assert.deepEqual(prefix,[]);assert.deepEqual(env,{TEST:'1'});
    return async args=>{if(file===aapt2){assert.deepEqual(args,['dump','badging',path.join(native.root,'apps','fixture.apk')]);return Buffer.from("package: name='com.example.app'");}return Buffer.alloc(0);};
  };
  mod.runInspector=async(target,launch)=>{captured=target;launched=launch;await target.verify();return 0;};
  assert.equal(await native.execute('inspect',new Set(['--no-browser']),[]),0);
  assert.equal(captured.deviceProfile,'Google Pixel 9-like');assert.equal(captured.serial,'emulator-5556');assert.equal(captured.appiumUrl,'http://127.0.0.1:4724');assert.equal(launched,false);
  assert.equal(captured.apkTools.root,native.root);
  assert.equal(captured.apkTools.pathForTools('apps/fixture.apk'),path.join(native.root,'apps','fixture.apk'));
  assert.match(await captured.apkTools.badging('apps/fixture.apk'),/com.example.app/);
  current={...owned,emulatorPid:789};assert.throws(()=>captured.verify(),/not ready or changed/);
  current=undefined;await assert.rejects(native.execute('inspect',new Set(),[]),/Run cypress-mobile up or open first/);
});
