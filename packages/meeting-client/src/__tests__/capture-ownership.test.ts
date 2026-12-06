import {describe,expect,it} from 'vitest';
import {acquireOwnedTracks} from '../capture-ownership';
describe('O09 media capture ownership',()=>{
 it('releases tracks from a late permission prompt after workspace change',async()=>{const stopped:string[]=[];await expect(acquireOwnedTracks(async()=>['camera'],()=>true,()=>{throw Error('must not own');},async()=>{},t=>stopped.push(t))).rejects.toThrow('Meeting closed');expect(stopped).toEqual(['camera']);});
 it('stops all tracks after partial publish failure',async()=>{const stopped:string[]=[];await expect(acquireOwnedTracks(async()=>['mic','cam'],()=>false,()=>{},async t=>{if(t==='cam')throw Error('publish failed');},t=>stopped.push(t))).rejects.toThrow('publish failed');expect(stopped).toEqual(['mic','cam']);});
 it('cleans up if leave races with an in-flight publish',async()=>{let closed=false;const stopped:string[]=[];await expect(acquireOwnedTracks(async()=>['mic'],()=>closed,()=>{},async()=>{closed=true;},t=>stopped.push(t))).rejects.toThrow('Meeting closed');expect(stopped).toEqual(['mic']);});
 it('does not stop successfully published tracks prematurely',async()=>{const owned:string[]=[],stopped:string[]=[];await acquireOwnedTracks(async()=>['mic'],()=>false,t=>owned.push(t),async()=>{},t=>stopped.push(t));expect(owned).toEqual(['mic']);expect(stopped).toEqual([]);});
 it('does not publish after permission denial',async()=>{const owned:string[]=[];await expect(acquireOwnedTracks<string>(async()=>{throw Error('Denied');},()=>false,t=>owned.push(t),async()=>{},()=>{})).rejects.toThrow('Denied');expect(owned).toEqual([]);});
});
