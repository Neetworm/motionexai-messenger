import {ApiClient} from '@motionexai/api-client';
import type {TaskView,TaskInput,TaskPage,TaskOptions,TaskHistoryPage,TaskCommand,TaskFilter} from '@motionexai/contracts';
import type {SessionRequestRunner} from './workspace-api';
import {getApiBaseUrl} from './env';
export class TasksApi {
 constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string){}
 private request<T extends {tenantId:string}>(path:string,method:'GET'|'POST'|'PATCH'='GET',body?:unknown,signal?:AbortSignal):Promise<T>{return this.run({userId:this.userId,tenantId:this.tenantId},async token=>{
  const client=new ApiClient({baseUrl:getApiBaseUrl(),getToken:()=>token,timeoutMs:20000});const {data}=await client.request<T>(path,{method,body});
  if(data.tenantId!==this.tenantId||('items' in data&&Array.isArray(data.items)&&data.items.some(x=>'tenantId' in x&&x.tenantId!==this.tenantId)))throw new Error('Workspace response mismatch');return data;
 },signal);}
 list(filter:TaskFilter={},signal?:AbortSignal){const q=new URLSearchParams();for(const [key,value] of Object.entries({...filter,limit:filter.limit??20}))if(value!==undefined&&value!=='')q.set(key,String(value));return this.request<TaskPage>(`/tasks?${q}`,'GET',undefined,signal);}
 async get(id:string,signal?:AbortSignal){const result=await this.request<TaskView>(`/tasks/${encodeURIComponent(id)}`,'GET',undefined,signal);if(result.id!==id)throw new Error('Resource response mismatch');return result;}
 options(signal?:AbortSignal){return this.request<TaskOptions>('/tasks/options','GET',undefined,signal);}
 create(body:TaskInput,signal?:AbortSignal){return this.request<TaskView>('/tasks','POST',body,signal);}
 edit(id:string,body:TaskInput&{version:number},signal?:AbortSignal){return this.request<TaskView>(`/tasks/${encodeURIComponent(id)}`,'PATCH',body,signal);}
 command(id:string,body:TaskCommand,signal?:AbortSignal){return this.request<TaskView>(`/tasks/${encodeURIComponent(id)}/actions`,'POST',body,signal);}
 history(id:string,before?:number,signal?:AbortSignal){const q=new URLSearchParams({limit:'20',...(before?{before:String(before)}:{})});return this.request<TaskHistoryPage>(`/tasks/${encodeURIComponent(id)}/history?${q}`,'GET',undefined,signal);}
}
