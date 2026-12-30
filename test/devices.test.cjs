const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const sync=require('node:fs');
const path=require('node:path');
const {PROFILES,DEFAULT,androidVersion,resolveDevice,apiLevel,systemImage,avdName,selectionFromAvd,profileOverrides}=require('../dist/devices.js');
const {WindowsNative}=require('../dist/windows.js');
test('device catalog provides the six supported combinations and validates requests',()=>{
  const matrix=PROFILES.flatMap(p=>p.versions.map(v=>[p.id,v,apiLevel(v)]));
  assert.deepEqual(matrix,[['samsung-s24',14,34],['samsung-s25',15,35],['pixel-8',14,34],['pixel-9',15,35],['tablet',14,34],['tablet',15,35]]);
  assert.deepEqual(resolveDevice(),DEFAULT);
  assert.deepEqual(resolveDevice({device:'pixel-9'}),{device:'pixel-9',android:15});
  assert.deepEqual(resolveDevice({android:15},{device:'tablet',android:14}),{device:'tablet',android:15});
  assert.deepEqual(resolveDevice({}, {device:'pixel-9',android:15}),{device:'pixel-9',android:15});
  assert.throws(()=>resolveDevice({device:'pixel-9',android:14}),/supports Android 15/);
  assert.throws(()=>resolveDevice({device:'not-real'}),/unknown device/);
  assert.throws(()=>androidVersion('35'),/must be 14 or 15/);
  assert.equal(systemImage(15),'system-images;android-35;google_apis;x86_64');
});
test('AVD names preserve the original S24 device and isolate every supported combination',()=>{
  const names=new Set();
  for(const p of PROFILES)for(const android of p.versions){
    const sel={device:p.id,android},name=avdName('project-owned',sel);
    assert.ok(!names.has(name));names.add(name);
    assert.deepEqual(selectionFromAvd('project-owned',name),sel);
  }
  assert.equal(avdName('project-owned',DEFAULT),'project-owned');
  assert.equal(selectionFromAvd('project-owned','other-project-pixel-9-api35'),undefined);
  assert.equal(selectionFromAvd('project-owned','project-owned-pixel-9-api34'),undefined);
  assert.match(profileOverrides({device:'tablet',android:15}),/hw.lcd.width=1600\nhw.lcd.height=2560\nhw.lcd.density=320/);
});
test('Windows persists selection and creates a separate AVD only once with the selected system image',async t=>{
  const root=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const projectDir=path.join(root,'.cypress-mobile','native'),avdHome=path.join(projectDir,'avd');
  const native=Object.assign(Object.create(WindowsNative.prototype),{root,projectDir,avdHome,baseAvd:'project-owned',selectionFile:path.join(projectDir,'device.json'),avdmanager:'avdmanager.bat',selection:{device:'pixel-9',android:15}});
  native.avd=avdName(native.baseAvd,native.selection);
  await fs.mkdir(path.join(root,'.cypress-mobile','android'),{recursive:true});
  await fs.copyFile(path.join(__dirname,'../templates/android/profile.ini'),path.join(root,'.cypress-mobile','android','profile.ini'));
  await fs.mkdir(avdHome,{recursive:true});
  assert.deepEqual(native.lastSelection(),DEFAULT);
  native.saveSelection();
  assert.deepEqual(native.lastSelection(),native.selection);
  const old=path.join(avdHome,native.baseAvd+'.avd');
  await fs.mkdir(old);await fs.writeFile(path.join(old,'config.ini'),'legacy config');
  const calls=[];
  native.invoke=(file,args)=>{
    calls.push(args);
    assert.equal(file,'avdmanager.bat');
    assert.equal(args[args.indexOf('--package')+1],systemImage(15));
    const dir=path.join(avdHome,native.avd+'.avd');sync.mkdirSync(dir);
    sync.writeFileSync(path.join(dir,'config.ini'),'hw.lcd.height=1\n');
  };
  native.createAvd();native.createAvd();
  assert.equal(calls.length,1);
  assert.equal(await fs.readFile(path.join(old,'config.ini'),'utf8'),'legacy config');
  const config=await fs.readFile(path.join(avdHome,native.avd+'.avd','config.ini'),'utf8');
  assert.match(config,/hw.lcd.height=2424/);
  assert.match(config,/hw.gpu.mode=auto/);
  assert.doesNotMatch(config,/hw.lcd.height=1\n/);
});
test('additional system image download requires consent, installs once, and reuses shared SDK',async t=>{
  const home=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  const sdk=path.join(home,'sdk'),image=path.join(sdk,...systemImage(15).split(';'));
  const calls=[];
  const native=Object.assign(Object.create(WindowsNative.prototype),{home,sdk,sdkmanager:'sdkmanager.bat',selection:{device:'pixel-9',android:15},invoke:(file,args)=>{
    calls.push(args);
    if(args.includes(systemImage(15))){sync.mkdirSync(image,{recursive:true});sync.writeFileSync(path.join(image,'system.img'),'fixture');}
  }});
  await assert.rejects(native.ensureSystemImage(false),/accept-android-licenses/);
  assert.deepEqual(calls,[]);
  await native.ensureSystemImage(true);
  await native.ensureSystemImage(false);
  assert.equal(calls.length,2);
  assert.ok(calls[1].includes(systemImage(15)));
  assert.ok(!calls[1].includes('emulator'));
  assert.ok(!sync.existsSync(path.join(home,'setup.lock')));
});

test('managed state can be read for every known AVD but rejects unknown or foreign AVDs',async t=>{
  const projectDir=await fs.mkdtemp(path.join(process.cwd(),'native-test-'));
  t.after(()=>fs.rm(projectDir,{recursive:true,force:true}));
  const native=Object.assign(Object.create(WindowsNative.prototype),{projectDir,baseAvd:'project-owned',stateFile:path.join(projectDir,'state.json'),emulator:'managed-emulator',bin:()=> 'managed-appium'});
  const value={version:1,avd:'project-owned-pixel-9-api35',serial:'emulator-5554',consolePort:5554,appiumPort:4723,emulatorExe:'managed-emulator',appiumEntry:'managed-appium',log:path.join(projectDir,'appium.log')};
  await fs.writeFile(native.stateFile,JSON.stringify(value));
  assert.deepEqual(native.state(),value);
  await fs.writeFile(native.stateFile,JSON.stringify({...value,avd:'foreign-pixel-9-api35'}));
  assert.throws(()=>native.state(),/Invalid native process state/);
});
test('runtime API is checked against the selected image on startup',()=>{
  let actual='35';
  const native=Object.assign(Object.create(WindowsNative.prototype),{selection:{device:'pixel-9',android:15},adbRun:(serial,args)=>{
    assert.equal(serial,'emulator-5554');assert.deepEqual(args,['shell','getprop','ro.build.version.sdk']);
    return {status:0,stdout:actual+'\r\n'};
  }});
  native.verifyAndroidApi({serial:'emulator-5554'});
  actual='34';assert.throws(()=>native.verifyAndroidApi({serial:'emulator-5554'}),/Expected Android API 35.*reports 34/);
});
