/** What sessions need from a peer-to-peer room. Messages arrive unvalidated. */
export interface Transport {
  send(channel: string, data: unknown, target?: string | string[]): void;
  onMessage(channel: string, handler: (data: unknown, peerId: string) => void): void;
  onPeerJoin(handler: (peerId: string) => void): void;
  onPeerLeave(handler: (peerId: string) => void): void;
  leave(): void;
}

export interface RoomKey {
  room: string;
  secret: string;
}

const JOIN_PREFIX = '#join=';

function randomToken(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('');
}

export function newRoomKey(): RoomKey {
  return { room: randomToken(8), secret: randomToken(12) };
}

/** The key goes in the fragment, which browsers do not send to the server. */
export function joinHash(key: RoomKey): string {
  return `${JOIN_PREFIX}${key.room}.${key.secret}`;
}

export function parseJoinHash(hash: string): RoomKey | null {
  if (!hash.startsWith(JOIN_PREFIX)) return null;
  const m = /^([a-z0-9]+)\.([a-z0-9]+)$/.exec(hash.slice(JOIN_PREFIX.length));
  return m ? { room: m[1], secret: m[2] } : null;
}

/** An in-memory room for tests: every transport made by `connect` sees the others. */
export class MemoryHub {
  private members = new Map<string, MemoryTransport>();
  private next = 0;

  /** `setup` attaches handlers before peers are announced, as a real join is asynchronous. */
  connect<T>(setup: (t: MemoryTransport) => T): { transport: MemoryTransport; value: T } {
    const t = new MemoryTransport(`p${this.next++}`, this);
    const value = setup(t);
    const others = [...this.members.values()];
    this.members.set(t.id, t);
    for (const other of others) {
      other.peerJoined(t.id);
      t.peerJoined(other.id);
    }
    return { transport: t, value };
  }

  deliver(from: string, channel: string, data: unknown, target?: string | string[]): void {
    const targets = target === undefined ? null : new Set(Array.isArray(target) ? target : [target]);
    for (const [id, t] of this.members) {
      if (id !== from && (!targets || targets.has(id))) t.receive(channel, structuredClone(data), from);
    }
  }

  remove(id: string): void {
    this.members.delete(id);
    for (const t of this.members.values()) t.peerLeft(id);
  }
}

export class MemoryTransport implements Transport {
  private handlers = new Map<string, ((data: unknown, peerId: string) => void)[]>();
  private joinHandlers: ((peerId: string) => void)[] = [];
  private leaveHandlers: ((peerId: string) => void)[] = [];
  private pendingJoins: string[] = [];
  readonly sent: { channel: string; data: unknown; target?: string | string[] }[] = [];

  readonly id: string;
  private readonly hub: MemoryHub;

  constructor(id: string, hub: MemoryHub) {
    this.id = id;
    this.hub = hub;
  }

  send(channel: string, data: unknown, target?: string | string[]): void {
    this.sent.push({ channel, data, target });
    this.hub.deliver(this.id, channel, data, target);
  }

  onMessage(channel: string, handler: (data: unknown, peerId: string) => void): void {
    this.handlers.set(channel, [...(this.handlers.get(channel) ?? []), handler]);
  }

  /** Like Trystero, peers already present are reported to a handler added later. */
  onPeerJoin(handler: (peerId: string) => void): void {
    this.joinHandlers.push(handler);
    for (const id of this.pendingJoins) handler(id);
  }

  onPeerLeave(handler: (peerId: string) => void): void {
    this.leaveHandlers.push(handler);
  }

  leave(): void {
    this.hub.remove(this.id);
  }

  receive(channel: string, data: unknown, from: string): void {
    for (const h of this.handlers.get(channel) ?? []) h(data, from);
  }

  peerJoined(id: string): void {
    this.pendingJoins.push(id);
    for (const h of this.joinHandlers) h(id);
  }

  peerLeft(id: string): void {
    this.pendingJoins = this.pendingJoins.filter((p) => p !== id);
    for (const h of this.leaveHandlers) h(id);
  }
}
