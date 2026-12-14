import { acquireOwnedTracks } from './capture-ownership';
import { Room, RoomEvent, Track, createLocalTracks, createLocalScreenTracks, type LocalTrack } from 'livekit-client';
export { Room, RoomEvent, Track, type LocalTrack, type Participant as MediaParticipant } from 'livekit-client';

/** Explicit ownership of every local track, including tracks whose permission
 * prompt resolves after a workspace switch. No automatic capture on join. */
export class ManagedMediaRoom {
  readonly room = new Room({adaptiveStream:true,dynacast:true});
  private closed=false;
  private busy=false;
  private tracks=new Map<Track.Source,LocalTrack>();
  async connect(url:string, token:string) {
    if(this.closed)throw new Error('Meeting closed');
    try{await this.room.connect(url,token);if(this.closed)throw new Error('Meeting closed');}
    catch(e){await this.close();throw e;}
  }
  async toggle(source:Track.Source,deviceId?:string){
    if(this.closed||this.busy)throw new Error('Media operation unavailable');
    this.busy=true;
    try{
      const prior=this.tracks.get(source);
      if(prior){this.tracks.delete(source);prior.stop();await this.room.localParticipant.unpublishTrack(prior,true);return;}
      try{
        await acquireOwnedTracks<LocalTrack>(async()=>{
          if(source===Track.Source.ScreenShare)return createLocalScreenTracks({audio:false});
          if(source===Track.Source.Camera)return createLocalTracks({audio:false,video:deviceId?{deviceId:{exact:deviceId}}:true});
          if(source===Track.Source.Microphone)return createLocalTracks({video:false,audio:deviceId?{deviceId:{exact:deviceId}}:true});
          throw new Error('Unsupported track source');
        },()=>this.closed,t=>{
          this.tracks.set(source,t);
          t.mediaStreamTrack.addEventListener('ended',()=>{if(this.tracks.get(source)===t){this.tracks.delete(source);void this.room.localParticipant.unpublishTrack(t,true).catch(()=>undefined);}}, {once:true});
        },t=>this.room.localParticipant.publishTrack(t,{source}),async t=>{t.stop();await this.room.localParticipant.unpublishTrack(t,true).catch(()=>undefined);});
      }catch(e){this.tracks.delete(source);throw e;}
    }finally{this.busy=false;}
  }
  enabled(source:Track.Source){return this.tracks.get(source)?.mediaStreamTrack.readyState==='live';}
  async close(){
    this.closed=true;
    for(const t of this.tracks.values())t.stop();this.tracks.clear();
    for(const pub of this.room.localParticipant.trackPublications.values())pub.track?.stop();
    await this.room.disconnect(true);
  }
}
