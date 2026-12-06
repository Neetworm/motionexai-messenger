import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { TokenSet } from '@motionexai/auth-client';
export interface DesktopStatus { version:string; electron:string; notificationsSupported:boolean; apiReachable:boolean|null; packaged:boolean }
export interface DesktopBridge { kind:'motionexai-desktop-v1'; status():Promise<DesktopStatus>; testNotification():Promise<boolean>; openExternal(url:string):Promise<boolean>; signIn(url:string):Promise<{code:string;state:string;iss:string}>; signOut():Promise<boolean> }
export const DESKTOP_REDIRECT='http://127.0.0.1:18765/desktop/callback';
export const DESKTOP_NONCE='motionexai.desktop.nonce';
export function getDesktopBridge():DesktopBridge|null {
 if(typeof window==='undefined')return null;
 const bridge=(window as Window&{motionexai?:DesktopBridge}).motionexai;
 return bridge?.kind==='motionexai-desktop-v1'&&typeof bridge.signIn==='function'&&typeof bridge.signOut==='function'&&typeof bridge.status==='function'&&typeof bridge.testNotification==='function'?bridge:null;
}
/** Validate the initial OIDC ID token before the shared client persists it. Access-token validation remains server-side. */
export async function validateDesktopTokens(tokens:TokenSet,issuer:string,clientId:string):Promise<void>{
 const nonce=window.sessionStorage.getItem(DESKTOP_NONCE);window.sessionStorage.removeItem(DESKTOP_NONCE);
 if(!nonce||!tokens.idToken)throw new Error('Desktop sign-in identity proof is missing.');
 try{
  const canonical=issuer.replace(/\/+$/,'');
  const keys=createRemoteJWKSet(new URL(canonical+'/protocol/openid-connect/certs'),{timeoutDuration:5000});
  const {payload}=await jwtVerify(tokens.idToken,keys,{issuer:canonical,audience:clientId,algorithms:['RS256'],requiredClaims:['iss','sub','aud','exp','iat','nonce'],maxTokenAge:'5m',clockTolerance:5});
  if(payload.nonce!==nonce||(payload.azp!==undefined&&payload.azp!==clientId)||(Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==clientId)||typeof payload.sub!=='string'||!payload.sub)throw new Error('Invalid identity proof');
 }catch{throw new Error('Desktop sign-in identity verification failed.');}
}
