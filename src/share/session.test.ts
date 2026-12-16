import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../scene/layers';
import { ShareGuest, ShareHost, type HostCamera, type PeerView, type ViewSource } from './session';
import { MemoryHub, joinHash, newRoomKey, parseJoinHash } from './transport';
import type { CameraState, SceneParams } from './viewState';

const cam = (x: number): CameraState => ({
  position: [x, -1, 1] as Vec3,
  focalPoint: [0, 0, 0],
  viewUp: [0, 0, 1],
  viewAngle: 30,
  parallel: false,
  parallelScale: 1,
});

const params: SceneParams = {
  v: 1,
  verticalExaggeration: 25,
  colorMode: 'unit',
  colormap: 'Viridis (matplotlib)',
  zRange: [0, 1],
  domainBox: [0.6, 0.8, 0.1],
  surfaces: [],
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
  const { value: host } = hub.connect(
    (t) =>
      new ShareHost(t, {
        camera: cameraHandle.camera,
        onPeers: (p) => (peers = p),
        onActive: (a) => (active = a),
      }),
  );
  host.setParams(params);
  const join = (name: string) => {
    const got = { params: [] as SceneParams[], primary: [] as CameraState[], connected: [] as boolean[] };
    const { value: guest, transport } = hub.connect(
      (t) =>
        new ShareGuest(t, {
          name,
          intervalMs: 50,
          onParams: (p) => got.params.push(p),
          onPrimaryCamera: (c) => got.primary.push(c),
          onConnected: (c) => got.connected.push(c),
        }),
    );
    return { guest, transport, got };
  };
  return { hub, host, join, cameraHandle, peers: () => peers, active: () => active };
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

  it('a joining follower gets the params and the primary camera, and is listed', () => {
    const s = setup();
    const a = s.join('Ana');
    expect(a.got.connected).toEqual([true]);
    expect(a.got.params).toEqual([params]);
    expect(a.got.primary).toEqual([cam(10)]);
    expect(s.peers()).toEqual([{ id: a.transport.id, name: 'Ana', color: expect.any(String), hasCamera: false }]);
  });

  it('later params reach every follower', () => {
    const s = setup();
    const a = s.join('Ana');
    const b = s.join('Ben');
    s.host.setParams({ ...params, verticalExaggeration: 5 });
    expect(a.got.params.at(-1)?.verticalExaggeration).toBe(5);
    expect(b.got.params.at(-1)?.verticalExaggeration).toBe(5);
    expect(new Set(s.peers().map((p) => p.color)).size).toBe(2);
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
  });

  it('ignores malformed messages', () => {
    const s = setup();
    const a = s.join('Ana');
    a.transport.send('camera', { position: 'nope' }, 'p0');
    a.transport.send('hello', { role: 'primary', name: 'x' });
    expect(s.peers()[0].hasCamera).toBe(false);
    expect(s.peers()).toHaveLength(1);
  });
});
