const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { AndroidBridge, registerMobileTasks } = require('../dist/node.js');
const { parseSelector, ELEMENT_KEY } = require('../dist/protocol.js');
const { installMobileCommands } = require('../dist/support.js');
const { parseHierarchy } = require('../dist/inspector-selectors.js');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRysAAAAASUVORK5CYII=', 'base64');

async function fakeAppium(t, options = {}) {
  const calls = [];
  let session = 0, missing = options.missing || 0, hidden = options.hidden || 0;
  let input = '', clicked = 0, keyboard = true, textReads = 0;
  const server = http.createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const body = raw ? JSON.parse(raw) : null;
    const url = req.url.replace(/^\/wd\/hub/, '');
    calls.push({ method:req.method, url, body });
    function answer(value, status=200) { res.writeHead(status, {'Content-Type':'application/json'}); res.end(JSON.stringify({ value })); }
    if (url === '/session' && req.method === 'POST') return answer({sessionId:'session-'+ ++session, capabilities:{}});
    if (/^\/session\/session-\d+$/.test(url) && req.method === 'DELETE') return answer(null);
    const route = url.replace(/^\/session\/session-\d+/,'');
    if (route === '/element') {
      // Model UiAutomator2's package-prefix behavior for a literal hierarchy ID.
      if (options.literalResourceId && (body.using !== 'xpath' || body.value !== `//*[@resource-id='${options.literalResourceId}']`))
        return answer({error:'no such element',message:'literal resource ID not matched'},404);
      if (body.value === 'absent' || missing-- > 0) return answer({error:'no such element',message:'not found'},404);
      if (body.value === 'broken') return answer({error:'invalid selector',message:'bad selector'},400);
      return answer({[ELEMENT_KEY]:'element1'});
    }
    if (route === '/element/element1/displayed') return answer(hidden-- <= 0);
    if (route === '/element/element1/enabled') return answer(true);
    if (route === '/element/element1/value') { input += body.text; return answer(null); }
    if (route === '/element/element1/clear') { input = ''; return answer(null); }
    if (route === '/element/element1/click') { clicked++; return answer(null); }
    if (route === '/element/element1/text') return answer(++textReads <= (options.delayedText || 0) ? 'Waiting' : (input || 'Welcome!'));
    if (route === '/screenshot') return answer(png.toString('base64'));
    if (route === '/source') return answer('<hierarchy/>');
    if (route === '/window/rect') return answer({width:1080,height:2340,x:0,y:0});
    if (route === '/appium/device/is_keyboard_shown') return answer(keyboard);
    if (route === '/appium/device/hide_keyboard') { keyboard = false; return answer(null); }
    if (['/back','/actions'].includes(route)) return answer(null);
    answer({error:'unknown command',message:req.method+' '+url},404);
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { calls, url: 'http://127.0.0.1:'+server.address().port+'/wd/hub', clicked: () => clicked };
}
test('selector strategies map to the W3C protocol', () => {
  assert.deepEqual(parseSelector('~login'), {using:'accessibility id',value:'login'});
  assert.deepEqual(parseSelector('id=com.demo:id/login'), {using:'id',value:'com.demo:id/login'});
  assert.deepEqual(parseSelector('xpath=//android.widget.Button'), {using:'xpath',value:'//android.widget.Button'});
  assert.deepEqual(parseSelector('android=new UiSelector().text("OK")'), {using:'-android uiautomator',value:'new UiSelector().text("OK")'});
  assert.deepEqual(parseSelector('class=android.widget.Button'), {using:'class name',value:'android.widget.Button'});
  assert.throws(() => parseSelector('#css'), /Unsupported/);
  assert.throws(() => parseSelector('~'), /Empty/);
});
test('inspector literal resource ID travels through the bridge as exact XPath, not an auto-prefixed id',async t=>{
  const literalResourceId='LoginScreen.UsernameField';
  const fake=await fakeAppium(t,{literalResourceId});
  const bridge=new AndroidBridge({serverUrl:fake.url,timeout:1000});
  const [node]=parseHierarchy(`<hierarchy><node class="android.widget.EditText" resource-id="${literalResourceId}"/></hierarchy>`);
  await bridge.launchApp();
  await assert.rejects(bridge.assert({selector:'id='+literalResourceId,assertion:'exist',timeout:120}),/Timed out/);
  const selector=node.candidates[0].selector;
  await bridge.assert({selector,assertion:'be.visible'});
  await bridge.type({selector,text:'demo'});
  assert.deepEqual(fake.calls.filter(c=>c.url.endsWith('/element')).at(-1).body,
    {using:'xpath',value:`//*[@resource-id='${literalResourceId}']`});
  await bridge.stop();
});
test('session lifecycle, capabilities, and real HTTP W3C element routes', async t => {
  const fake = await fakeAppium(t);
  const bridge = new AndroidBridge({serverUrl:fake.url,app:{path:'apps/demo.apk',package:'com.demo',activity:'.Main'}});
  await assert.rejects(bridge.tap({selector:'~login'}),/No mobile session/);
  assert.equal(await bridge.launchApp(),null);
  const cap = fake.calls[0].body.capabilities.alwaysMatch;
  assert.equal(cap.platformName,'Android');
  assert.equal(cap['appium:automationName'],'UiAutomator2');
  assert.equal(cap['appium:app'],'/work/apps/demo.apk');
  await bridge.type({selector:'~email',text:'hello'});
  assert.equal(await bridge.text({selector:'~email'}),'hello');
  await bridge.clear({selector:'~email'});
  await bridge.tap({selector:'~login'});
  assert.equal(fake.clicked(),1);
  await bridge.launchApp();
  assert.ok(fake.calls.some(c=>c.method==='DELETE' && c.url==='/session/session-1'));
  assert.equal(bridge.sessionId,'session-2');
  await bridge.stop();
  await bridge.stop();
  assert.equal(bridge.sessionId,undefined);
});
test('retries missing and hidden elements without repeating tap', async t => {
  const fake = await fakeAppium(t,{missing:2,hidden:1});
  const bridge = new AndroidBridge({serverUrl:fake.url,timeout:3000});
  await bridge.launchApp();
  await bridge.tap({selector:'~login'});
  assert.equal(fake.clicked(),1);
  assert.equal(fake.calls.filter(c=>c.url.endsWith('/element')).length,4);
  await bridge.stop();
});
test('assertions retry current element and fail on deadline; invalid selector fails immediately', async t => {
  const fake = await fakeAppium(t,{delayedText:2});
  const bridge = new AndroidBridge({serverUrl:fake.url,timeout:3000});
  await bridge.launchApp();
  await bridge.assert({selector:'~welcome',assertion:'have.text',expected:'Welcome!'});
  await bridge.assert({selector:'~welcome',assertion:'contain.text',expected:'Welcome'});
  await bridge.assert({selector:'~welcome',assertion:'be.visible'});
  await bridge.assert({selector:'~welcome',assertion:'be.enabled'});
  await bridge.assert({selector:'~absent',assertion:'not.exist'});
  await bridge.assert({selector:'~absent',assertion:'not.be.visible'});
  await assert.rejects(bridge.assert({selector:'~absent',assertion:'exist',timeout:120}),/Timed out/);
  await assert.rejects(bridge.assert({selector:'~broken',assertion:'exist'}),/bad selector/);
  await assert.rejects(bridge.assert({selector:'~welcome',assertion:'eq'}),/Unsupported/);
  await bridge.stop();
});
test('native screenshot is written in artifact directory, swipe uses W3C touch actions', async t => {
  const fake = await fakeAppium(t);
  const dir = await fs.mkdtemp(path.join(process.cwd(),'test-artifacts-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const bridge = new AndroidBridge({serverUrl:fake.url,artifactsDir:dir});
  await bridge.launchApp();
  const file = await bridge.screenshot({name:'../../login!'});
  assert.equal(path.dirname(file),dir);
  assert.deepEqual(await fs.readFile(file),png);
  assert.equal(await bridge.source(),'<hierarchy/>');
  await bridge.swipe({direction:'up',duration:350});
  const actions = fake.calls.find(c=>c.url.endsWith('/actions') && c.method==='POST').body.actions[0];
  assert.equal(actions.parameters.pointerType,'touch');
  assert.ok(actions.actions[0].y>actions.actions[3].y);
  await bridge.back();
  await bridge.hideKeyboard();
  await bridge.hideKeyboard();
  assert.equal(fake.calls.filter(c=>c.url.endsWith('/hide_keyboard')).length,1);
  await bridge.stop();
});
test('Node plugin registers lifecycle cleanup and serializable tasks', async t => {
  const fake = await fakeAppium(t);
  const events = {};
  const config = {env:{kept:true},projectRoot:process.cwd()};
  assert.equal(registerMobileTasks((event,callback)=>events[event]=callback,config,{serverUrl:fake.url}),config);
  assert.equal(config.env.kept,true);
  assert.equal(config.env.cypressMobile.timeout,15000);
  assert.equal(await events.task['mobile:launch'](),null);
  assert.equal(await events.task['mobile:tap']({selector:'~login'}),null);
  await events['after:spec']();
  await assert.rejects(events.task['mobile:tap']({selector:'~login'}),/No mobile session/);
  await events['after:run']();
});
test('browser API queues correctly ordered tasks and handles failure hook; duplicate install harmless', async t => {
  const fake = await fakeAppium(t);
  const dir = await fs.mkdtemp(path.join(process.cwd(),'test-artifacts-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const events = {};
  const config = registerMobileTasks((event,callback)=>events[event]=callback,{}, {serverUrl:fake.url,artifactsDir:dir});
  const queue = [], commands = {};
  let hook;
  const cy = {task:(name,arg,opts)=>{queue.push({name,arg,opts});return {queued:true};}};
  const Cypress = {Commands:{add:(name,fn)=>commands[name]=fn},env:name=>config.env[name]};
  const runtime = {cy,Cypress,afterEach:fn=>hook=fn};
  installMobileCommands(runtime);
  installMobileCommands(runtime);
  cy.mobile.launchApp();
  cy.mobile.get('~email').clear().type('test@example.com').should('have.text','test@example.com');
  commands.mobileTap('~login');
  hook.call({currentTest:{state:'failed',title:'login should work'}});
  assert.deepEqual(queue.map(q=>q.name),['mobile:launch','mobile:clear','mobile:type','mobile:assert','mobile:tap','mobile:failureScreenshot']);
  assert.equal(queue[2].opts.log,false);
  for (const q of queue) await events.task[q.name](q.arg);
  assert.equal((await fs.readdir(dir)).length,1);
  await events['after:run']();
});
test('invalid input and failure screenshot do not cause uncontrolled behavior', async t => {
  const fake = await fakeAppium(t);
  assert.throws(()=>new AndroidBridge({app:{path:'../private.apk'}}),/stay inside/);
  assert.throws(()=>new AndroidBridge({timeout:-1}),/Timeout/);
  const bridge = new AndroidBridge({serverUrl:fake.url});
  assert.equal(await bridge.failureScreenshot({name:'no-session'}),null);
  await bridge.launchApp();
  await assert.rejects(bridge.swipe({direction:'bad'}),/expects/);
  await bridge.stop();
});

test('embedded preview captures after successful actions only and reuses artifact PNGs',async t=>{
  const fake=await fakeAppium(t);
  const dir=await fs.mkdtemp(path.join(process.cwd(),'test-preview-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const viewerModule=require('../dist/viewer.js');
  const original=viewerModule.createManagedViewer;
  const captureRoutes=[],published=[];
  const mock={
    url:async()=> 'http://127.0.0.1:12345/example/',
    captureStep:async()=>{captureRoutes.push(fake.calls.at(-1).url);return true;},
    publish:frame=>published.push(frame),close:async()=>{}
  };
  viewerModule.createManagedViewer=()=>mock;
  t.after(()=>{viewerModule.createManagedViewer=original;});
  const events={};
  registerMobileTasks((event,callback)=>events[event]=callback,{},{serverUrl:fake.url,artifactsDir:dir});
  await events.task['mobile:launch']();
  await events.task['mobile:tap']({selector:'~login'});
  assert.deepEqual(captureRoutes,['/session','/session/session-1/element/element1/click']);
  await events.task['mobile:assert']({selector:'~login',assertion:'exist'});
  await assert.rejects(events.task['mobile:tap']({selector:'~broken'}),/bad selector/);
  assert.equal(captureRoutes.length,2);
  const file=await events.task['mobile:screenshot']({name:'login'});
  assert.deepEqual(published,[png]);
  assert.deepEqual(await fs.readFile(file),png);
  assert.equal(captureRoutes.length,2);
  mock.captureStep=async()=>{throw new Error('preview unavailable');};
  assert.equal(await events.task['mobile:tap']({selector:'~login'}),null);
  await events['after:run']();
});
