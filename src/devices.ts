export type AndroidVersion = 14 | 15;
export type DeviceProfile = {
  id: string; label: string; versions: readonly AndroidVersion[];
  width: number; height: number; density: number;
};
export type DeviceSelection = { device: string; android: AndroidVersion };
export type DeviceRequest = { device?: string; android?: AndroidVersion };
export const PROFILES: readonly DeviceProfile[] = [
  {id:'samsung-s24',label:'Samsung Galaxy S24-like',versions:[14],width:1080,height:2340,density:420},
  {id:'samsung-s25',label:'Samsung Galaxy S25-like',versions:[15],width:1080,height:2340,density:420},
  {id:'pixel-8',label:'Google Pixel 8-like',versions:[14],width:1080,height:2400,density:420},
  {id:'pixel-9',label:'Google Pixel 9-like',versions:[15],width:1080,height:2424,density:420},
  {id:'tablet',label:'Android Tablet',versions:[14,15],width:1600,height:2560,density:320},
];
export const DEFAULT: DeviceSelection = {device:'samsung-s24',android:14};
export function profile(id:string):DeviceProfile {
  const found=PROFILES.find(p=>p.id===id);
  if(!found)throw new Error('Invalid arguments: unknown device "'+id+'". Run cypress-mobile devices.');
  return found;
}
export function androidVersion(value:string):AndroidVersion {
  if(value==='14'||value==='15')return Number(value) as AndroidVersion;
  throw new Error('Invalid arguments: --android must be 14 or 15.');
}
export function resolveDevice(request:DeviceRequest={}, previous:DeviceSelection=DEFAULT):DeviceSelection {
  const selected=profile(request.device??previous.device);
  const android=request.android??(request.device&&request.device!==previous.device?selected.versions[0]:previous.android);
  if(!selected.versions.includes(android))throw new Error(selected.id+' supports Android '+selected.versions.join(' or ')+'. Run cypress-mobile devices.');
  return {device:selected.id,android};
}
export function apiLevel(android:AndroidVersion):number{return android===14?34:35;}
export function systemImage(android:AndroidVersion):string{return 'system-images;android-'+apiLevel(android)+';google_apis;x86_64';}
export function selectionLabel(selection:DeviceSelection):string{return profile(selection.device).label+' · Android '+selection.android+' · API '+apiLevel(selection.android);}
export function avdName(base:string,selection:DeviceSelection):string {
  return selection.device===DEFAULT.device&&selection.android===DEFAULT.android?base:base+'-'+selection.device+'-api'+apiLevel(selection.android);
}
export function selectionFromAvd(base:string,name:string):DeviceSelection|undefined {
  for(const p of PROFILES)for(const android of p.versions){
    const selection={device:p.id,android};
    if(avdName(base,selection)===name)return selection;
  }
}
export function profileOverrides(selection:DeviceSelection):string {
  const p=profile(selection.device);
  return ['hw.lcd.width='+p.width,'hw.lcd.height='+p.height,'hw.lcd.density='+p.density,'skin.name='+p.width+'x'+p.height,'skin.path=_no_skin','showDeviceFrame=no'].join('\n')+'\n';
}
