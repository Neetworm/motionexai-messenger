import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { canChat, parseMeeting, isUuid, LEASE_MS, TOKEN_TTL_SECONDS } from '../meeting-input';
describe('O-09A meeting input and participant history policy',()=>{
 const id=randomUUID(), now=Date.now();
 it('normalizes titles and duplicate membership IDs',()=>expect(parseMeeting({title:'  Planning ',kind:'meeting',participantMembershipIds:[id,id.toUpperCase()]},now)).toEqual({title:'Planning',kind:'meeting',participantMembershipIds:[id],scheduledAt:undefined}));
 it('rejects unknown kinds and malformed participant IDs',()=>{expect(()=>parseMeeting({title:'x',kind:'guest',participantMembershipIds:[]})).toThrow();expect(()=>parseMeeting({title:'x',kind:'video',participantMembershipIds:['not-id']})).toThrow();});
 it('requires at least one call recipient',()=>expect(()=>parseMeeting({title:'x',kind:'audio',participantMembershipIds:[]})).toThrow());
 it('rejects past or invalid schedules and scheduling a call',()=>{for(const scheduledAt of ['invalid',new Date(now-120000).toISOString()])expect(()=>parseMeeting({title:'x',kind:'meeting',scheduledAt,participantMembershipIds:[]},now)).toThrow();expect(()=>parseMeeting({title:'x',kind:'audio',scheduledAt:new Date(now+120000).toISOString(),participantMembershipIds:[id]},now)).toThrow();});
 it('rejects excessive titles and invitation counts',()=>{expect(()=>parseMeeting({title:'x'.repeat(201),kind:'meeting',participantMembershipIds:[]})).toThrow();expect(()=>parseMeeting({title:'x',kind:'meeting',participantMembershipIds:Array.from({length:25},()=>randomUUID())})).toThrow();});
 it('never authorizes invited, removed, busy, declined or missed chat participants',()=>{for(const response of ['invited','removed','busy','declined','missed']){expect(canChat(response,'active',false)).toBe(false);expect(canChat(response,'active',true)).toBe(false);}});
 it('permits accepted active posting and accepted ended history only',()=>{expect(canChat('accepted','active',true)).toBe(true);expect(canChat('accepted','ended',false)).toBe(true);expect(canChat('accepted','ended',true)).toBe(false);expect(canChat('accepted','cancelled',false)).toBe(false);expect(canChat('accepted','scheduled',true)).toBe(false);expect(canChat('accepted','unknown',false)).toBe(false);});
 it('uses bounded leases and token validity',()=>{expect(isUuid(id)).toBe(true);expect(isUuid(null)).toBe(false);expect(LEASE_MS).toBe(30000);expect(TOKEN_TTL_SECONDS).toBe(60);});
});
