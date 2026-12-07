import {ApiClient} from '@motionexai/api-client';
import type {AccessPolicyResponse,AccessSessionsPage,UpdateAccessPolicyRequest} from '@motionexai/contracts';
import type {SessionRequestRunner} from './workspace-api';
import {getApiBaseUrl} from './env';
export class AccessApi {
 constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string,private readonly baseUrl=getApiBaseUrl){}
 private request<T extends {tenantId:string}>(path:string,method:'GET'|'PATCH'|'POST'='GET',body?:unknown,signal?:AbortSignal){return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{
  const result=(await new ApiClient({baseUrl:this.baseUrl(),getToken:()=>token,timeoutMs:20000}).request<T>(path,{method,body})).data;
  if(result.tenantId!==this.tenantId)throw Error('Workspace response mismatch');return result;
 },signal);}
 policy(signal?:AbortSignal){return this.request<AccessPolicyResponse>('/access/policy','GET',undefined,signal);}
 update(body:UpdateAccessPolicyRequest,signal?:AbortSignal){return this.request<AccessPolicyResponse>('/access/policy','PATCH',body,signal);}
 sessions(cursor?:string,signal?:AbortSignal){return this.request<AccessSessionsPage>(`/access/sessions${cursor?'?cursor='+encodeURIComponent(cursor):''}`,'GET',undefined,signal);}
 revoke(id:string,signal?:AbortSignal){return this.request<{tenantId:string;revoked:true}>(`/access/sessions/${encodeURIComponent(id)}/revoke`,'POST',undefined,signal);}
}
