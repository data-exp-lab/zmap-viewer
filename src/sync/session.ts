import { PALETTE } from '../data/palette';
import { isNum, isObject, isVec3 } from '@data-exp-lab/core';
import { isCameraState, type CameraState } from '@data-exp-lab/navigation';
import { DocumentError, upgradeDocument, validateDocument, type Change, type ViewerDocument } from '../model/document';
import { DocumentStore } from '../model/store';
import type { Vec3 } from '@data-exp-lab/core';
import type { Transport } from './transport';

export const CHANNELS = {
  hello: 'hello',
  /** The whole document, without the camera. */
  snapshot: 'doc',
  /** Changes to it, in order. */
  patch: 'patch',
  /** A follower asks for a snapshot after missing a patch. */
  resync: 'resync',
  info: 'info',
  camera: 'camera',
} as const;

export type PeerRole = 'primary' | 'follower';

export interface Hello {
  role: PeerRole;
  name: string;
}

/** What followers need to describe the scene that the document does not hold: it comes from the data. */
export interface DatasetInfo {
  /** In display order. */
  surfaces: { id: string; label: string; color: string }[];
  /** The range the surfaces' elevation colors span, in feet. */
  legend: [number, number];
  /** Half extents of the domain in the domain frame, before vertical exaggeration. */
  extent: Vec3;
}

interface Snapshot {
  seq: number;
  doc: ViewerDocument;
}

interface Patch {
  seq: number;
  changes: Change[];
}

export function isHello(x: unknown): x is Hello {
  return isObject(x) && (x.role === 'primary' || x.role === 'follower') && typeof x.name === 'string';
}

export function isDatasetInfo(x: unknown): x is DatasetInfo {
  return (
    isObject(x) &&
    Array.isArray(x.surfaces) &&
    x.surfaces.every((s) => isObject(s) && typeof s.id === 'string' && typeof s.label === 'string' && typeof s.color === 'string') &&
    Array.isArray(x.legend) &&
    x.legend.length === 2 &&
    x.legend.every(isNum) &&
    isVec3(x.extent)
  );
}

const isPatch = (x: unknown): x is Patch =>
  isObject(x) &&
  Number.isInteger(x.seq) &&
  Array.isArray(x.changes) &&
  x.changes.every((c) => isObject(c) && Array.isArray(c.path) && c.path.every((k) => typeof k === 'string'));

/** Each viewer keeps its own camera; cameras travel on their own channel. */
const isShared = (c: Change): boolean => c.path[0] !== 'camera';

const withoutCamera = (doc: ViewerDocument): ViewerDocument => ({ ...doc, camera: null });

/** Whose viewpoint the primary shows: its own, or a follower's peer id. */
export type ViewSource = 'self' | string;

export interface PeerView {
  id: string;
  name: string;
  color: string;
  hasCamera: boolean;
}

/** A camera in the domain frame, moved by the scene (see CameraMotion). */
export interface HostCamera {
  get(): CameraState;
  jumpTo(target: CameraState): void;
  track(target: CameraState): void;
  stop(): void;
}

export interface HostOptions {
  /** The primary's document. It is the only writer: followers' copies are read-only. */
  store: DocumentStore;
  camera: HostCamera;
  onPeers(peers: PeerView[]): void;
  onActive(active: ViewSource): void;
}

interface HostPeer extends PeerView {
  camera: CameraState | null;
}

/**
 * The primary's side: publishes its document to followers, collects their cameras, and moves its
 * own camera to the selected follower's view, following it until the user moves the view themselves.
 */
export class ShareHost {
  private peers = new Map<string, HostPeer>();
  private info: DatasetInfo | null = null;
  private seq = 0;
  private active: ViewSource = 'self';
  /** The primary's own camera, kept while it shows someone else's. */
  private ownCamera: CameraState | null = null;
  /** True until the selected follower's view has been jumped to. */
  private awaitingJump = false;
  private readonly transport: Transport;
  private readonly opts: HostOptions;
  private readonly unsubscribe: () => void;

