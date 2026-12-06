import { BrowserWindow, app } from 'electron';
import { join } from 'node:path';
import { trustedOrigin, type DesktopConfig } from '../shared/policy';
export function createMainWindow(config:DesktopConfig):BrowserWindow {
 const win=new BrowserWindow({width:1280,height:800,minWidth:760,minHeight:560,show:false,backgroundColor:'#f1f5f9',webPreferences:{preload:join(__dirname,'../preload/preload.js'),partition:'motionexai-desktop',contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,navigateOnDragDrop:false,devTools:!app.isPackaged&&process.argv.includes('--dev')}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-attach-webview',e=>e.preventDefault());
 win.webContents.on('will-navigate',event=>{if(!event.isMainFrame||!trustedOrigin(event.url,config.appOrigin))event.preventDefault();});
 win.webContents.on('will-frame-navigate',event=>{if(!event.isMainFrame||!trustedOrigin(event.url,config.appOrigin))event.preventDefault();});
 win.webContents.on('will-redirect',event=>{if(!event.isMainFrame||!trustedOrigin(event.url,config.appOrigin))event.preventDefault();});
 win.once('ready-to-show',()=>win.show());
 return win;
}
export function showWindow(win:BrowserWindow){if(win.isDestroyed())return;if(win.isMinimized())win.restore();win.show();win.focus();}
export async function loadWorkspace(win:BrowserWindow,config:DesktopConfig){
 try {await win.loadURL(config.appOrigin);} catch {if(!win.isDestroyed()){await win.loadFile(join(app.getAppPath(),'resources/unavailable.html')).catch(()=>undefined);showWindow(win);}}
}
