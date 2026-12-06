import { app, BrowserWindow, ipcMain, dialog, Menu, shell, type IpcMainInvokeEvent, type Tray } from 'electron';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createMainWindow, loadWorkspace, showWindow } from './windows';
import { createTray } from './tray';
import { closeNotifications, notificationsSupported, showTestNotification } from './notifications';
import { IpcChannel } from '../shared/ipc-channels';
import { externalUrl, parseConfig, trustedSender, validateAuthorization, redirectUri, LOGIN_PATH, LOGOUT_PATH, type DesktopConfig } from '../shared/policy';
import { receiveCallback } from './loopback';
import { installPermissions } from './permissions';
let win:BrowserWindow|null=null,tray:Tray|null=null,quitting=false,authFlow:AbortController|null=null,epoch=0;
let healthTimer:ReturnType<typeof setInterval>|undefined,healthBusy=false,apiReachable:boolean|null=null,loading=false;
const APP_ID='com.motionexai.messenger';
app.setName('MotionexAI Messenger');
function configFromDisk(){const path=join(app.getPath('userData'),'desktop-config.json');return parseConfig(existsSync(path)?JSON.parse(readFileSync(path,'utf8')): {});}
function registerIpc(config:DesktopConfig){
 const allowed=(e:IpcMainInvokeEvent)=>!!win&&!win.isDestroyed()&&e.sender===win.webContents&&!!e.senderFrame&&trustedSender(e.senderFrame.url,config.appOrigin,e.senderFrame===win.webContents.mainFrame);
 const assert=(e:IpcMainInvokeEvent)=>{if(!allowed(e))throw new Error('Untrusted desktop request');};
 let lastTest=0;
 ipcMain.handle(IpcChannel.STATUS,e=>{assert(e);return {version:app.getVersion(),electron:process.versions.electron,notificationsSupported:notificationsSupported(),apiReachable,packaged:app.isPackaged};});
 ipcMain.handle(IpcChannel.TEST_NOTIFICATION,async e=>{assert(e);if(Date.now()-lastTest<5000)return false;lastTest=Date.now();return showTestNotification(()=>{if(win)showWindow(win);});});
 ipcMain.handle(IpcChannel.OPEN_EXTERNAL,async(e,raw:unknown)=>{assert(e);const url=externalUrl(raw,config);if(!url)return false;const current=epoch; const result=await dialog.showMessageBox(win!,{type:'question',message:'Open approved external link in your browser?',detail:url,buttons:['Cancel','Open'],defaultId:0,cancelId:0,noLink:true});if(result.response!==1||current!==epoch||!allowed(e))return false;await shell.openExternal(url);return true;});
 const runAuth=async(e:IpcMainInvokeEvent,path:string,state:string,url:string,issuer?:string)=>{
  assert(e);if(authFlow)throw new Error('Desktop authentication is already in progress');
  const controller=new AbortController(),current=epoch;authFlow=controller;
  try{const result=await receiveCallback({path,state,issuer,signal:controller.signal,open:async()=>{assert(e);await shell.openExternal(url);}});if(current!==epoch||!allowed(e))throw new Error('Desktop authentication cancelled');if(win)showWindow(win);return result;}
  finally{if(authFlow===controller)authFlow=null;}
 };
 ipcMain.handle(IpcChannel.SIGN_IN,async(e,raw:unknown)=>{assert(e);const {url,state}=validateAuthorization(raw,config);return runAuth(e,LOGIN_PATH,state,url,config.issuer);});
 ipcMain.handle(IpcChannel.SIGN_OUT,async e=>{assert(e);const state=randomBytes(24).toString('base64url'),url=new URL(config.issuer+'/protocol/openid-connect/logout');url.searchParams.set('client_id',config.clientId);url.searchParams.set('post_logout_redirect_uri',redirectUri(LOGOUT_PATH));url.searchParams.set('state',state);await runAuth(e,LOGOUT_PATH,state,url.href);return true;});
}
async function probe(config:DesktopConfig){if(healthBusy||quitting)return;healthBusy=true;try{const r=await fetch(config.apiOrigin+'/v1/health',{signal:AbortSignal.timeout(4000),redirect:'error',headers:{'cache-control':'no-store'}});apiReachable=r.ok&&(await r.json() as {status?:string}).status==='ok';}catch{apiReachable=false;}finally{healthBusy=false;if(win&&!win.isDestroyed())win.setTitle(apiReachable?'MotionexAI Messenger':'MotionexAI Messenger — API unavailable');}}
function bootstrap(){
 const config=configFromDisk();app.setAppUserModelId(APP_ID);win=createMainWindow(config);const w=win;
 w.webContents.on('did-start-navigation',details=>{if(details.isMainFrame&&!details.isSameDocument){epoch++;authFlow?.abort();}});
 w.webContents.on('render-process-gone',()=>{epoch++;authFlow?.abort();});
 w.on('close',e=>{if(!quitting){e.preventDefault();w.hide();}});w.on('minimize',()=>{if(!quitting)w.hide();});
 installPermissions(w,config);registerIpc(config);
 const retry=()=>{if(loading)return;loading=true;void loadWorkspace(w,config).finally(()=>{loading=false;});void probe(config);};
 tray=createTray({show:()=>showWindow(w),retry,quit:()=>app.quit()});
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'MotionexAI',submenu:[{label:'Show',click:()=>showWindow(w)},{label:'Retry connection',click:retry},{label:'Cancel browser sign-in / sign-out',click:()=>authFlow?.abort()},{type:'separator'},{label:'Quit',click:()=>app.quit()}]}]));
 retry();healthTimer=setInterval(()=>void probe(config),15000);
}
if(!app.requestSingleInstanceLock())app.quit();else{
 app.on('second-instance',()=>{if(win)showWindow(win);});app.on('activate',()=>{if(win)showWindow(win);});
 app.on('before-quit',()=>{quitting=true;authFlow?.abort();clearInterval(healthTimer);closeNotifications();tray?.destroy();tray=null;});
 void app.whenReady().then(bootstrap).catch(()=>{dialog.showErrorBox('MotionexAI could not start','Check desktop-config.json and the packaged resources.');app.quit();});
}