  constructor(transport: Transport, opts: HostOptions) {
    this.transport = transport;
    this.opts = opts;
    this.unsubscribe = opts.store.subscribe((doc, _prev, changes) => {
      const replaced = changes.some((c) => c.path.length === 0);
      if (replaced) {
        this.seq++;
        this.transport.send(CHANNELS.snapshot, this.snapshot(doc));
        return;
      }
      const shared = changes.filter(isShared);
      if (shared.length === 0) return;
      this.seq++;
      this.transport.send(CHANNELS.patch, { seq: this.seq, changes: shared } satisfies Patch);
    });
    transport.onPeerJoin((id) => {
      transport.send(CHANNELS.hello, { role: 'primary', name: 'Primary' } satisfies Hello, id);
      transport.send(CHANNELS.snapshot, this.snapshot(opts.store.doc), id);
      if (this.info) transport.send(CHANNELS.info, this.info, id);
    });
    transport.onPeerLeave((id) => this.peerLeft(id));
    transport.onMessage(CHANNELS.resync, (_data, id) => {
      transport.send(CHANNELS.snapshot, this.snapshot(opts.store.doc), id);
    });
    transport.onMessage(CHANNELS.hello, (data, id) => {
      if (!isHello(data) || data.role !== 'follower') return;
      const known = this.peers.get(id);
      if (known) known.name = data.name;
      else {
        this.peers.set(id, { id, name: data.name, color: this.nextColor(), hasCamera: false, camera: null });
        // A new follower starts from the primary's view.
        transport.send(CHANNELS.camera, opts.camera.get(), id);
      }
      this.emitPeers();
    });
    transport.onMessage(CHANNELS.camera, (data, id) => {
      const peer = this.peers.get(id);
      if (!peer || !isCameraState(data)) return;
      const first = !peer.hasCamera;
      peer.camera = data;
      peer.hasCamera = true;
      if (first) this.emitPeers();
      if (this.active !== id) return;
      if (this.awaitingJump) {
        this.awaitingJump = false;
        opts.camera.jumpTo(data);
      } else {
        opts.camera.track(data);
      }
    });
  }

  get activeSource(): ViewSource {
    return this.active;
  }

  setInfo(info: DatasetInfo): void {
    if (JSON.stringify(info) === JSON.stringify(this.info)) return;
    this.info = info;
    this.transport.send(CHANNELS.info, info);
  }

  select(source: ViewSource): void {
    if (source === this.active) return;
    if (source === 'self') {
      this.returnToOwn();
      return;
    }
    const peer = this.peers.get(source);
    if (!peer) return;
    if (this.active === 'self') this.ownCamera = this.opts.camera.get();
    this.setActive(source);
    this.awaitingJump = !peer.camera;
    if (peer.camera) this.opts.camera.jumpTo(peer.camera);
  }

  /** The user moved the view: the current camera becomes their own and following stops. */
  userInteracted(): void {
    if (this.active === 'self') return;
    this.opts.camera.stop();
    this.ownCamera = null;
    this.awaitingJump = false;
    this.setActive('self');
  }

  close(): void {
    this.unsubscribe();
    this.opts.camera.stop();
    this.transport.leave();
    this.peers.clear();
    this.emitPeers();
    if (this.active !== 'self') this.setActive('self');
  }

  private snapshot(doc: ViewerDocument): Snapshot {
    return { seq: this.seq, doc: withoutCamera(doc) };
  }

  private returnToOwn(): void {
    this.awaitingJump = false;
    this.setActive('self');
    if (this.ownCamera) this.opts.camera.jumpTo(this.ownCamera);
    else this.opts.camera.stop();
    this.ownCamera = null;
  }

  private peerLeft(id: string): void {
    if (!this.peers.delete(id)) return;
    this.emitPeers();
    if (this.active === id) this.returnToOwn();
  }

  private setActive(source: ViewSource): void {
    this.active = source;
    this.opts.onActive(source);
  }

  private nextColor(): string {
    const used = new Set([...this.peers.values()].map((p) => p.color));
    return PALETTE.find((c) => !used.has(c)) ?? PALETTE[this.peers.size % PALETTE.length];
  }

  private emitPeers(): void {
    this.opts.onPeers([...this.peers.values()].map(({ id, name, color, hasCamera }) => ({ id, name, color, hasCamera })));
  }
}

export interface GuestOptions {
  name: string;
  /** The primary's document, kept up to date; null until the first snapshot. */
  onDocument(doc: ViewerDocument): void;
  onInfo(info: DatasetInfo): void;
  /** The primary's view, sent once when this follower joins. */
  onPrimaryCamera(camera: CameraState): void;
  onConnected(connected: boolean): void;
  /** Minimum time between camera messages. */
  intervalMs?: number;
}

