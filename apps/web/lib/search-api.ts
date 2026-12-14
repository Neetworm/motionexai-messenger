import { ApiClient } from '@motionexai/api-client';
import type { SearchPage, SearchRequest } from '@motionexai/contracts';
import { getApiBaseUrl } from './env';
import type { SessionRequestRunner } from './workspace-api';
export class SearchApi{
  constructor(private readonly run:SessionRequestRunner,private readonly userId:string,private readonly tenantId:string,private readonly baseUrl:()=>string=getApiBaseUrl){}
  async search(body:SearchRequest,signal?:AbortSignal):Promise<SearchPage>{
    const result=await this.run({userId:this.userId,tenantId:this.tenantId},async token=>(await new ApiClient({baseUrl:this.baseUrl(),getToken:()=>token,timeoutMs:20000}).request<SearchPage>('/search',{method:'POST',body})).data,signal);
    if(result.tenantId!==this.tenantId)throw new Error('Workspace response mismatch');
    if(body.category&&body.category!=='all'&&result.items.some(x=>x.kind!==body.category))throw new Error('Search result category mismatch');
    return result;
  }
}
