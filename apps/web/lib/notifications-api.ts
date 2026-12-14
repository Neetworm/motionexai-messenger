import {ApiClient} from '@motionexai/api-client';
import type {NotificationPage,NotificationPreferences,NotificationView} from '@motionexai/contracts';
import type {SessionRequestRunner} from './workspace-api';
import {getApiBaseUrl} from './env';
export class NotificationsApi{
 constructor(private run:SessionRequestRunner,private userId:string,private tenantId:string){}
 private request<T extends {tenantId:string}>(path:string,method:'GET'|'POST'|'PATCH'='GET',body?:unknown,signal?:AbortSignal){return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{const api=new ApiClient({baseUrl:getApiBaseUrl(),getToken:()=>token,timeoutMs:15000});const result=(await api.request<T>(`/notifications${path}`,{method,body})).data;if(result.tenantId!==this.tenantId)throw Error('Workspace response mismatch');return {result,token};},signal);}
 async list(cursor?:string,unread=false,signal?:AbortSignal){const q=new URLSearchParams();if(cursor)q.set('cursor',cursor);if(unread)q.set('unread','true');const {result,token}=await this.request<NotificationPage>(`?${q}`,'GET',undefined,signal);if(result.items.some(x=>x.tenantId!==this.tenantId))throw Error('Workspace response mismatch');return {page:result,token};}
 async read(id:string,signal?:AbortSignal){return (await this.request<NotificationView>(`/${encodeURIComponent(id)}/read`,'POST',undefined,signal)).result;}
 async preferences(value:NotificationPreferences,signal?:AbortSignal){return (await this.request<{tenantId:string;preferences:NotificationPreferences}>('/preferences','PATCH',value,signal)).result;}
}
