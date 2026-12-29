import { EventDispatcher } from '@/util/event';
import { CODE_PATTERN, normalizeCode } from '../../../signalling/roomCode';
import type { PairingChannel } from './PairingChannel';
import { hostPairing, joinPairing, type PairingHandle, type PairingMesh } from './RoomCodePairing';
import { SignallingClosedError, WebSocketPairingChannel, type RoomInfo } from './WebSocketPairingChannel';

/** Why a room-code attempt failed; the UI has one text per reason. */
export type RoomCodeReason = 'no-room' | 'full' | 'expired' | 'host-gone' | 'failed' | 'unreachable';

export type RoomCodeState = 'off' | 'idle' | 'opening' | 'waiting' | 'joining' | 'pairing' | 'paired' | 'error';

export interface RoomCodeSnapshot {
    state: RoomCodeState;
    role?: 'host' | 'guest';
    /** Host: the code to share. Guest: the code being joined. */
    code?: string;
    /** Host, state `waiting`: when the server drops the room (epoch ms of the server clock). */
    expiresAt?: number;
    reason?: RoomCodeReason;
    /** State `error`: the host may ask for a new code. True for every host error, false for every guest error (SPEC-NET-SIG-37). */
    canRenew?: boolean;
}

export interface RoomCodeClock {
    now(): number;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/** Open `url` and wait for the room. An abort of `signal` closes a socket that is still waiting. */
export type RoomCodeOpen = (url: string, signal?: AbortSignal) => Promise<{ channel: PairingChannel; room: RoomInfo }>;

export interface RoomCodeSessionOptions {
    /** Signalling server (ws:// or wss://); absent = state `off`. */
    url?: string;
    hostName?: () => string;
    mesh: PairingMesh;
    open?: RoomCodeOpen;
    clock?: RoomCodeClock;
}

/** An open that takes longer than this is an unreachable server (SPEC-NET-SIG-26). */
export const OPEN_TIMEOUT_MS = 10_000;
/** No mesh link this long after the exchange started is a failed pairing (SPEC-NET-SIG-27). */
export const PAIRING_TIMEOUT_MS = 30_000;

const PAIRING_FAILED = 4000;

const REASON_BY_CODE: Record<number, RoomCodeReason> = {
    4404: 'no-room',
    4409: 'full',
    4408: 'expired',
    4410: 'host-gone',
    4000: 'failed',
    1006: 'unreachable',
};

export const realClock: RoomCodeClock = {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * One room-code pairing attempt at a time, as a state machine the UI renders. It wraps
 * `hostPairing` and `joinPairing` (SPEC-NET-SIG-16..18) and adds the open timeout, the
 * pairing timeout and the close-code mapping (SPEC-NET-SIG-25..28).
 */
export class RoomCodeSession {
    public readonly onChange = new EventDispatcher<this, RoomCodeSnapshot>();

    private readonly url?: string;
    private readonly hostName?: () => string;
    private readonly mesh: PairingMesh;
    private readonly open: RoomCodeOpen;
    private readonly clock: RoomCodeClock;
    private snapshot: RoomCodeSnapshot;
    private channel?: PairingChannel;
    /** Bumped whenever an attempt ends or a new one starts, so a late event of an old attempt is ignored. */
    private attempt = 0;
    private timer?: unknown;
    /** The open of the current attempt while no room has arrived; an abort closes the socket still opening. */
    private opening?: AbortController;
    /** The mesh watch of the current attempt's pairing. */
    private pairing?: PairingHandle;

    constructor(options: RoomCodeSessionOptions) {
        this.url = options.url;
        this.hostName = options.hostName;
        this.mesh = options.mesh;
        this.open = options.open ?? ((url, signal) => WebSocketPairingChannel.open(url, WebSocket, signal));
        this.clock = options.clock ?? realClock;
        this.snapshot = { state: this.url ? 'idle' : 'off' };
    }

    getSnapshot(): RoomCodeSnapshot {
        return this.snapshot;
    }

    /** Open a room and wait for a guest. Calling it again closes the old room and opens a new code. */
    host(): void {
        if (!this.url) {
            return;
        }
        const query = this.hostName ? '?name=' + encodeURIComponent(this.hostName().replace(/[\uD800-\uDFFF]/gu, '\uFFFD')) : '';
        this.begin({ state: 'opening', role: 'host' }, `${this.url}/v1/host${query}`);
    }

    /** Enter the room named by `text` (any case, spaces and dashes allowed). A text that is no code is ignored. */
    join(text: string): void {
        const code = normalizeCode(text);
        if (!this.url || !CODE_PATTERN.test(code)) {
            return;
        }
        this.begin({ state: 'joining', role: 'guest', code }, `${this.url}/v1/join/${code}`);
    }

    /** Close the open room with 1000 and go back to idle. The session can be used again. */
    dispose(): void {
        this.endAttempt(1000);
        if (this.url) {
            this.set({ state: 'idle' });
        }
    }

    private begin(next: RoomCodeSnapshot, target: string): void {
        this.endAttempt(1000);
        const attempt = this.attempt;
        const role = next.role!;
        this.set(next);
        const opening = new AbortController();
        this.opening = opening;
        this.timer = this.clock.setTimeout(() => {
            this.endAttempt(1000);
            this.fail(role, 'unreachable');
        }, OPEN_TIMEOUT_MS);
        this.open(target, opening.signal).then(({ channel, room }) => {
            if (attempt !== this.attempt) {
                channel.close(1000);
                return;
            }
            this.clearTimer();
            this.opening = undefined;
            this.channel = channel;
            this.mesh.setRoomIceServers(room.iceServers ?? []);
            if (role === 'host') {
                this.set({ state: 'waiting', role, code: room.code, expiresAt: room.expiresAt });
                this.pairing = hostPairing(this.mesh, channel, this.hooks(attempt, role));
                // A second guest after the first left restarts the pairing and its 30 s (SPEC-NET-SIG-43).
                channel.onPeerJoined(() => this.startPairing(attempt, ['waiting', 'pairing']));
            }
            else {
                this.pairing = joinPairing(this.mesh, channel, this.hooks(attempt, role));
                this.set({ state: 'joining', role, code: room.code });
                this.startPairing(attempt, ['joining']);
            }
        }, (error) => {
            if (attempt !== this.attempt) {
                return;
            }
            this.endAttempt(1000);
            this.fail(role, reasonOf(error));
        });
    }

    private hooks(attempt: number, role: 'host' | 'guest') {
        return {
            onError: () => {
                if (attempt === this.attempt) {
                    this.endAttempt(PAIRING_FAILED);
                    this.fail(role, 'failed');
                }
            },
            onClosed: (code: number, watching: boolean) => this.closed(attempt, role, code, watching),
            onLinked: () => {
                if (attempt === this.attempt && this.snapshot.state === 'pairing') {
                    this.endAttempt(1000);
                    this.set({ ...this.snapshot, state: 'paired' });
                }
            },
        };
    }

    private startPairing(attempt: number, from: RoomCodeState[]): void {
        if (attempt !== this.attempt || !from.includes(this.snapshot.state)) {
            return;
        }
        if (this.snapshot.state !== 'pairing') {
            this.set({ ...this.snapshot, state: 'pairing' });
        }
        this.clearTimer();
        this.timer = this.clock.setTimeout(() => {
            if (attempt !== this.attempt) {
                return;
            }
            this.endAttempt(PAIRING_FAILED);
            this.fail(this.snapshot.role!, 'failed');
        }, PAIRING_TIMEOUT_MS);
    }

    private closed(attempt: number, role: 'host' | 'guest', code: number, watching: boolean): void {
        if (attempt !== this.attempt) {
            return;
        }
        // The socket is closed already: nothing to close again.
        this.channel = undefined;
        if (watching && this.snapshot.state === 'pairing') {
            // The host left after the invite: its side may have linked first. The mesh watch reports
            // the link (`onLinked`), else the pairing timeout fails the attempt (SPEC-NET-SIG-42).
            return;
        }
        this.endAttempt(code);
        if (code === 1000 && this.snapshot.state === 'pairing') {
            // The pairing closes the channel with 1000 once the peer paired over it is connected (SPEC-NET-SIG-18).
            this.set({ ...this.snapshot, state: 'paired' });
            return;
        }
        // A 1000 with no pairing in progress still ends the code: the host gets New Code (SPEC-NET-SIG-37).
        this.fail(role, REASON_BY_CODE[code] ?? 'failed');
    }

    /**
     * Stop the attempt: its timer, its late events, a socket still opening, the mesh watch, and the
     * channel (closed with `code`; a code the server already sent is not repeated).
     */
    private endAttempt(code: number): void {
        this.attempt += 1;
        this.clearTimer();
        this.opening?.abort();
        this.opening = undefined;
        this.pairing?.stop();
        this.pairing = undefined;
        const channel = this.channel;
        this.channel = undefined;
        if (channel && code === 1000 && this.snapshot.state !== 'paired') {
            channel.close(1000);
        }
        else if (channel && code === PAIRING_FAILED) {
            channel.close(PAIRING_FAILED);
        }
    }

    private fail(role: 'host' | 'guest', reason: RoomCodeReason): void {
        this.set({ state: 'error', role, reason, canRenew: role === 'host', code: role === 'guest' ? this.snapshot.code : undefined });
    }

    private clearTimer(): void {
        if (this.timer !== undefined) {
            this.clock.clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    private set(next: RoomCodeSnapshot): void {
        this.snapshot = next;
        this.onChange.dispatch(this, next);
    }
}

function reasonOf(error: unknown): RoomCodeReason {
    return error instanceof SignallingClosedError ? REASON_BY_CODE[error.code] ?? 'failed' : 'unreachable';
}

/** Resolve with the first snapshot whose state is in `states`; reject when the session ends in `error`. */
export function untilRoomCodeState(session: RoomCodeSession, states: RoomCodeState[]): Promise<RoomCodeSnapshot> {
    return new Promise((resolve, reject) => {
        const check = (snapshot: RoomCodeSnapshot) => {
            if (states.includes(snapshot.state)) {
                session.onChange.unsubscribe(check);
                resolve(snapshot);
            }
            else if (snapshot.state === 'error') {
                session.onChange.unsubscribe(check);
                reject(new Error(`Room code ${snapshot.role}: ${snapshot.reason}`));
            }
        };
        session.onChange.subscribe(check);
        check(session.getSnapshot());
    });
}
