/** Stop every acquired track on error or after the owning session has closed. */
export async function acquireOwnedTracks<T>(capture:()=>Promise<T[]>,closed:()=>boolean,own:(track:T)=>void,publish:(track:T)=>Promise<unknown>,release:(track:T)=>Promise<unknown>|unknown):Promise<void>{
 const tracks=await capture();
 try{if(closed())throw new Error('Meeting closed');for(const track of tracks){own(track);await publish(track);if(closed())throw new Error('Meeting closed');}}
 catch(e){await Promise.allSettled(tracks.map(async track=>release(track)));throw e;}
}
