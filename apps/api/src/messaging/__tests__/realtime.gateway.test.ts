import { createServer } from 'node:http';
import { io as client, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { RealtimeGateway } from '../realtime.gateway';
import type { SessionService } from '../../auth/session.service';
import type { MembershipService } from '../../auth/membership.service';
import type { PrismaService } from '../../database/prisma.service';
import type { MessagingService } from '../messaging.service';

describe('RealtimeGateway transport integration', () => {
  let http: ReturnType<typeof createServer>;
  let gateway: RealtimeGateway;
  let sockets: Socket[] = [];
  afterEach(async () => { sockets.forEach(s=>s.disconnect()); sockets=[]; if(gateway) await gateway.close(); else if(http) await new Promise<void>(r=>http.close(()=>r())); });
  it('authenticates application sessions, authorizes subscription and acknowledges shared-service sends', async () => {
    http=createServer();
    const sessions={validate:async(token:string)=>{if(token!=='good')throw Error('invalid');return {session:{id:'s',userId:'u',currentTenantId:'t'}}}};
    const memberships={verifyActiveMembership:async()=>({role:'employee'})};
    const messaging={get:async(_a:unknown,id:string)=>{if(id!=='c')throw Error('denied');return {id}},send:async()=>({id:'m',sequence:'1'})};
    gateway=new RealtimeGateway(http as never,sessions as unknown as SessionService,memberships as unknown as MembershipService,{} as PrismaService,messaging as unknown as MessagingService);
    await new Promise<void>(r=>http.listen(0,'127.0.0.1',()=>r()));
    const port=(http.address() as {port:number}).port;
    const bad=client(`http://127.0.0.1:${port}`,{auth:{token:'bad'},transports:['websocket'],reconnection:false});sockets.push(bad);
    await new Promise<void>(resolve=>bad.on('connect_error',()=>resolve()));
    expect(bad.connected).toBe(false);
    const good=client(`http://127.0.0.1:${port}`,{auth:{token:'good'},transports:['websocket'],reconnection:false});sockets.push(good);
    await new Promise<void>((resolve,reject)=>{good.once('connect',()=>resolve());good.once('connect_error',reject)});
    const subscribed=await new Promise<{ok:boolean}>(resolve=>good.emit('conversation:subscribe',{conversationId:'c'},resolve));
    expect(subscribed.ok).toBe(true);
    const sent=await new Promise<{ok:boolean;message:{id:string}}>(resolve=>good.emit('message:send',{conversationId:'c',clientMessageId:'id',content:'hello'},resolve));
    expect(sent).toMatchObject({ok:true,message:{id:'m'}});
  });
});
