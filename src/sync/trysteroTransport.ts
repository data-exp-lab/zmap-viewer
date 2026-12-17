import { joinRoom } from 'trystero';
import type { DataPayload, MessageAction } from 'trystero';
import { MAX_VIEW_BYTES } from '../model/viewFile';
import type { RoomKey, Transport } from './transport';

const APP_ID = 'zmap-viewer-share';

/**
 * A Trystero room over the default public Nostr relays. The relays carry only connection setup,
 * encrypted with the room secret; messages go directly between peers over WebRTC.
 */
export function trysteroTransport(key: RoomKey): Transport {
  const room = joinRoom(
    // The largest message is a document, capped like a saved view, plus its envelope.
    { appId: APP_ID, password: key.secret, identity: 'none', maxReceiveBytes: MAX_VIEW_BYTES + 64 * 1024 },
    key.room,
  );
  const actions = new Map<string, MessageAction<DataPayload>>();
  const action = (channel: string): MessageAction<DataPayload> => {
    let a = actions.get(channel);
    if (!a) {
      a = room.makeAction<DataPayload>(channel, { kind: 'message' });
      actions.set(channel, a);
    }
    return a;
  };
  return {
    send: (channel, data, target) => {
      void action(channel)
        .send(data as DataPayload, target === undefined ? undefined : { target })
        .catch((err: unknown) => console.warn(`share: send ${channel} failed`, err));
    },
    onMessage: (channel, handler) => {
      action(channel).onMessage((data, ctx) => handler(data, ctx.peerId));
    },
    onPeerJoin: (handler) => {
      room.onPeerJoin((ctx) => handler(ctx.peerId), { replay: true });
    },
    onPeerLeave: (handler) => {
      room.onPeerLeave((ctx) => handler(ctx.peerId));
    },
    leave: () => {
      void room.leave();
    },
  };
}
