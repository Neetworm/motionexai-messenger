/**
 * LiveKit client wrapper.
 *
 * LiveKit carries media only. The client receives a short-lived, scoped room
 * token from the API (never a LiveKit secret) and connects to the SFU.
 * Meeting chat is NOT carried over LiveKit — it reuses the conversation and
 * message system, so this wrapper focuses solely on media.
 */
import { Room, RoomEvent, createLocalTracks, type LocalTrack } from 'livekit-client';

export interface MeetingClientConfig {
  /** LiveKit server URL, e.g. `wss://meet.example.com`. */
  readonly url: string;
  /** Provides the scoped, short-lived room token issued by the API. */
  readonly getRoomToken: () => string | Promise<string>;
}

export interface MeetingClient {
  join(roomName: string, options?: JoinOptions): Promise<Room>;
  leave(): Promise<void>;
  onParticipantChanged(handler: (participants: ReadonlyArray<Participant>) => void): void;
}

export interface JoinOptions {
  readonly audio?: boolean;
  readonly video?: boolean;
  readonly screenShare?: boolean;
}

export interface Participant {
  readonly sid: string;
  readonly identity: string;
  readonly isLocal: boolean;
}

export function createMeetingClient(config: MeetingClientConfig): MeetingClient {
  let room: Room | null = null;
  const participantHandlers = new Set<(participants: ReadonlyArray<Participant>) => void>();

  function mapParticipants(roomInstance: Room): Participant[] {
    return roomInstance.remoteParticipants.size > 0
      ? Array.from(roomInstance.remoteParticipants.values()).map((p) => ({
          sid: p.sid,
          identity: p.identity,
          isLocal: false,
        }))
      : [];
  }

  return {
    async join(roomName: string, options: JoinOptions = {}): Promise<Room> {
      const token = await config.getRoomToken();
      room = new Room({ adaptiveStream: true, dynacast: true });

      room.on(RoomEvent.ParticipantConnected, () => {
        const participants = mapParticipants(room!);
        for (const handler of participantHandlers) handler(participants);
      });
      room.on(RoomEvent.ParticipantDisconnected, () => {
        const participants = mapParticipants(room!);
        for (const handler of participantHandlers) handler(participants);
      });

      await room.connect(config.url, token);

      const audio = options.audio !== false ? await createLocalTracks({ audio: true }) : [];
      const video = options.video ? await createLocalTracks({ video: true }) : [];
      const tracks: LocalTrack[] = [...audio, ...video];

      for (const track of tracks) {
        // Publish each local track to the room. `publishTrack` accepts any
        // local track type, avoiding the source-specific overloads.
        await room.localParticipant.publishTrack(track);
      }
      return room;
    },

    async leave(): Promise<void> {
      if (room) {
        await room.disconnect();
        room = null;
      }
    },

    onParticipantChanged(handler: (participants: ReadonlyArray<Participant>) => void): void {
      participantHandlers.add(handler);
    },
  };
}
