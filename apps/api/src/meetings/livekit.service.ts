import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { TOKEN_TTL_SECONDS } from './meeting-input';
@Injectable()
export class LiveKitService {
  private config() {
    const key=process.env.LIVEKIT_API_KEY, secret=process.env.LIVEKIT_API_SECRET;
    const url=process.env.LIVEKIT_PUBLIC_URL, internal=process.env.LIVEKIT_SERVER_URL;
    if (!key || !secret || !url || !internal) throw new ServiceUnavailableException('Meeting media is not configured');
    try { const a=new URL(url), b=new URL(internal); if (!['ws:','wss:'].includes(a.protocol)||!['http:','https:'].includes(b.protocol)||a.username||a.password||b.username||b.password||a.search||b.search||a.hash||b.hash) throw new Error(); }
    catch { throw new ServiceUnavailableException('Meeting media configuration is invalid'); }
    return { key, secret, url, internal };
  }
  async issue(room:string, identity:string) {
    const c=this.config();
    try { const at=new AccessToken(c.key,c.secret,{identity,ttl:TOKEN_TTL_SECONDS});
    at.addGrant({room,roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:false,canUpdateOwnMetadata:false});
    return {url:c.url,token:await at.toJwt()}; } catch { throw new ServiceUnavailableException('Meeting token issuance failed'); }
  }
  async retire(room:string, identity:string|null) {
    const c=this.config(); const api=new RoomServiceClient(c.internal,c.key,c.secret,{requestTimeout:5});
    // A missing participant does not prevent room deletion. Repeated cleanup
    // also catches a retired room recreated using a still-valid old token.
    if (identity) { try { await api.removeParticipant(room,identity); } catch { /* delete room below */ } }
    if ((await api.listRooms([room])).some(r=>r.name===room)) await api.deleteRoom(room);
  }
}
