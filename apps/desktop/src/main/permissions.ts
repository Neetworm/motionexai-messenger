import { desktopCapturer, dialog, type BrowserWindow } from 'electron';
import { trustedOrigin, type DesktopConfig } from '../shared/policy';
/** No renderer source enumeration, filesystem, clipboard read, or device access. */
export function installPermissions(win:BrowserWindow,config:DesktopConfig){
 const wc=win.webContents, ses=wc.session;
 let epoch=0, prompting=false;
 const approved=new Set<string>();
 wc.on('did-start-navigation',details=>{if(details.isMainFrame&&!details.isSameDocument){epoch++;approved.clear();}});
 const valid=(url:string|undefined,main:boolean)=>!win.isDestroyed()&&main&&typeof url==='string'&&trustedOrigin(url,config.appOrigin)&&trustedOrigin(wc.getURL(),config.appOrigin);
 ses.setPermissionCheckHandler((contents,permission,origin,details)=>{
  if(contents!==wc||!valid(origin,details.isMainFrame))return false;
  if(permission==='clipboard-sanitized-write')return true;
  if(permission==='media'&&'mediaType' in details){const kind=details.mediaType;return typeof kind==='string'&&approved.has(kind);}
  return false;
 });
 ses.setPermissionRequestHandler((contents,permission,callback,details)=>{
  if(contents!==wc||!valid(details.requestingUrl,details.isMainFrame)){callback(false);return;}
  if(permission==='clipboard-sanitized-write'){callback(true);return;}
  // Display selection itself is controlled by setDisplayMediaRequestHandler.
  // Deny generic/legacy display-capture permission requests rather than allowing arbitrary source IDs.
  if(permission!=='media'||!('mediaTypes' in details)||prompting){callback(false);return;}
  const kinds=details.mediaTypes;
  if(!kinds?.length||kinds.some(k=>k!=='audio'&&k!=='video')){callback(false);return;}
  if(kinds.every(k=>approved.has(k))){callback(true);return;}
  const current=epoch;prompting=true;
  void dialog.showMessageBox(win,{type:'question',title:'Media permission',message:`Allow MotionexAI to use ${kinds.map(k=>k==='audio'?'your microphone':'your camera').join(' and ')}?`,buttons:['Deny','Allow'],defaultId:0,cancelId:0,noLink:true}).then(({response})=>{
   const allow=response===1&&current===epoch&&valid(details.requestingUrl,details.isMainFrame);if(allow)kinds.forEach(k=>approved.add(k));callback(allow);
  },()=>callback(false)).finally(()=>{prompting=false;});
 });
 ses.setDevicePermissionHandler(()=>false);
 ses.setDisplayMediaRequestHandler((req,callback)=>{
  const frame=req.frame,current=epoch;
  const permitted=()=>valid(req.securityOrigin,!!frame&&frame===wc.mainFrame)&&current===epoch;
  if(!permitted()||!req.userGesture||!req.videoRequested||req.audioRequested||prompting){callback(null);return;}
  prompting=true;
  void (async()=>{
   try{
    const sources=(await desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false})).slice(0,20);
    if(!permitted()||!sources.length){callback(null);return;}
    const names=sources.map((s,i)=>`${i+1}. ${s.name.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,100)}`);
    const {response}=await dialog.showMessageBox(win,{type:'question',title:'Choose screen or window',message:'Share only the selected display or window. Other participants may see its contents.',buttons:['Cancel',...names],defaultId:0,cancelId:0,noLink:true});
    const source=response>0?sources[response-1]:undefined;
    callback(source&&permitted()?{video:source}:null);
   }catch{try{callback(null);}catch{/* frame destroyed */}}finally{prompting=false;}
  })();
 });
}
