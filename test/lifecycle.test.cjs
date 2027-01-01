const test = require('node:test');
const assert = require('node:assert/strict');
const {WindowsNative,requestedBootMode,bootFlags,screenState,verifyState}=require('../dist/windows.js');
const native = props=>Object.assign(Object.create(WindowsNative.prototype),props);
const baseState={version:1,avd:'owned',serial:'emulator-5554',consolePort:5554,appiumPort:4723,emulatorPid:85,appiumPid:86,appiumEntry:'C:\\tools\\appium.js',emulatorExe:'C:\\sdk\\emulator.exe',log:'C:\\project\\appium.log'};
const result=(stdout='',status=0)=>({stdout,status,stderr:''});

test('native Quick Boot is opt-in and Cold Boot disables both snapshot load and save',()=>{
  assert.equal(requestedBootMode(new Set()),undefined);
  assert.equal(requestedBootMode(new Set(['--quick-boot'])),'quick');
  assert.equal(requestedBootMode(new Set(['--cold-boot'])),'cold');
  assert.throws(()=>requestedBootMode(new Set(['--quick-boot','--cold-boot'])),/not both/);
  assert.deepEqual(bootFlags('quick'),[]);
  assert.deepEqual(bootFlags('cold'),['-no-snapshot']);
  assert.ok(!bootFlags('cold').includes('-wipe-data'));
  assert.ok(verifyState(baseState,'owned'));
  assert.ok(verifyState({...baseState,bootMode:'quick',bootMs:1234},'owned'));
  assert.equal(verifyState({...baseState,bootMode:'invalid'},'owned'),false);
  assert.equal(verifyState({...baseState,bootMs:-1},'owned'),false);
});
test('failed Quick Boot attempts one safe Cold Boot fallback',async()=>{
  const calls=[];
  const n=native({
    bootAndroid:async(s,mode)=>{calls.push(mode);s.bootMode=mode;s.emulatorPid=42;if(mode==='quick')throw new Error('simulated snapshot failure');},
    stopState:async s=>{calls.push('stop');assert.equal(s.emulatorPid,42);return true;},
    assertStartupPorts:async()=>{calls.push('ports');}
  });
  const state={...baseState};
  await n.bootWithFallback(state,'quick');
  assert.deepEqual(calls,['quick','stop','ports','cold']);
  assert.equal(state.bootMode,'cold');
});
test('Quick Boot does not retry if managed cleanup fails or a port is occupied',async()=>{
  let attempts=[];
  const n=native({
    bootAndroid:async(s,mode)=>{attempts.push(mode);throw new Error('boot failure');},
    stopState:async()=>false,
    assertStartupPorts:async()=>assert.fail('ports must not be checked before successful cleanup')
  });
  await assert.rejects(n.bootWithFallback({...baseState},'quick'),/could not be stopped safely/);
  assert.deepEqual(attempts,['quick']);
  attempts=[];
  n.stopState=async()=>true;
  n.assertStartupPorts=async()=>{throw new Error('occupied');};
  await assert.rejects(n.bootWithFallback({...baseState},'quick'),/occupied/);
  assert.deepEqual(attempts,['quick']);
  attempts=[];
  await assert.rejects(n.bootWithFallback({...baseState},'cold'),/boot failure/);
  assert.deepEqual(attempts,['cold']);
});
test('successful boot policy does not stop or retry; fallback is bounded even when cold fails',async()=>{
  const calls=[];
  const n=native({bootAndroid:async(s,mode)=>{calls.push(mode);},stopState:async()=>assert.fail('unexpected stop')});
  await n.bootWithFallback({...baseState},'quick');
  assert.deepEqual(calls,['quick']);
  calls.length=0;
  n.bootAndroid=async(s,mode)=>{calls.push(mode);throw new Error(mode+' failed');};
  n.stopState=async()=>true;
  n.assertStartupPorts=async()=>{};
  await assert.rejects(n.bootWithFallback({...baseState},'quick'),/cold failed/);
  assert.deepEqual(calls,['quick','cold']);
});
test('screen state parsing is explicit and tolerates unknown formats',()=>{
  assert.equal(screenState(result('  mWakefulness=Awake\n  Display Power: state=ON')),'awake');
  assert.equal(screenState(result('  mWakefulness=Dozing\n')),'asleep');
  assert.equal(screenState(result('Display Power: state=OFF')),'asleep');
  assert.equal(screenState(result('Display Power: state=ON')),'awake');
  assert.equal(screenState(result('unsupported dump')),'unknown');
  assert.equal(screenState(result('mWakefulness=Awake',1)),'unknown');
});
test('health checks read the owned device only, verify API and screen, report server health separately',async()=>{
  const calls=[];
  let api='34',display='  mWakefulness=Awake',appium=true,online=true,owned=true,ownedAppium=true,pm=true;
  const n=native({
    baseAvd:'owned',ownAvd:()=>owned,processMatches:()=>ownedAppium,appiumReady:async()=>{calls.push('appium');return appium;},
    adbRun:(serial,args)=>{
      assert.equal(serial,baseState.serial);
      const cmd=args.join(' ');calls.push(cmd);
      switch(cmd){
        case 'get-state':return result(online?'device':'offline',online?0:1);
        case 'shell getprop sys.boot_completed':return result('1');
        case 'shell pm path android':return result(pm?'package:/system/framework/framework-res.apk':'',pm?0:1);
        case 'shell getprop ro.build.version.sdk':return result(api);
        case 'shell dumpsys power':return result(display);
        default:assert.fail('Unexpected write or device command: '+cmd);
      }
    }
  });
  let checks=await n.healthChecks(baseState);
  assert.equal(checks.length,8);
  assert.ok(checks.every(c=>c.status==='PASS'));
  api='35';display='mWakefulness=Asleep';appium=false;pm=false;
  checks=await n.healthChecks(baseState);
  assert.equal(checks.find(c=>c.name==='Android API level').status,'FAIL');
  assert.equal(checks.find(c=>c.name==='Android package manager').status,'FAIL');
  assert.equal(checks.find(c=>c.name==='Device screen').status,'WARN');
  assert.equal(checks.find(c=>c.name==='Appium server').status,'FAIL');
  calls.length=0;online=false;
  checks=await n.healthChecks(baseState);
  assert.deepEqual(calls,['get-state','appium']);
  assert.equal(checks.find(c=>c.name==='ADB device online').status,'FAIL');
  calls.length=0;owned=false;ownedAppium=false;
  checks=await n.healthChecks(baseState);
  assert.deepEqual(calls,[]);
  assert.equal(checks.find(c=>c.name==='Managed emulator').status,'FAIL');
  assert.equal(checks.find(c=>c.name==='Managed Appium process').status,'FAIL');
});
test('startup keeps only the verified managed emulator awake; no command is sent to unverified devices',()=>{
  const calls=[];
  const n=native({ownAvd:()=>true,adbRun:(serial,args)=>{assert.equal(serial,baseState.serial);calls.push(args.join(' '));return result('mWakefulness=Awake');}});
  n.prepareDisplay(baseState);
  assert.deepEqual(calls.slice(0,4),['shell svc power stayon true','shell input keyevent 224','shell input keyevent 82','shell dumpsys power']);
  assert.equal(calls.length,7);
  calls.length=0;n.ownAvd=()=>false;
  assert.throws(()=>n.prepareDisplay(baseState),/ownership lost/);
  assert.deepEqual(calls,[]);
});
test('managed stack reuse also requires Android services, not just boot completion',async()=>{
  let services=false,serverChecks=0;
  const n=native({processMatches:()=>true,androidServicesReady:()=>services,appiumReady:async()=>{serverChecks++;return true;}});
  assert.equal(await n.ready(baseState),false);
  assert.equal(serverChecks,0);
  services=true;
  assert.equal(await n.ready(baseState),true);
  assert.equal(serverChecks,1);
});
test('boot uses matching native arguments, checks Android services twice and records elapsed time',async()=>{
  let checks=0,actual,stored=[];
  const n=native({
    selection:{device:'pixel-9',android:15},avd:'owned-pixel-9-api35',consolePort:5554,emulator:'emulator.exe',
    startProcess:async(file,args,prefix)=>{actual={file,args,prefix};return 55;},
    save:s=>stored.push({...s}),
    androidServicesReady:()=>{checks++;return true;}
  });
  const state={...baseState,headless:true};
  await n.bootAndroid(state,'quick');
  assert.equal(actual.file,'emulator.exe');
  assert.equal(actual.prefix,'emulator');
  assert.ok(actual.args.includes('owned-pixel-9-api35'));
  assert.ok(actual.args.includes('-no-window'));
  assert.ok(!actual.args.includes('-no-snapshot'));
  assert.ok(!actual.args.includes('-wipe-data'));
  assert.equal(checks,2);
  assert.equal(state.bootMode,'quick');
  assert.ok(state.bootMs>=0);
  assert.equal(stored.at(-1).bootMs,state.bootMs);
  // Same real launcher path, explicitly disabling snapshots for cold policy.
  await n.bootAndroid(state,'cold');
  assert.ok(actual.args.includes('-no-snapshot'));
  assert.equal(state.bootMode,'cold');
});
