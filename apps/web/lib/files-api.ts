import { ApiClient } from '@motionexai/api-client';
import { ApiClientError, type FileLimits, type FilePage, type FileView, type FileQuery } from '@motionexai/contracts';
import { getApiBaseUrl } from './env';
import type { SessionRequestRunner } from './workspace-api';

/** Uses the same verified session queue as the organization and messaging APIs. */
export class FilesApi {
  constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string,private readonly baseUrl:()=>string=getApiBaseUrl){}
  private json<T>(path:string,method:'GET'|'DELETE'='GET',signal?:AbortSignal){
    return this.run({userId:this.userId,tenantId:this.tenantId},async token=>(await new ApiClient({baseUrl:this.baseUrl(),getToken:()=>token,timeoutMs:20000}).request<T>(path,{method})).data,signal);
  }
  limits(signal?:AbortSignal){return this.json<FileLimits>('/files/limits','GET',signal);}
  async list(cursor?:string,signal?:AbortSignal,filter:Pick<FileQuery,'query'|'scope'>={}){
    const page=await this.run({userId:this.userId,tenantId:this.tenantId},async token=>(await new ApiClient({baseUrl:this.baseUrl(),getToken:()=>token,timeoutMs:20000}).request<FilePage>('/files/query',{method:'POST',body:{...filter,cursor,limit:30}})).data,signal);
    if(page.items.some(f=>f.tenantId!==this.tenantId))throw new Error('Workspace response mismatch');return page;
  }
  remove(id:string,signal?:AbortSignal){return this.json<{id:string;status:'deleted'}>(`/files/${encodeURIComponent(id)}`,'DELETE',signal);}
  private async binary<T>(path:string,options:RequestInit,read:(r:Response)=>Promise<T>,signal?:AbortSignal):Promise<T>{
    return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{
      const base=this.baseUrl().replace(/\/+$/,'').replace(/\/v1$/,'');
      // Do not cancel a dispatched mutation just because the page unmounted.
      // A transport timeout is reported as an uncertain outcome to AuthProvider.
      const timeout=AbortSignal.timeout(95000);
      let response:Response;
      try{response=await fetch(`${base}/v1${path}`,{...options,cache:'no-store',headers:{Authorization:`Bearer ${token}`},signal:timeout});}
      catch{throw new ApiClientError({code:'INTERNAL_ERROR',status:0,message:'File request timed out or disconnected. Refresh the library before retrying.',requestId:'unknown'});}
      if(!response.ok){let message=`File request failed (${response.status})`;try{const b=await response.json();if(typeof b?.error?.message==='string')message=b.error.message;}catch{/* safe default */}throw new ApiClientError({code:'INTERNAL_ERROR',status:response.status,message,requestId:response.headers.get('x-request-id')??'unknown'});}
      try{return await read(response);}catch{throw new ApiClientError({code:'INTERNAL_ERROR',status:0,message:'File response incomplete. Refresh before retrying.',requestId:'unknown'});}
    },signal);
  }
  async upload(file:File,signal?:AbortSignal){const data=new FormData();data.append('file',file,file.name);const result=await this.binary<FileView>('/files',{method:'POST',body:data},r=>r.json(),signal);if(result.tenantId!==this.tenantId)throw new Error('Workspace response mismatch');return result;}
  download(id:string,signal?:AbortSignal){return this.binary<Blob>(`/files/${encodeURIComponent(id)}/download`,{method:'GET'},r=>r.blob(),signal);}
}
/** Never create an object URL or trigger download after the authenticated view is invalidated. */
export function saveDownload(blob:Blob,name:string){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
