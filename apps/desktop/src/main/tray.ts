import { app, Menu, Tray, nativeImage } from 'electron';
import { join } from 'node:path';
export interface TrayOptions { show:()=>void; retry:()=>void; quit:()=>void; }
export function createTray(options:TrayOptions):Tray{
 const image=nativeImage.createFromPath(join(app.getAppPath(),'resources/app.ico'));
 if(image.isEmpty())throw new Error('Desktop icon unavailable');
 const tray=new Tray(image);tray.setToolTip('MotionexAI Messenger');
 const startup=process.platform==='win32'&&app.isPackaged;
 tray.setContextMenu(Menu.buildFromTemplate([{label:'Show MotionexAI',click:options.show},{label:'Retry connection',click:options.retry},{label:'Launch at sign-in',type:'checkbox',enabled:startup,checked:startup&&app.getLoginItemSettings().openAtLogin,click:item=>{if(startup)app.setLoginItemSettings({openAtLogin:item.checked});}},{type:'separator'},{label:'Quit',click:options.quit}]));
 tray.on('click',options.show);return tray;
}
