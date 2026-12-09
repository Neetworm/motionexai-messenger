import {ApiClient} from '@motionexai/api-client';
import type {AnnouncementView,AnnouncementInput,AnnouncementPage,AnnouncementOptions,AnnouncementReport,AnnouncementCommand} from '@motionexai/contracts';
import type {SessionRequestRunner} from './workspace-api';
import {getApiBaseUrl} from './env';
export class AnnouncementsApi {
 constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string){}
 private request<T extends {tenantId:string}>(path:string,method:'GET'|'POST'|'PATCH'='GET',body?:unknown,signal?:AbortSignal):Promise<T>{return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{
  const client=new ApiClient({baseUrl:getApiBaseUrl(),getToken:()=>token,timeoutMs:20000});const {data}=await client.request<T>(path,{method,body});
  if(data.tenantId!==this.tenantId||('items' in data&&Array.isArray(data.items)&&data.items.some(x=>x.tenantId!==this.tenantId)))throw new Error('Workspace response mismatch');return data;
 },signal);}
 list(cursor?:string,signal?:AbortSignal){const q=new URLSearchParams({limit:'20',...(cursor?{cursor}:{})});return this.request<AnnouncementPage>(`/announcements?${q}`,'GET',undefined,signal);}
 async get(id:string,signal?:AbortSignal){const result=await this.request<AnnouncementView>(`/announcements/${encodeURIComponent(id)}`,'GET',undefined,signal);if(result.id!==id)throw new Error('Resource response mismatch');return result;}
 options(signal?:AbortSignal){return this.request<AnnouncementOptions>('/announcements/options','GET',undefined,signal);}
 create(body:AnnouncementInput,signal?:AbortSignal){return this.request<AnnouncementView>('/announcements','POST',body,signal);}
 edit(id:string,body:AnnouncementInput&{version:number},signal?:AbortSignal){return this.request<AnnouncementView>(`/announcements/${encodeURIComponent(id)}`,'PATCH',body,signal);}
 command(id:string,body:AnnouncementCommand,signal?:AbortSignal){return this.request<AnnouncementView>(`/announcements/${encodeURIComponent(id)}/actions`,'POST',body,signal);}
 report(id:string,signal?:AbortSignal){return this.request<AnnouncementReport>(`/announcements/${encodeURIComponent(id)}/report`,'GET',undefined,signal);}
}
