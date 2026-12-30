const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const vm=require('node:vm');
const {parseHierarchy,parseBounds,xpathLiteral,pickNode,cypressSnippet}=require('../dist/inspector-selectors.js');
const {readDeviceInfo,makeCapture,makeAdbCommand,pngDimensions,InspectorServer}=require('../dist/inspector.js');
const {parseSelector}=require('../dist/protocol.js');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRysAAAAASUVORK5CYII=','base64');
const xml=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2340]">
<node class="android.widget.Button" content-desc="login-button" text="Sign in" resource-id="com.example:id/login" clickable="true" bounds="[100,500][980,600]"/>
<node class="android.widget.EditText" content-desc="email-input" resource-id="com.example:id/email" text="a&amp;b@example.com" bounds="[100,200][980,300]" />
<node class="android.widget.EditText" resource-id="com.example:id/password" password="true" text="do-not-expose" bounds="[100,310][980,420]"/>
<node class="android.widget.TextView" resource-id="duplicate" text="She said &quot;it&apos;s fine&quot;" bounds="[50,680][400,760]"/>
<node class="android.widget.TextView" resource-id="duplicate" text="Same" bounds="[50,780][400,860]"/>
<node class="android.widget.TextView" resource-id="duplicate" text="Same" bounds="[50,880][400,960]"/>
</node></hierarchy>`;
const activeXml=xml.replace(/<node class="([^"]+)"/g,'<$1 class="$1"').replace('</node>','</android.widget.FrameLayout>');
test('Android XML supports ADB node and Appium class tags; preferred selectors are unique and password text stays private',()=>{
  for(const sample of [xml,activeXml]){
    const nodes=parseHierarchy(sample);
    assert.equal(nodes.length,7);
    assert.equal(nodes[1].parentId,0);
    assert.equal(nodes[1].candidates[0].selector,'~login-button');
    assert.ok(nodes[1].candidates.some(c=>c.selector==='id=com.example:id/login'));
    assert.equal(nodes[2].text,'a&b@example.com');
    assert.equal(nodes[2].editable,true);
    assert.equal(nodes[3].password,true);
    assert.equal(nodes[3].text,'');
    assert.ok(!JSON.stringify(nodes).includes('do-not-expose'));
    assert.equal(nodes[4].text,'She said "it\'s fine"');
    assert.match(nodes[4].candidates[0].selector,/concat\(/);
    assert.ok(!nodes[4].candidates.some(c=>c.selector==='id=duplicate'));
    assert.equal(nodes[5].candidates[0].strategy,'Positional XPath');
    assert.match(nodes[5].candidates[0].selector,/\[2\]$/);
    for(const n of nodes)for(const candidate of n.candidates)assert.ok(parseSelector(candidate.selector).value);
  }
});
test('duplicate accessibility IDs and IDs get a composite selector or position; invalid XML is rejected',()=>{
  const nodes=parseHierarchy('<hierarchy><node class="android.widget.TextView" content-desc="duplicate" resource-id="a" text="one"/><node class="android.widget.TextView" content-desc="duplicate" resource-id="a" text="one"/><node class="android.widget.TextView" content-desc="duplicate" resource-id="a" text="two"/></hierarchy>');
  assert.ok(nodes.every(n=>n.candidates.every(c=>c.selector!=='~duplicate'&&c.selector!=='id=a')));
  assert.equal(nodes[2].candidates[0].selector,"xpath=//*[@text='two']");
  assert.throws(()=>parseHierarchy('<!DOCTYPE hierarchy [<!ENTITY x SYSTEM "file:///etc/passwd">]><hierarchy/>'),/Unsupported/);
  assert.throws(()=>parseHierarchy('<hierarchy><node class="x"></hierarchy>'),/Mismatched/);
  assert.throws(()=>parseHierarchy('<html/>'),/native Android hierarchy/);
  assert.throws(()=>parseHierarchy('<hierarchy><node class="x" bad></node></hierarchy>'),/Invalid XML attributes/);
  assert.equal(xpathLiteral("a'b\"c"),"concat('a', \"'\", 'b\"c')");
});
test('literal resource IDs generate exact XPath while qualified IDs retain the native id strategy',()=>{
  const sample=`<hierarchy>
    <node class="android.widget.EditText" resource-id="LoginScreen.UsernameField"/>
    <node class="android.widget.EditText" resource-id="LoginScreen.PasswordField" password="true"/>
    <node class="android.widget.Button" resource-id="LoginScreen.LoginBtn" text="Login"/>
    <node class="android.widget.TextView" resource-id="plain_id"/>
    <node class="android.widget.Button" resource-id="com.example:id/login"/>
    <node class="android.widget.TextView" resource-id="android:id/message"/>
    <node class="android.widget.Button" resource-id="LoginScreen.WithDescription" content-desc="preferred"/>
    <node class="android.widget.TextView" resource-id="com.example:id/odd-value"/>
  </hierarchy>`;
  const nodes=parseHierarchy(sample);
  for(const node of [...nodes.slice(0,4),nodes[7]]){
    const expected=`//*[@resource-id='${node.resourceId}']`;
    assert.equal(node.candidates[0].selector,'xpath='+expected);
    assert.equal(node.candidates[0].strategy,'Resource ID XPath');
    assert.match(node.candidates[0].note,/without Appium package auto-prefixing/);
    assert.deepEqual(parseSelector(node.candidates[0].selector),{using:'xpath',value:expected});
    assert.ok(node.candidates.every(c=>!c.selector.startsWith('id=')));
  }
  assert.equal(nodes[4].candidates[0].selector,'id=com.example:id/login');
  assert.equal(nodes[5].candidates[0].selector,'id=android:id/message');
  assert.equal(nodes[6].candidates[0].selector,'~preferred');
  assert.equal(nodes[6].candidates[1].selector,"xpath=//*[@resource-id='LoginScreen.WithDescription']");
});
test('literal ID XPath safely escapes quotes and never presents duplicate resource IDs as unique',()=>{
  const nodes=parseHierarchy(`<hierarchy>
    <node class="android.widget.TextView" resource-id="tag&apos;with&quot;quotes"/>
    <node class="android.widget.TextView" resource-id="shared.tag" text="first"/>
    <node class="android.widget.TextView" resource-id="shared.tag" text="second"/>
  </hierarchy>`);
  assert.equal(nodes[0].candidates[0].selector,`xpath=//*[@resource-id=concat('tag', "'", 'with"quotes')]`);
  for(const node of nodes.slice(1)){
    assert.ok(node.candidates.every(c=>c.selector!=="xpath=//*[@resource-id='shared.tag']"&&c.selector!=='id=shared.tag'));
    assert.ok(node.candidates.some(c=>c.strategy==='Combined XPath'&&c.selector.includes("@resource-id='shared.tag'")));
  }
});
test('device hit testing picks the deepest smallest visible element and valid snippets preserve escaping',()=>{
  const nodes=parseHierarchy(xml);
  assert.equal(pickNode(nodes,200,550).id,1);
  assert.equal(pickNode(nodes,200,250).id,2);
  assert.equal(pickNode(nodes,1100,250),undefined);
  assert.equal(parseBounds('[0,0][0,0]'),null);
  const selector='~with "quotes" \\ slash';
  const actions=[];
  const cy={mobile:{get:value=>{assert.equal(value,selector);return {tap:()=>actions.push('tap'),should:value=>actions.push(value),type:value=>actions.push(value),text:()=>({should:()=>actions.push('text')})}}}};
  for(const action of ['get','tap','visible','type','text'])vm.runInNewContext(cypressSnippet(selector,action),{cy});
  assert.deepEqual(actions,['tap','be.visible','your text','text']);
});
async function fakeAppium(t,initial){
  let sessions=initial;
  const calls=[];
  const server=http.createServer((req,res)=>{
    calls.push([req.method,req.url]);let value;
    if(req.url==='/sessions')value=sessions;
    else if(req.url.endsWith('/source'))value=activeXml;
    else if(req.url.endsWith('/screenshot'))value=png.toString('base64');
    else{res.writeHead(404);res.end('{}');return;}
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({value}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {url:'http://127.0.0.1:'+server.address().port,calls,setSessions:v=>sessions=v};
}
test('inspector reads active managed Appium session without ADB, creating or deleting sessions',async t=>{
  const appium=await fakeAppium(t,[{id:'current-session',capabilities:{udid:'emulator-5554'}}]);
  let verified=0;
  const capture=makeCapture({serial:'emulator-5554',appiumUrl:appium.url,verify:()=>verified++,adb:async()=>{throw new Error('must not use ADB');}});
  const result=await capture();
  assert.equal(verified,1);assert.equal(result.source,'appium');assert.equal(result.width,1);assert.equal(result.height,1);
  assert.equal(result.nodes[1].candidates[0].selector,'~login-button');
  assert.deepEqual(appium.calls,[['GET','/sessions'],['GET','/session/current-session/source'],['GET','/session/current-session/screenshot']]);
});
test('inspector uses bounded ADB dump and PNG only with no active sessions, removes its temporary XML',async t=>{
  const appium=await fakeAppium(t,[]),calls=[];
  const adb=async(args,timeout)=>{
    calls.push({args,timeout});if(args[2]==='shell'&&args[3]==='uiautomator')return Buffer.from('dumped');
    if(args[3]==='cat')return Buffer.from(xml);
    if(args[3]==='screencap')return png;
    if(args[3]==='rm')return Buffer.alloc(0);
    throw new Error('unexpected command');
  };
  const capture=makeCapture({serial:'emulator-5554',appiumUrl:appium.url,adb});
  const result=await capture();assert.equal(result.source,'adb');assert.equal(result.nodes.length,7);
  const remote=calls[0].args[5];
  assert.match(remote,/^\/data\/local\/tmp\/cypress-mobile-inspector-[a-f0-9-]+\.xml$/);
  assert.deepEqual(calls.map(c=>c.args),[
    ['-s','emulator-5554','shell','uiautomator','dump',remote],
    ['-s','emulator-5554','exec-out','cat',remote],
    ['-s','emulator-5554','exec-out','screencap','-p'],
    ['-s','emulator-5554','shell','rm','-f',remote]
  ]);
  assert.deepEqual(appium.calls,[['GET','/sessions'],['GET','/sessions']]);
  assert.ok(calls.every(c=>c.timeout<=20000));
});
test('inspector refuses unknown sessions, detects a newly started session, and cleans temporary files on failure',async t=>{
  const appium=await fakeAppium(t,[{id:'wrong',capabilities:{udid:'emulator-5556'}}]);
  let calls=[];
  const adb=async(args)=>{calls.push(args);if(args[3]==='cat')throw new Error('dump failed');return Buffer.alloc(0);};
  const capture=makeCapture({serial:'emulator-5554',appiumUrl:appium.url,adb});
  await assert.rejects(capture(),/unique active session/);assert.equal(calls.length,0);
  appium.setSessions([]);
  await assert.rejects(capture(),/dump failed/);assert.equal(calls.at(-1)[3],'rm');
  calls=[];
  const changing=makeCapture({serial:'emulator-5554',appiumUrl:appium.url,adb:async(args)=>{
    if(args[3]==='cat')return Buffer.from(xml);
    if(args[3]==='screencap'){appium.setSessions([{id:'new',capabilities:{udid:'emulator-5554'}}]);return png;}
    return Buffer.alloc(0);
  }});
  await assert.rejects(changing(),/session started during capture/);
  assert.throws(()=>makeCapture({serial:'emulator-5554',appiumUrl:'http://example.org:4723',adb}),/loopback/);
  assert.throws(()=>pngDimensions(Buffer.from('invalid')),/PNG/);
});
test('loopback inspector serves static UI and captures only explicit authenticated-path POST requests',async t=>{
  let count=0,release;
  const capture=async()=>{count++;await new Promise(r=>release=r);return {source:'adb',...pngDimensions(png),png:png.toString('base64'),nodes:parseHierarchy(xml),capturedAt:new Date().toISOString()};};
  const inspector=new InspectorServer(capture);t.after(()=>inspector.close());
  const url=await inspector.url();assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/$/);
  const page=await fetch(url);assert.equal(page.status,200);
  const html=await page.text();assert.match(html,/Mobile Element Inspector/);
  const author=require('../package.json').author;
  assert.equal(author,'Petros Plakogiannis');
  assert.match(html,/<footer>[\s\S]*Created by <strong>Petros Plakogiannis<\/strong>[\s\S]*<\/footer>/);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const script=await(await fetch(url+'app.js')).text();assert.doesNotThrow(()=>new vm.Script(script));
  assert.match(await(await fetch(url+'style.css')).text(),/grid-template-columns/);
  assert.equal((await fetch(new URL('/capture',url))).status,404);
  assert.equal((await fetch(url+'capture')).status,405);
  const post={method:'POST',headers:{'Content-Type':'application/json'},body:'{}'};
  assert.equal((await fetch(url+'capture',{...post,headers:{...post.headers,Origin:'https://example.org'}})).status,403);
  assert.equal(count,0);
  const first=fetch(url+'capture',post);
  for(let i=0;i<100&&!release;i++)await new Promise(r=>setTimeout(r,5));
  assert.ok(release);
  assert.equal((await fetch(url+'capture',post)).status,409);
  release();const result=await(await first).json();
  assert.equal(result.nodes[1].candidates[0].selector,'~login-button');assert.equal(count,1);
});
test('ADB transport uses argument arrays and binary output, no shell',async t=>{
  if(process.platform==='win32')return;
  const temp=await fs.mkdtemp(path.join(process.cwd(),'inspector-adb-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const executable=path.join(temp,'adb');
  await fs.writeFile(executable,'#!/usr/bin/env node\nif(JSON.stringify(process.argv.slice(2))!==JSON.stringify(["-s","emulator-5554","exec-out","screencap","-p"]))process.exit(4);process.stdout.write(Buffer.from('+JSON.stringify(png.toString('base64'))+', "base64"));\n',{mode:0o755});
  const adb=makeAdbCommand(executable,[]);
  assert.deepEqual(await adb(['-s','emulator-5554','exec-out','screencap','-p']),png);
});
test('browser inspector selects by screenshot coordinates, generates code, and runs the APK workflow',async()=>{
  // Small DOM/Canvas fixture; exercises actual browser script without requiring a browser binary.
  class Node {
    constructor(tag='div'){this.tag=tag;this.children=[];this.style={};this.dataset={};this.attrs={};this.events={};this.value='';this.textContent='';this.hidden=false;this.clientWidth=540;this.clientHeight=1170;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(k,fn){this.events[k]=fn;}
    querySelector(){return null;}
    click(){this.clicked=true;}
    getBoundingClientRect(){return {left:20,top:40,width:540,height:1170};}
    getContext(){return {clearRect(){},drawImage(){},fillRect(){},strokeRect(){}};}
    scrollIntoView(){}
  }
  const dom=new Map(),clipboard=[];
  const document={getElementById:id=>{if(!dom.has(id))dom.set(id,new Node());return dom.get(id);},createElement:tag=>new Node(tag),createDocumentFragment:()=>new Node('fragment')};
  const result={source:'appium',width:1080,height:2340,png:png.toString('base64'),nodes:parseHierarchy(xml.replace('com.example:id/password','LoginScreen.PasswordField')),capturedAt:new Date().toISOString()};
  const apk={id:'selected-apk',filename:'My Test.apk',relativePath:'apps/com-example-abc.apk',bytes:4096,packageName:'com.example',activity:'com.example.MainActivity',versionName:'1.2.3',launchableActivities:['com.example.MainActivity']};
  const config={configPath:'cypress.mobile.com-example-abc.config.cjs',specPath:'cypress/e2e/mobile-apps/com-example-abc/launch.cy.js',command:'npx cypress-mobile open -- --config-file cypress.mobile.com-example-abc.config.cjs',kept:[]};
  const file={name:apk.filename,size:apk.bytes},requests=[];
  let rejectInstall=true;
  const sandbox={document,navigator:{clipboard:{writeText:async text=>clipboard.push(text)}},fetch:async(url,opts)=>{
    if(url==='device')return {ok:true,json:async()=>({profile:'Google Pixel 9-like',android:'15',api:'35'})};
    if(url==='apk/status')return {ok:true,json:async()=>({enabled:true,app:null,maxBytes:536870912})};
    requests.push(url);
    assert.equal(opts.method,'POST');
    if(url==='apk/load'){
      assert.equal(opts.body,file);
      assert.equal(opts.headers['X-APK-Name'],'My%20Test.apk');
      return {ok:true,json:async()=>apk};
    }
    if(url==='apk/install'||url==='apk/generate'){
      assert.deepEqual(JSON.parse(opts.body),{id:apk.id});
      if(url==='apk/generate')return {ok:true,json:async()=>config};
      if(rejectInstall)return {ok:false,json:async()=>({error:'An Appium session is active.'})};
      return {ok:true,json:async()=>({installed:true,launched:true,message:'APK installed and activity launched.'})};
    }
    assert.equal(url,'capture');return {ok:true,json:async()=>result};
  },AbortSignal,ResizeObserver:class{observe(){}},Image:class{
    naturalWidth=1080;naturalHeight=2340;
    set src(value){assert.match(value,/^data:image\/png;base64,/);queueMicrotask(()=>this.onload());}
  }};
  const js=await fs.readFile(path.join(__dirname,'../templates/inspector/app.js'),'utf8');
  vm.runInNewContext(js,sandbox);
  await dom.get('refresh').events.click();
  assert.equal(dom.get('status').textContent,'Snapshot ready');
  assert.equal(dom.get('device-info').textContent,'Google Pixel 9-like · Android 15 · API 35');
  // Android screen [100,500..980,600]: displayed at half scale.
  dom.get('canvas').events.click({clientX:120,clientY:315});
  assert.equal(dom.get('element-name').textContent,'android.widget.Button');
  assert.equal(dom.get('selector-value').value,'~login-button');
  assert.equal(dom.get('code').value,'cy.mobile.get("~login-button").tap();');
  await dom.get('copy-code').events.click();assert.deepEqual(clipboard,['cy.mobile.get("~login-button").tap();']);
  dom.get('action').value='visible';dom.get('action').events.change();
  assert.equal(dom.get('code').value,'cy.mobile.get("~login-button").should(\'be.visible\');');
  // The unqualified resource ID must be copyable as an exact XPath in the real UI script.
  dom.get('canvas').events.click({clientX:120,clientY:220});
  assert.equal(dom.get('element-name').textContent,'android.widget.EditText');
  assert.equal(dom.get('locator').children[0].textContent,'Resource ID XPath · suggested');
  const rawIdSelector="xpath=//*[@resource-id='LoginScreen.PasswordField']";
  assert.equal(dom.get('selector-value').value,rawIdSelector);
  assert.equal(dom.get('code').value,`cy.mobile.get(${JSON.stringify(rawIdSelector)}).type('your text');`);
  await dom.get('copy-selector').events.click();assert.equal(clipboard.at(-1),rawIdSelector);
  await dom.get('copy-code').events.click();assert.equal(clipboard.at(-1),dom.get('code').value);
  dom.get('parent').events.click();assert.equal(dom.get('element-name').textContent,'android.widget.FrameLayout');
  dom.get('load-apk').events.click();assert.equal(dom.get('apk-file').clicked,true);
  dom.get('apk-file').files=[file];await dom.get('apk-file').events.change();
  assert.equal(dom.get('apk-package').textContent,apk.packageName);
  assert.equal(dom.get('apk-activity').textContent,apk.activity);
  assert.equal(dom.get('install-apk').disabled,false);
  await dom.get('install-apk').events.click();
  assert.match(dom.get('apk-message').textContent,/session is active/);
  rejectInstall=false;await dom.get('install-apk').events.click();
  assert.equal(dom.get('status').textContent,'Snapshot ready');
  assert.match(dom.get('apk-message').textContent,/installed and activity launched/);
  await dom.get('generate-config').events.click();
  assert.equal(dom.get('apk-config').hidden,false);
  assert.equal(dom.get('apk-run-command').value,config.command);
  await dom.get('copy-run-command').events.click();
  assert.equal(clipboard.at(-1),config.command);
  assert.deepEqual(requests,['capture','apk/load','apk/install','apk/install','capture','apk/generate']);
});

test('Inspector reads runtime Android release and SDK from the selected serial, and does not invent unavailable values',async()=>{
  const commands=[];
  const target={serial:'emulator-5556',deviceProfile:'Android Tablet',adb:async(args)=>{
    commands.push(args);
    return Buffer.from(args.at(-1)==='ro.build.version.release'?'15\r\n':'35\r\n');
  }};
  assert.deepEqual(await readDeviceInfo(target),{profile:'Android Tablet',android:'15',api:'35'});
  assert.deepEqual(commands,[['-s','emulator-5556','shell','getprop','ro.build.version.release'],['-s','emulator-5556','shell','getprop','ro.build.version.sdk']]);
  assert.deepEqual(await readDeviceInfo({...target,adb:async()=>{throw new Error('offline');}}),{profile:'Android Tablet',android:null,api:null});
});
