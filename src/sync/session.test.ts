import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '@data-exp-lab/core';
import type { CameraState } from '@data-exp-lab/navigation';
import { documentFor, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import { ShareGuest, ShareHost, type DatasetInfo, type HostCamera, type PeerView, type ViewSource } from './session';
import { MemoryHub, joinHash, newRoomKey, parseJoinHash } from './transport';

const cam = (x: number): CameraState => ({
  position: [x, -1, 1] as Vec3,
  focalPoint: [0, 0, 0],
  viewUp: [0, 0, 1],
  viewAngle: 30,
  parallel: false,
  parallelScale: 1,
});

const info: DatasetInfo = {
  surfaces: [{ id: 'a', label: 'A', color: '#4e79a7' }],
  legend: [0, 1],
  extent: [0.6, 0.8, 0.1],
};

function fakeCamera(start: CameraState) {
  const calls: { kind: 'jump' | 'track' | 'stop'; camera?: CameraState }[] = [];
  let current = start;
  const camera: HostCamera = {
    get: () => current,
    jumpTo: (c) => {
      calls.push({ kind: 'jump', camera: c });
      current = c;
    },
    track: (c) => {
      calls.push({ kind: 'track', camera: c });
      current = c;
    },
    stop: () => calls.push({ kind: 'stop' }),
  };
  return { camera, calls, set: (c: CameraState) => (current = c) };
}

function setup() {
  const hub = new MemoryHub();
  const cameraHandle = fakeCamera(cam(10));
  let peers: PeerView[] = [];
  let active: ViewSource = 'self';
  const store = new DocumentStore({
    ...documentFor({ layers: [{ id: 'a', kind: 'surface' }, { id: 'b', kind: 'surface' }], remote: [] }).doc,
    camera: cam(10),
  });
  const { value: host } = hub.connect(
    (t) =>
      new ShareHost(t, {
        store,
        camera: cameraHandle.camera,
        onPeers: (p) => (peers = p),
        onActive: (a) => (active = a),
      }),
  );
  host.setInfo(info);
  const join = (name: string) => {
    const got = {
      docs: [] as ViewerDocument[],
      info: [] as DatasetInfo[],
      primary: [] as CameraState[],
      connected: [] as boolean[],
    };
    const { value: guest, transport } = hub.connect(
      (t) =>
        new ShareGuest(t, {
          name,
          intervalMs: 50,
          onDocument: (d) => got.docs.push(d),
          onInfo: (i) => got.info.push(i),
          onPrimaryCamera: (c) => got.primary.push(c),
          onConnected: (c) => got.connected.push(c),
        }),
    );
    return { guest, transport, got };
  };
  return { hub, host, store, join, cameraHandle, peers: () => peers, active: () => active };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('join link', () => {
  it('round-trips the room key through the fragment', () => {
    const key = newRoomKey();
    expect(parseJoinHash(joinHash(key))).toEqual(key);
    expect(parseJoinHash('#other')).toBeNull();
    expect(parseJoinHash('#join=a.b.c')).toBeNull();
  });
});

describe('ShareHost and ShareGuest', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('a joining follower gets the document without the camera, the info and the primary camera, and is listed', () => {
    const s = setup();
    const a = s.join('Ana');
    expect(a.got.connected).toEqual([true]);
    expect(a.got.docs).toEqual([{ ...s.store.doc, camera: null }]);
    expect(a.got.info).toEqual([info]);
    expect(a.got.primary).toEqual([cam(10)]);
    expect(s.peers()).toEqual([{ id: a.transport.id, name: 'Ana', color: expect.any(String), hasCamera: false }]);
  });

  it('document changes reach every follower as patches; camera changes do not', () => {
    const s = setup();
    const a = s.join('Ana');
    const b = s.join('Ben');
    s.store.apply(
      [
        { path: ['scene', 'verticalExaggeration'], value: 5 },
        { path: ['layers', 'a', 'opacity'], value: 0.4 },
      ],
      'ui',
    );
    s.store.set(['camera'], cam(3), 'engine');
    for (const f of [a, b]) {
      expect(f.got.docs).toHaveLength(2);
      expect(f.guest.document?.scene.verticalExaggeration).toBe(5);
      expect(f.guest.document?.layers.a).toMatchObject({ opacity: 0.4 });
      expect(f.guest.document?.camera).toBeNull();
    }
    expect(new Set(s.peers().map((p) => p.color)).size).toBe(2);
  });

  it('a replaced document reaches followers as a snapshot', () => {
    const s = setup();
    const a = s.join('Ana');
    s.store.replace({ ...s.store.doc, scene: { ...s.store.doc.scene, colorMode: 'elevation' } }, 'view');
    expect(a.guest.document?.scene.colorMode).toBe('elevation');
  });

  it('a follower that misses a patch asks for a snapshot and catches up', () => {
    const s = setup();
    const a = s.join('Ana');
    const receive = a.transport.receive.bind(a.transport);
    let dropped = false;
    a.transport.receive = (channel, data, from) => {
      if (channel === 'patch' && !dropped) {
        dropped = true;
        return;
      }
      receive(channel, data, from);
    };
    s.store.set(['scene', 'verticalExaggeration'], 7, 'ui');
    expect(a.guest.document?.scene.verticalExaggeration).toBe(25);
    s.store.set(['layers', 'b', 'visible'], false, 'ui');
    expect(a.transport.sent.some((m) => m.channel === 'resync')).toBe(true);
    expect(a.guest.document?.scene.verticalExaggeration).toBe(7);
    expect(a.guest.document?.layers.b.visible).toBe(false);
  });

  it('new info reaches followers once', () => {
    const s = setup();
    const a = s.join('Ana');
    s.host.setInfo(info);
    s.host.setInfo({ ...info, legend: [0, 2] });
    expect(a.got.info.map((i) => i.legend)).toEqual([[0, 1], [0, 2]]);
  });

  it('throttles follower cameras and always sends the last one, only to the primary', () => {
    const s = setup();
    const a = s.join('Ana');
    const b = s.join('Ben');
    a.guest.sendCamera(cam(1));
    a.guest.sendCamera(cam(2));
    a.guest.sendCamera(cam(3));
    const sentCameras = () => a.transport.sent.filter((m) => m.channel === 'camera');
    expect(sentCameras()).toHaveLength(1);
    vi.advanceTimersByTime(60);
    expect(sentCameras()).toHaveLength(2);
    expect(sentCameras()[1].data).toEqual(cam(3));
    expect(sentCameras().every((m) => JSON.stringify(m.target) === JSON.stringify(['p0']))).toBe(true);
    expect(b.got.primary).toHaveLength(1);
    expect(s.peers().find((p) => p.name === 'Ana')?.hasCamera).toBe(true);
  });

  it('jumps to a follower, tracks them, and returns to its own view', () => {
    const s = setup();
    const a = s.join('Ana');
    a.guest.sendCamera(cam(1));
    s.host.select(a.transport.id);
    expect(s.active()).toBe(a.transport.id);
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'jump', camera: cam(1) });

    vi.advanceTimersByTime(100);
    a.guest.sendCamera(cam(2));
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'track', camera: cam(2) });

    s.host.select('self');
    expect(s.active()).toBe('self');
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'jump', camera: cam(10) });
  });

  it('waits for a camera from a follower who has not moved yet, then jumps', () => {
    const s = setup();
    const a = s.join('Ana');
    s.host.select(a.transport.id);
    expect(s.cameraHandle.calls).toHaveLength(0);
    a.guest.sendCamera(cam(4));
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'jump', camera: cam(4) });
  });

  it('stops following when the primary moves the view, keeping that view as its own', () => {
    const s = setup();
    const a = s.join('Ana');
    a.guest.sendCamera(cam(1));
    s.host.select(a.transport.id);
    s.cameraHandle.set(cam(7));
    s.host.userInteracted();
    expect(s.active()).toBe('self');
    vi.advanceTimersByTime(100);
    a.guest.sendCamera(cam(2));
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'stop' });
    s.host.select(a.transport.id);
    s.host.select('self');
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'jump', camera: cam(7) });
  });

  it('returns to its own view when the followed peer leaves', () => {
    const s = setup();
    const a = s.join('Ana');
    a.guest.sendCamera(cam(1));
    s.host.select(a.transport.id);
    a.guest.close();
    expect(s.peers()).toEqual([]);
    expect(s.active()).toBe('self');
    expect(s.cameraHandle.calls.at(-1)).toEqual({ kind: 'jump', camera: cam(10) });
  });

  it('a follower reports losing the primary, and renames itself', () => {
    const s = setup();
    const a = s.join('Ana');
    a.guest.setName('Ana B');
    expect(s.peers()[0].name).toBe('Ana B');
    s.host.close();
    expect(a.got.connected).toEqual([true, false]);
    s.store.set(['scene', 'verticalExaggeration'], 9, 'ui');
    expect(a.guest.document?.scene.verticalExaggeration).toBe(25);
  });

  it('ignores malformed messages', () => {
    const s = setup();
    const a = s.join('Ana');
    a.transport.send('camera', { position: 'nope' }, 'p0');
    a.transport.send('hello', { role: 'primary', name: 'x' });
    a.transport.send('doc', { seq: 0, doc: { v: 1 } });
    expect(s.peers()[0].hasCamera).toBe(false);
    expect(s.peers()).toHaveLength(1);
  });
});
