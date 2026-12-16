import { PALETTE } from '../data/palette';
import type { Transport } from './transport';
import { isCameraState, isHello, isSceneParams, type CameraState, type Hello, type SceneParams } from './viewState';

export const CHANNELS = { hello: 'hello', params: 'params', camera: 'camera' } as const;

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
  camera: HostCamera;
  onPeers(peers: PeerView[]): void;
  onActive(active: ViewSource): void;
}

interface HostPeer extends PeerView {
  camera: CameraState | null;
}

/**
 * The primary's side: broadcasts scene parameters, collects followers' cameras and moves its own
 * camera to the selected follower's view, following it until the user moves the view themselves.
 */
export class ShareHost {
  private peers = new Map<string, HostPeer>();
  private params: SceneParams | null = null;
  private active: ViewSource = 'self';
  /** The primary's own camera, kept while it shows someone else's. */
  private ownCamera: CameraState | null = null;
  /** True until the selected follower's view has been jumped to. */
  private awaitingJump = false;
  private readonly transport: Transport;
  private readonly opts: HostOptions;

  constructor(transport: Transport, opts: HostOptions) {
    this.transport = transport;
    this.opts = opts;
    transport.onPeerJoin((id) => {
      transport.send(CHANNELS.hello, { role: 'primary', name: 'Primary' } satisfies Hello, id);
      if (this.params) transport.send(CHANNELS.params, this.params, id);
    });
    transport.onPeerLeave((id) => this.peerLeft(id));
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

  setParams(params: SceneParams): void {
    this.params = params;
    this.transport.send(CHANNELS.params, params);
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
    this.opts.camera.stop();
    this.transport.leave();
    this.peers.clear();
    this.emitPeers();
    if (this.active !== 'self') this.setActive('self');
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
  onParams(params: SceneParams): void;
  /** The primary's view, sent once when this follower joins. */
  onPrimaryCamera(camera: CameraState): void;
  onConnected(connected: boolean): void;
  /** Minimum time between camera messages. */
  intervalMs?: number;
}

/** A follower's side: announces itself, receives scene parameters, and sends its camera. */
export class ShareGuest {
  private primaries = new Set<string>();
  private name: string;
  private latest: CameraState | null = null;
  private lastSent = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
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
    transport.onMessage(CHANNELS.params, (data, id) => {
      if (!isSceneParams(data)) return;
      this.addPrimary(id);
      opts.onParams(data);
    });
    transport.onMessage(CHANNELS.camera, (data, id) => {
      if (this.primaries.has(id) && isCameraState(data)) opts.onPrimaryCamera(data);
    });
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