/**
 * A follower's side: keeps a read-only copy of the primary's document, receives the dataset info,
 * and sends its own camera.
 */
export class ShareGuest {
  private primaries = new Set<string>();
  private name: string;
  private latest: CameraState | null = null;
  private lastSent = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private replica: DocumentStore | null = null;
  /** Sequence number of the last snapshot or patch applied. */
  private seq = -1;
  private readonly interval: number;
  private readonly transport: Transport;
  private readonly opts: GuestOptions;

  constructor(transport: Transport, opts: GuestOptions) {
    this.transport = transport;
    this.opts = opts;
    this.name = opts.name;
    this.interval = opts.intervalMs ?? 66;
    transport.onPeerJoin((id) => transport.send(CHANNELS.hello, this.hello(), id));
    transport.onPeerLeave((id) => {
      if (this.primaries.delete(id) && this.primaries.size === 0) opts.onConnected(false);
    });
    transport.onMessage(CHANNELS.hello, (data, id) => {
      if (isHello(data) && data.role === 'primary') this.addPrimary(id);
    });
    transport.onMessage(CHANNELS.snapshot, (data, id) => this.receiveSnapshot(data, id));
    transport.onMessage(CHANNELS.patch, (data, id) => this.receivePatch(data, id));
    transport.onMessage(CHANNELS.info, (data, id) => {
      if (!isDatasetInfo(data)) return;
      this.addPrimary(id);
      opts.onInfo(data);
    });
    transport.onMessage(CHANNELS.camera, (data, id) => {
      if (this.primaries.has(id) && isCameraState(data)) opts.onPrimaryCamera(data);
    });
  }

  get document(): ViewerDocument | null {
    return this.replica?.doc ?? null;
  }

  setName(name: string): void {
    this.name = name;
    this.transport.send(CHANNELS.hello, this.hello());
  }

  /** Sends at most one camera per interval; the last one is always sent. */
  sendCamera(camera: CameraState): void {
    this.latest = camera;
    if (this.timer !== null) return;
    const wait = this.lastSent + this.interval - Date.now();
    if (wait <= 0) this.flush();
    else this.timer = setTimeout(() => this.flush(), wait);
  }

  close(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.transport.leave();
  }

  private receiveSnapshot(data: unknown, id: string): void {
    // Only the primary sends these; channels are not ordered with each other, so this may come before its hello.
    if (!isObject(data) || !Number.isInteger(data.seq)) return;
    this.addPrimary(id);
    let doc: ViewerDocument;
    try {
      // A primary on an older build may still send version 1.
      doc = validateDocument(upgradeDocument(data.doc));
    } catch (err) {
      console.warn('share: ignored an invalid document', err);
      return;
    }
    this.seq = data.seq as number;
    if (this.replica) this.replica.replace(doc, id);
    else this.replica = new DocumentStore(doc);
    this.opts.onDocument(this.replica.doc);
  }

  /** Patches apply in order; after a gap or a patch that does not apply, the follower asks for a snapshot. */
  private receivePatch(data: unknown, id: string): void {
    if (!isPatch(data)) return;
    this.addPrimary(id);
    if (this.replica && data.seq <= this.seq) return;
    if (!this.replica || data.seq !== this.seq + 1) {
      this.transport.send(CHANNELS.resync, null, id);
      return;
    }
    try {
      this.replica.apply(data.changes.filter(isShared), id);
    } catch (err) {
      if (!(err instanceof DocumentError)) throw err;
      this.transport.send(CHANNELS.resync, null, id);
      return;
    }
    this.seq = data.seq;
    this.opts.onDocument(this.replica.doc);
  }

  private flush(): void {
    this.timer = null;
    if (!this.latest || this.primaries.size === 0) return;
    this.lastSent = Date.now();
    this.transport.send(CHANNELS.camera, this.latest, [...this.primaries]);
  }

  private addPrimary(id: string): void {
    if (this.primaries.has(id)) return;
    this.primaries.add(id);
    if (this.primaries.size === 1) this.opts.onConnected(true);
    if (this.latest) this.flush();
  }

  private hello(): Hello {
    return { role: 'follower', name: this.name };
  }
}
