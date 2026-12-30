'use strict';
const byId=id=>document.getElementById(id);
const ui=Object.fromEntries(['device-info','refresh','status','canvas','screen','empty','dimensions','count','search','tree','tree-summary','parent','selection-empty','selection','element-name','element-flags','attributes','locator','locator-note','selector-value','action','code','copy-selector','copy-code','copy-feedback','capture-info','load-apk','apk-file','apk-panel','apk-name','apk-path','apk-package','apk-activity','apk-version','apk-metadata','apk-message','install-apk','generate-config','apk-config','apk-config-path','apk-spec-path','apk-run-command','copy-run-command'].map(id=>[id,byId(id)]));
const ctx=ui.canvas.getContext('2d');
let snapshot=null, image=null, selected=null, busy=false, loadedApk=null, apkBusy=false, apkEnabled=true, apkLimit=512*1024*1024;
function status(message,kind=''){ui.status.textContent=message;ui.status.className='connection '+kind;}
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
function shortClass(node){return node.className.split('.').at(-1);}
function label(node){return node.accessibilityId||node.text||node.resourceId||'';}
function snippet(selector,action){const base='cy.mobile.get('+JSON.stringify(selector)+')';return base+({tap:'.tap()',visible:".should('be.visible')",type:".type('your text')",text:".text().should('eq', 'expected text')",get:''}[action]||'')+';';}
function renderTree(){
  ui.tree.replaceChildren();if(!snapshot)return;
  const query=ui.search.value.trim().toLowerCase();
  const all=snapshot.nodes.filter(n=>[n.className,n.resourceId,n.accessibilityId,n.text,n.packageName].some(s=>s.toLowerCase().includes(query)));
  const visible=all.slice(0,600);
  if(selected&&!visible.some(n=>n.id===selected.id)&&all.some(n=>n.id===selected.id))visible.push(selected);
  const fragment=document.createDocumentFragment();
  for(const n of visible){
    const button=el('button','tree-item');button.type='button';button.dataset.node=String(n.id);button.setAttribute('aria-pressed',String(selected?.id===n.id));
    const level=Math.min(n.depth,7);
    const branch=el('span','branch','  '.repeat(level)+(level?'└':'·'));branch.style.whiteSpace='pre';branch.setAttribute('aria-hidden','true');
    const content=el('span','tree-content');content.append(el('span','tree-class',shortClass(n)||n.className),el('span','tree-label',label(n)||'No label'));
    button.append(branch,content);fragment.append(button);
  }
  if(!visible.length)fragment.append(el('div','tree-empty','No matching native elements.'));
  ui.tree.append(fragment);
  ui['tree-summary'].textContent=all.length>600?'Showing '+visible.length+' of '+all.length+' — search to narrow results':all.length+' matching elements';
}
function draw(){
  if(!image||!snapshot)return;
  ctx.clearRect(0,0,ui.canvas.width,ui.canvas.height);ctx.drawImage(image,0,0,ui.canvas.width,ui.canvas.height);
  if(!selected?.bounds)return;
  const b=selected.bounds,scale=ui.canvas.width/Math.max(1,ui.canvas.getBoundingClientRect().width);
  const x=Math.max(0,b.x1),y=Math.max(0,b.y1),w=Math.max(0,Math.min(ui.canvas.width,b.x2)-x),h=Math.max(0,Math.min(ui.canvas.height,b.y2)-y);
  if(!w||!h)return;
  ctx.fillStyle='rgba(93,224,176,.24)';ctx.fillRect(x,y,w,h);ctx.strokeStyle='#5de0b0';ctx.lineWidth=Math.max(2,2*scale);ctx.strokeRect(x,y,w,h);
}
function fit(){
  if(!image||!snapshot)return;
  const scale=Math.min(ui.screen.clientWidth/snapshot.width,ui.screen.clientHeight/snapshot.height);
  if(scale<=0)return;
  ui.canvas.style.width=Math.floor(snapshot.width*scale)+'px';ui.canvas.style.height=Math.floor(snapshot.height*scale)+'px';draw();
}
function renderCode(){
  if(!selected)return;
  const candidate=selected.candidates[Number(ui.locator.value)]||selected.candidates[0];
  ui['selector-value'].value=candidate.selector;ui['locator-note'].textContent=candidate.note;
  ui.code.value=snippet(candidate.selector,ui.action.value);ui['copy-feedback'].textContent='';
}
function selectNode(n,scroll=false){
  if(!n)return;selected=n;ui['selection-empty'].hidden=true;ui.selection.hidden=false;
  ui.parent.disabled=n.parentId===null;ui['element-name'].textContent=n.className;
  ui['element-flags'].replaceChildren();
  for(const [text,active] of [[n.enabled?'Enabled':'Disabled',n.enabled],[n.clickable?'Clickable':'Not clickable',n.clickable],[n.visible?'Visible':'Hidden',n.visible],...(n.editable?[['Editable',true]]:[])])
    ui['element-flags'].append(el('span','flag'+(active?'':' off'),text));
  ui.attributes.replaceChildren();
  const attrs=[['resource-id',n.resourceId],['content-desc',n.accessibilityId],['text',n.password?'(password hidden)':n.text],['package',n.packageName],['bounds',n.bounds?'['+n.bounds.x1+','+n.bounds.y1+']['+n.bounds.x2+','+n.bounds.y2+']':'Unavailable']];
  for(const [name,value] of attrs){ui.attributes.append(el('div','attr-name',name),el('div','attr-value',value||'—'));}
  ui.locator.replaceChildren();n.candidates.forEach((c,i)=>{const option=el('option','',c.strategy+(i===0?' · suggested':''));option.value=String(i);ui.locator.append(option);});
  ui.locator.value='0';ui.action.value=n.editable?'type':n.clickable?'tap':'get';renderCode();renderTree();draw();
  if(scroll)ui.tree.querySelector('[data-node="'+n.id+'"]')?.scrollIntoView({block:'nearest'});
}
function clearSelection(){selected=null;ui.selection.hidden=true;ui['selection-empty'].hidden=false;ui.parent.disabled=true;}
function pickAt(x,y){
  const area=n=>(n.bounds.x2-n.bounds.x1)*(n.bounds.y2-n.bounds.y1);
  return snapshot.nodes.filter(n=>n.visible&&n.bounds&&x>=n.bounds.x1&&x<n.bounds.x2&&y>=n.bounds.y1&&y<n.bounds.y2)
    .sort((a,b)=>area(a)-area(b)||b.depth-a.depth||Number(b.clickable)-Number(a.clickable)||b.id-a.id)[0];
}
function decodeImage(result){return new Promise((resolve,reject)=>{const next=new Image();next.onload=()=>resolve(next);next.onerror=()=>reject(new Error('Could not decode Android screenshot'));next.src='data:image/png;base64,'+result.png;});}
async function refresh(){
  if(busy||apkBusy)return;busy=true;setApkControls();ui.refresh.disabled=true;ui.refresh.textContent='Capturing…';status('Capturing screen and elements…','loading');
  try{
    const response=await fetch('capture',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',cache:'no-store',signal:AbortSignal.timeout(85000)});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'Capture failed');
    const next=await decodeImage(result);
    if(next.naturalWidth!==result.width||next.naturalHeight!==result.height)throw new Error('Screenshot size mismatch');
    snapshot=result;image=next;clearSelection();ui.search.value='';
    ui.canvas.width=result.width;ui.canvas.height=result.height;ui.canvas.hidden=false;ui.empty.hidden=true;
    ui.dimensions.textContent=result.width+' × '+result.height;ui.count.textContent=result.nodes.length+' elements';
    renderTree();fit();status('Snapshot ready','ok');
    ui['capture-info'].textContent='Captured '+new Date(result.capturedAt).toLocaleTimeString()+' · '+(result.source==='appium'?'Existing Appium session':'ADB, no active session')+' · pause tests before refreshing.';
  }catch(e){status('Capture failed','error');ui['capture-info'].textContent=(snapshot?'Previous snapshot retained. ':'')+e.message;}
  finally{busy=false;ui.refresh.disabled=apkBusy;ui.refresh.textContent='Refresh screen';setApkControls();}
}
async function copy(field,label){
  if(!field.value)return;
  try{await navigator.clipboard.writeText(field.value);ui['copy-feedback'].textContent=label+' copied.';}
  catch{field.focus();field.select();ui['copy-feedback'].textContent='Clipboard unavailable — press Ctrl+C to copy.';}
}
ui.refresh.addEventListener('click',refresh);
ui.search.addEventListener('input',renderTree);
ui.tree.addEventListener('click',e=>{const btn=e.target.closest('button[data-node]');if(btn&&snapshot)selectNode(snapshot.nodes[Number(btn.dataset.node)]);});
ui.canvas.addEventListener('click',e=>{
  if(!snapshot)return;const rect=ui.canvas.getBoundingClientRect();
  const node=pickAt((e.clientX-rect.left)*snapshot.width/rect.width,(e.clientY-rect.top)*snapshot.height/rect.height);
  if(node){if(ui.search.value)ui.search.value='';selectNode(node,true);}
});
ui.parent.addEventListener('click',()=>{if(snapshot&&selected?.parentId!==null&&selected?.parentId!==undefined){ui.search.value='';selectNode(snapshot.nodes[selected.parentId],true);}});
ui.locator.addEventListener('change',renderCode);ui.action.addEventListener('change',renderCode);
ui['copy-selector'].addEventListener('click',()=>copy(ui['selector-value'],'Selector'));
ui['copy-code'].addEventListener('click',()=>copy(ui.code,'Cypress code'));
new ResizeObserver(fit).observe(ui.screen);

function apkMessage(text,kind=''){ui['apk-message'].textContent=text;ui['apk-message'].className='apk-message '+kind;}
function setApkControls(){
  const blocked=busy||apkBusy||!apkEnabled;
  ui['load-apk'].disabled=blocked;
  ui['install-apk'].disabled=blocked||!loadedApk;
  ui['generate-config'].disabled=blocked||!loadedApk;
  ui.refresh.disabled=busy||apkBusy;
}
function showConfig(config){
  ui['apk-config'].hidden=!config;
  if(!config){ui['apk-run-command'].value='';return;}
  ui['apk-config-path'].textContent=config.configPath;
  ui['apk-spec-path'].textContent='Starter spec: '+config.specPath;
  ui['apk-run-command'].value=config.command;
}
function showApk(app){
  loadedApk=app;
  ui['apk-panel'].hidden=false;
  ui['apk-name'].textContent=app.filename;
  ui['apk-path'].textContent=app.relativePath+' · '+(app.bytes/1024/1024).toFixed(1)+' MiB';
  ui['apk-package'].textContent=app.packageName;
  ui['apk-activity'].textContent=app.activity;
  ui['apk-version'].textContent=app.versionName||app.versionCode||'Unknown';
  ui['apk-metadata'].hidden=false;
  showConfig(app.config);
  setApkControls();
}
async function apkRequest(route,body,headers,timeout=210000){
  const response=await fetch('apk/'+route,{method:'POST',headers,body,cache:'no-store',signal:AbortSignal.timeout(timeout)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'APK operation failed');
  return result;
}
async function loadApk(file){
  if(!file||busy||apkBusy||!apkEnabled)return;
  ui['apk-panel'].hidden=false;
  if(!/\.apk$/i.test(file.name)){apkMessage('Choose a standalone .apk file.','error');ui['apk-file'].value='';return;}
  if(file.size<4||file.size>apkLimit){apkMessage('Choose an APK no larger than '+Math.floor(apkLimit/1024/1024)+' MiB.','error');ui['apk-file'].value='';return;}
  apkBusy=true;setApkControls();
  ui['apk-name'].textContent=file.name;
  ui['apk-path'].textContent='Reading APK manifest…';
  ui['apk-metadata'].hidden=true;showConfig(null);
  apkMessage('Saving the APK locally and detecting its launch activity…','loading');
  try{
    const app=await apkRequest('load',file,{'Content-Type':'application/vnd.android.package-archive','X-APK-Name':encodeURIComponent(file.name)});
    showApk(app);
    apkMessage(app.launchableActivities.length>1?'APK loaded. Multiple launcher activities detected; the first is selected.':'APK loaded. Install & Launch when Cypress sessions are closed, or generate the test config.','ok');
  }catch(error){
    if(loadedApk)showApk(loadedApk);
    else{ui['apk-name'].textContent=file.name;ui['apk-path'].textContent='APK not loaded';}
    apkMessage((loadedApk?'Previous APK retained. ':'')+error.message,'error');
  }finally{apkBusy=false;ui['apk-file'].value='';setApkControls();}
}
async function installApk(){
  if(!loadedApk||busy||apkBusy)return;
  const app=loadedApk;
  apkBusy=true;setApkControls();ui['install-apk'].textContent='Installing…';
  apkMessage('Installing APK and starting the detected activity…','loading');
  let launched=false;
  try{
    const result=await apkRequest('install',JSON.stringify({id:app.id}),{'Content-Type':'application/json'},240000);
    launched=result.launched===true;
    apkMessage(result.message,launched?'ok':'error');
    if(result.installed){
      // A prior snapshot can refer to a different app; never present it as current.
      snapshot=null;image=null;clearSelection();ui.canvas.hidden=true;ui.empty.hidden=false;
      ui.dimensions.textContent='Android';ui.count.textContent='0 elements';ui.tree.replaceChildren(el('div','tree-empty','Refresh to load the native hierarchy.'));
      ui['tree-summary'].textContent='Select from the screen or list';ui['capture-info'].textContent='Refresh after app launch to inspect the new screen.';
      status('Ready to capture');
    }
  }catch(error){apkMessage(error.message,'error');}
  finally{apkBusy=false;ui['install-apk'].textContent='Install & Launch';setApkControls();}
  if(launched)await refresh();
}
async function generateConfig(){
  if(!loadedApk||busy||apkBusy)return;
  apkBusy=true;setApkControls();apkMessage('Generating separate Cypress config and starter spec…','loading');
  try{
    const config=await apkRequest('generate',JSON.stringify({id:loadedApk.id}),{'Content-Type':'application/json'},45000);
    loadedApk.config=config;showConfig(config);
    apkMessage(config.kept.length?'Configuration ready. Existing files were kept unchanged.':'Configuration and launch test created. Copy the run command to start testing.','ok');
  }catch(error){apkMessage(error.message,'error');}
  finally{apkBusy=false;setApkControls();}
}
async function copyRunCommand(){
  const field=ui['apk-run-command'];if(!field.value)return;
  try{await navigator.clipboard.writeText(field.value);apkMessage('Run command copied.','ok');}
  catch{field.focus();field.select();apkMessage('Clipboard unavailable — press Ctrl+C to copy.');}
}
ui['load-apk'].addEventListener('click',()=>ui['apk-file'].click());
ui['apk-file'].addEventListener('change',()=>loadApk(ui['apk-file'].files?.[0]));
ui['install-apk'].addEventListener('click',installApk);
ui['generate-config'].addEventListener('click',generateConfig);
ui['copy-run-command'].addEventListener('click',copyRunCommand);
async function restoreApk(){
  try{
    const response=await fetch('apk/status',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)return;
    const state=await response.json();
    apkEnabled=state.enabled===true;
    if(Number.isSafeInteger(state.maxBytes)&&state.maxBytes>0)apkLimit=state.maxBytes;
    if(state.app&&!apkBusy&&!loadedApk){showApk(state.app);apkMessage('APK loaded. Close Cypress sessions before installing.','ok');}
    setApkControls();
  }catch{/* Inspector remains usable if the optional APK status request fails. */}
}
restoreApk();

async function showDeviceInfo(){
  try{
    const response=await fetch('device',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error('Device information unavailable');
    const info=await response.json();
    ui['device-info'].textContent=info.profile+' · Android '+(info.android??'unknown')+' · API '+(info.api??'unknown');
  }catch{ui['device-info'].textContent='Device information unavailable';}
}
showDeviceInfo();
