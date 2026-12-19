import {describe,it,expect} from 'vitest';
import { DEFAULT_NOTIFICATION_PREFERENCES as defaults } from '@motionexai/contracts';
import {parseCursor,parsePreferences,preferenceAllows,uniqueRecipients} from '../policy';
describe('notification policy',()=>{
 it('deduplicates recipients and excludes sender',()=>expect(uniqueRecipients(['a','b','a','c'],'b')).toEqual(['a','c']));
 it('preserves defaults and separates message categories',()=>{expect(preferenceAllows('direct_message',{...defaults,channelMessages:false})).toBe(true);expect(preferenceAllows('channel_message',{...defaults,channelMessages:false})).toBe(false);});
 it('applies meeting preferences to missed calls',()=>expect(preferenceAllows('missed_call',{...defaults,meetingInvites:false})).toBe(false));
 it('applies spreadsheet share preferences independently',()=>expect(preferenceAllows('spreadsheet_shared',{...defaults,spreadsheetShares:false})).toBe(false));
 it('applies spreadsheet change preferences independently from sharing alerts',()=>{expect(preferenceAllows('spreadsheet_changed',defaults)).toBe(true);expect(preferenceAllows('spreadsheet_changed',{...defaults,spreadsheetChanges:false})).toBe(false);expect(preferenceAllows('spreadsheet_shared',{...defaults,spreadsheetChanges:false})).toBe(true);});
 it('requires all explicit booleans',()=>{expect(parsePreferences(defaults)).toEqual(defaults);expect(()=>parsePreferences({...defaults,browser:'true'})).toThrow();expect(()=>parsePreferences({})).toThrow();expect(()=>parsePreferences({...defaults,extra:true})).toThrow();});
 it('round trips a stable cursor',()=>{const id='00000000-0000-0000-0000-000000000001';expect(parseCursor(`2026-12-07T00:00:00.000Z|${id}`)).toEqual({id,createdAt:new Date('2026-12-07T00:00:00Z')});});
 it('rejects invalid dates, identifiers and trailing data',()=>{for(const value of ['x','2026-13-01T00:00:00.000Z|00000000-0000-0000-0000-000000000001','2026-12-07T00:00:00.000Z|x','2026-12-07T00:00:00.000Z|00000000-0000-0000-0000-000000000001|x'])expect(()=>parseCursor(value)).toThrow();});
});
