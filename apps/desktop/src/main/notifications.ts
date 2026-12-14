import { Notification } from 'electron';
const active=new Set<Notification>();
export function notificationsSupported():boolean{return Notification.isSupported();}
export function showTestNotification(onClick:()=>void):Promise<boolean>{
 if(!notificationsSupported())return Promise.resolve(false);
 return new Promise(resolve=>{const n=new Notification({title:'MotionexAI Messenger',body:'Native desktop notification test',silent:false});active.add(n);const release=()=>{active.delete(n);clearTimeout(expiry);}; const expiry=setTimeout(()=>{n.close();release();resolve(false);},30000);n.once('show',()=>resolve(true));n.once('failed',()=>{release();resolve(false);});n.once('close',()=>{release();resolve(false);});n.once('click',()=>{onClick();n.close();});n.show();});
}
export function closeNotifications(){for(const n of active)n.close();active.clear();}
