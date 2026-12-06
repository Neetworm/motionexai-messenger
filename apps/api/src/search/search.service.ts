import { BadRequestException, HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Roles, type SearchKind, type SearchPage, type SearchResult } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { activeChannelWhere, channelAccessWhere } from '../auth/channel-access.policy';
import { readableConversationWhere, readableFileWhere } from '../files/file-access';
import { cursorFor, mergeSearchRows, parseSearch, type ValidatedSearch } from './search-query';
const chunkSize=500;
type Row={id:string;title:string;summary:string};
/** Permission-first search: use the accepted Prisma scope predicates to obtain
 * eligible resource IDs under the tenant lock. FTS is only evaluated against
 * those candidates; no raw text, count or snippet from unauthorized resources
 * leaves the transaction. SQL templates are fixed; all values parameterized. */
@Injectable()
export class SearchService{
  private readonly logger=new Logger(SearchService.name);
  constructor(private readonly prisma:PrismaService,private readonly rbac:RbacService){}
  async search(actor:ActorContext,input:unknown):Promise<SearchPage>{
    let q:ValidatedSearch;
    try{q=parseSearch(input);}catch(e){throw new BadRequestException(e instanceof Error?e.message:'Invalid search request');}
    try{return await this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);const result:SearchResult[]=[];
      const start=q.after?q.kinds.indexOf(q.after.kind):0;
      for(const kind of q.kinds.slice(start)){
        const after=q.after?.kind===kind?q.after.id:undefined;
        const take=q.limit+1-result.length;if(take<=0)break;
        result.push(...await this.category(tx,a,q,kind,take,after));
      }
      const items=result.slice(0,q.limit);const last=items.at(-1);
      return {tenantId:a.tenantId,items,nextCursor:result.length>q.limit&&last?cursorFor(q,last):null};
    });}catch(error){
      if(error instanceof HttpException)throw error;
      this.logger.warn('Search database operation failed');
      throw new ServiceUnavailableException('Search temporarily unavailable');
    }
  }
  /** Bounded SQL parameter batches, deterministic cross-batch ordering. The
   * pilot enumerates authorized IDs (never message bodies) before FTS. */
  private async queryRows<T extends Row>(tx:Prisma.TransactionClient,ids:readonly {id:string}[],take:number,build:(scope:Prisma.Sql)=>Prisma.Sql):Promise<T[]>{
    let rows:T[]=[];
    for(let offset=0;offset<ids.length;offset+=chunkSize){
      const chunk=ids.slice(offset,offset+chunkSize);const scope=Prisma.join(chunk.map(({id})=>Prisma.sql`${id}::uuid`));
      const batch=await tx.$queryRaw<T[]>(build(scope));rows=mergeSearchRows([...rows,...batch],take);
    }
    return rows;
  }
  private async category(tx:Prisma.TransactionClient,a:CurrentActorContext,q:ValidatedSearch,kind:SearchKind,take:number,after?:string):Promise<SearchResult[]>{
    const tenant=a.tenantId;const tail=after?Prisma.sql`AND r.id > ${after}::uuid`:Prisma.empty;
    const term=Prisma.sql`plainto_tsquery('simple'::regconfig, ${q.query})`;
    const assignment={tenantId:tenant,membershipId:a.membershipId};
    const unrestricted=a.role===Roles.Owner||a.role===Roles.Admin;
    // Administrative scope alone never grants access to private communication.
    switch(kind){
      case 'message':{
        const ids=await tx.conversation.findMany({where:{AND:[readableConversationWhere(a),...(q.conversationId?[{id:q.conversationId}]:[])]},select:{id:true}});
        const rows=await this.queryRows<Row & {conversationId:string;sequence:string}>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, 'Message'::text AS title, left(r.content,240) AS summary,
            r.conversation_id AS "conversationId", r.sequence::text AS sequence
          FROM messages r
          WHERE r.tenant_id=${tenant}::uuid AND r.conversation_id IN (${scope}) ${tail}
            AND to_tsvector('simple'::regconfig,r.content) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({...r,kind:'message' as const}));
      }
      case 'file':{
        const ids=await tx.fileAsset.findMany({where:{AND:[readableFileWhere(a),{status:'ready',storageRemoved:false},...(q.conversationId?[{message:{is:{tenantId:tenant,conversationId:q.conversationId}}}]:[])]},select:{id:true}});
        const rows=await this.queryRows<Row & {size:number;mediaType:string;conversationId:string|null;messageId:string|null}>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, r.name AS title, r.media_type AS summary, r.size,
            r.media_type AS "mediaType", m.conversation_id AS "conversationId", m.id AS "messageId"
          FROM file_assets r LEFT JOIN messages m ON m.tenant_id=r.tenant_id AND m.attachment_id=r.id
          WHERE r.tenant_id=${tenant}::uuid AND r.id IN (${scope}) ${tail} AND r.status='ready' AND NOT r.storage_removed
            AND to_tsvector('simple'::regconfig,regexp_replace(r.name,'[._-]+',' ','g') || ' ' || r.name || ' ' || r.media_type) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({kind:'file' as const,id:r.id,title:r.title,summary:r.summary,file:{id:r.id,name:r.title,size:r.size,mediaType:r.mediaType},conversationId:r.conversationId,messageId:r.messageId}));
      }
      case 'employee':{
        const ids=await tx.membership.findMany({where:{tenantId:tenant,status:'active',user:{status:'active'}},select:{id:true}});
        const rows=await this.queryRows<Row>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, u.display_name AS title, coalesce(u.email,'') AS summary
          FROM memberships r JOIN users u ON u.id=r.user_id
          WHERE r.tenant_id=${tenant}::uuid AND r.id IN (${scope}) ${tail} AND r.status='active' AND u.status='active'
            AND to_tsvector('simple'::regconfig,u.display_name || ' ' || coalesce(u.email,'')) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({...r,kind:'employee' as const}));
      }
      case 'department':{
        const where:Prisma.DepartmentWhereInput={tenantId:tenant,status:'active',...(!unrestricted?{OR:[{members:{some:assignment}},...(a.role===Roles.Manager?[{managers:{some:assignment}}]:[])]}:{})};
        const ids=await tx.department.findMany({where,select:{id:true}});
        const rows=await this.queryRows<Row>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, r.name AS title, left(coalesce(r.description,''),240) AS summary FROM departments r
          WHERE r.tenant_id=${tenant}::uuid AND r.id IN (${scope}) ${tail} AND r.status='active'
            AND to_tsvector('simple'::regconfig,r.name || ' ' || coalesce(r.description,'')) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({...r,kind:'department' as const}));
      }
      case 'team':{
        const where:Prisma.TeamWhereInput={tenantId:tenant,status:'active',department:{status:'active'},...(!unrestricted?{OR:[{members:{some:assignment}},...(a.role===Roles.Manager?[{managers:{some:assignment}}]:[])]}:{})};
        const ids=await tx.team.findMany({where,select:{id:true}});
        const rows=await this.queryRows<Row>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, r.name AS title, left(coalesce(r.description,''),240) AS summary FROM teams r
          WHERE r.tenant_id=${tenant}::uuid AND r.id IN (${scope}) ${tail} AND r.status='active'
            AND to_tsvector('simple'::regconfig,r.name || ' ' || coalesce(r.description,'')) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({...r,kind:'team' as const}));
      }
      case 'channel':{
        const ids=await tx.channel.findMany({where:{AND:[channelAccessWhere(a),activeChannelWhere()]},select:{id:true}});
        const rows=await this.queryRows<Row>(tx,ids,take,scope=>Prisma.sql`
          SELECT r.id, r.name AS title, left(coalesce(r.description,''),240) AS summary FROM channels r
          WHERE r.tenant_id=${tenant}::uuid AND r.id IN (${scope}) ${tail} AND r.status='active'
            AND to_tsvector('simple'::regconfig,r.name || ' ' || coalesce(r.description,'')) @@ ${term}
          ORDER BY r.id LIMIT ${take}`);
        return rows.map(r=>({...r,kind:'channel' as const}));
      }
    }
  }
}
