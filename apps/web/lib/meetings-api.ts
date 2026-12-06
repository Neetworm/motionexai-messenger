import { ApiClient } from '@motionexai/api-client';
import { MEETING_PATH, type CreateMeetingRequest,type MeetingView,type MeetingGrant } from '@motionexai/contracts';
import type { SessionRequestRunner } from './workspace-api';
import { getApiBaseUrl } from './env';
export class MeetingsApi {
 constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string){}
 private request<T>(path:string,method:'GET'|'POST'='GET',body?:unknown,signal?:AbortSignal){return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{
   const c=new ApiClient({baseUrl:getApiBaseUrl(),getToken:()=>token,timeoutMs:10000});
   const result=(await c.request<T>(`${MEETING_PATH}${path}`,{method,body})).data;
   for(const row of Array.isArray(result)?result:[result])if(row&&typeof row==='object'&&'tenantId' in row&&row.tenantId!==this.tenantId)throw new Error('Workspace response mismatch');
   return result;
 },signal);}
 list(before?:string,signal?:AbortSignal){return this.request<MeetingView[]>(before?`?before=${encodeURIComponent(before)}`:'','GET',undefined,signal);}
 incoming(signal?:AbortSignal){return this.request<MeetingView[]>('/incoming','GET',undefined,signal);}
 detail(id:string,signal?:AbortSignal){return this.request<MeetingView>(`/${encodeURIComponent(id)}`,'GET',undefined,signal);}
 create(body:CreateMeetingRequest,signal?:AbortSignal){return this.request<MeetingView>('','POST',body,signal);}
 respond(id:string,response:'accepted'|'declined',signal?:AbortSignal){return this.request<MeetingView>(`/${encodeURIComponent(id)}/respond`,'POST',{response},signal);}
 join(id:string,signal?:AbortSignal){return this.request<MeetingGrant>(`/${encodeURIComponent(id)}/join`,'POST',undefined,signal);}
 heartbeat(id:string,leaseId:string,signal?:AbortSignal){return this.request<{ok:true}>(`/${encodeURIComponent(id)}/heartbeat`,'POST',{leaseId},signal);}
 leave(id:string,leaseId:string){return this.request<{ok:true}>(`/${encodeURIComponent(id)}/leave`,'POST',{leaseId});}
 end(id:string,signal?:AbortSignal){return this.request<MeetingView>(`/${encodeURIComponent(id)}/end`,'POST',undefined,signal);}
 remove(id:string,membershipId:string,signal?:AbortSignal){return this.request<MeetingView>(`/${encodeURIComponent(id)}/remove`,'POST',{membershipId},signal);}
}
