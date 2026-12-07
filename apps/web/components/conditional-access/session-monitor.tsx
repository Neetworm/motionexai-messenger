'use client';
import {useEffect} from 'react';
import {ApiService,ApiClientError} from '@/lib/api';
import {useAuth} from '@/lib/auth-provider';
/** Mounted once per workspace, including non-messaging pages. The provider's
 * serialized request queue prevents a stale probe following workspace switch. */
export function AccessSessionMonitor({userId,tenantId}:{userId:string;tenantId:string}){
 const {runSessionRequest,openWorkspacePicker}=useAuth();
 useEffect(()=>{
  const controller=new AbortController();let pending=false;
  const check=async()=>{if(controller.signal.aborted||pending)return;pending=true;try{
   await runSessionRequest({userId,tenantId},async token=>{const me=await new ApiService(()=>token).getMe();if(me.identity.userId!==userId||me.tenantId!==tenantId)throw Error('Workspace verification failed');},controller.signal);
  }catch(e){if(!controller.signal.aborted&&e instanceof ApiClientError&&e.status===403&&e.code!=='ACCESS_POLICY_DENIED')openWorkspacePicker();/* policy denial/401 handled centrally; network failure is not a denial */}
  finally{pending=false;}};
  const timer=setInterval(()=>void check(),10000);return()=>{controller.abort();clearInterval(timer);};
 },[userId,tenantId,runSessionRequest,openWorkspacePicker]);return null;
}
