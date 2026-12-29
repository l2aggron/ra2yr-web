// The LAN lag dialog and peer timeout (yr-port 8.3f, task peer-timeout): when a boundary turn
// waits for a peer's batch, the lag dialog opens after LAN_LAG_DIALOG_MILLIS and the peer is
// excluded by vote after LAN_PEER_TIMEOUT_MILLIS. Ask for a relay first.
// Shared by the turn logic (LanLockstepTurnManager, LanMatchSession) and the dialog (ConInfoForm).

/** ceiling: the relay threshold is a port value. */
export const LAN_RELAY_AFTER_MILLIS = 1000;

/**
 * Wall time a boundary turn may wait before a vote.
 * ceiling: port values, taken from the inherited Chrono Divide ConInfoForm (TURN_TIMEOUT_MILLIS
 * 60000, LAG_STATE_THRESH_MILLIS 5000 + CON_INFO_THRESH_MILLIS 3000). Retail's wait table
 * (dword_837340..83734C of the 1.001 decompile, c:485179-485183, c:485458) was not read;
 * upgrade path: read it and replace both values (research R-14).
 */
export const LAN_PEER_TIMEOUT_MILLIS = 60000;
/** Wall time a boundary turn waits before the lag dialog opens (see the ceiling above). */
export const LAN_LAG_DIALOG_MILLIS = 8000;

/** What a peer waits on: its current boundary tick, for how long, and whose batch is missing. */
export interface LanWaitState {
    tick: number;
    waitedMillis: number;
    /** Active peers with no batch for `tick` (or frozen below it) and no agreed drop at or before it. */
    missingPeerIds: string[];
}

/** The status names ConInfoForm compares against. */
export const LanConnectionStatus = {
    Connected: 'Connected',
    Lagging: 'Lagging',
    Disconnected: 'Disconnected',
} as const;

export interface LanConInfo {
    name: string;
    status: string;
    lagAllowanceMillis: number;
    ping?: number;
}

interface LanConInfoSnapshot {
    activePeerIds: string[];
    suspectedDropPeerIds: string[];
}

/**
 * One row per human peer of the match for the connection-info dialog: Disconnected once the
 * peer is suspected or dropped, Lagging while the current wait misses its batch (the allowance
 * is the time left before the timeout), Connected otherwise (the whole timeout left).
 */
export function buildLanConInfos(
    peers: ReadonlyArray<{ peerId: string; name: string }>,
    snapshot: LanConInfoSnapshot,
    waitState: LanWaitState | undefined,
    roundTrips: Readonly<Record<string, number>> = {}
): LanConInfo[] {
    const active = new Set(snapshot.activePeerIds);
    const suspected = new Set(snapshot.suspectedDropPeerIds);
    const missing = new Set(waitState?.missingPeerIds ?? []);
    return peers.map(({ peerId, name }) => {
        if (!active.has(peerId) || suspected.has(peerId)) {
            return { name, status: LanConnectionStatus.Disconnected, lagAllowanceMillis: 0 };
        }
        if (waitState && missing.has(peerId)) {
            return {
                name,
                status: LanConnectionStatus.Lagging,
                lagAllowanceMillis: Math.max(0, LAN_PEER_TIMEOUT_MILLIS - waitState.waitedMillis),
                ping: roundTrips[peerId],
            };
        }
        return { name, status: LanConnectionStatus.Connected, lagAllowanceMillis: LAN_PEER_TIMEOUT_MILLIS, ping: roundTrips[peerId] };
    });
}

/**
 * The connection the ConnectionInfoScreen polls (its `gservCon` parameter), served from the LAN
 * match instead of a game server: `requestLoadInfo` answers at once with `buildLanConInfos`.
 * `close()` makes `isOpen()` false, which stops the screen's polling.
 */
export class LanConInfoSource {
    private readonly listeners = new Set<(data: LanConInfo[]) => void>();
    private open = true;

    readonly onLoadInfo = {
        subscribe: (handler: (data: LanConInfo[]) => void) => {
            this.listeners.add(handler);
        },
        unsubscribe: (handler: (data: LanConInfo[]) => void) => {
            this.listeners.delete(handler);
        },
    };

    constructor(
        private readonly peers: ReadonlyArray<{ peerId: string; name: string }>,
        private readonly readState: () => { snapshot: LanConInfoSnapshot; waitState: LanWaitState | undefined; roundTrips?: Record<string, number> }
    ) {}

    isOpen(): boolean {
        return this.open;
    }

    requestLoadInfo(): void {
        if (!this.open) {
            return;
        }
        const { snapshot, waitState, roundTrips } = this.readState();
        const infos = buildLanConInfos(this.peers, snapshot, waitState, roundTrips);
        this.listeners.forEach((listener) => listener(infos));
    }

    close(): void {
        this.open = false;
        this.listeners.clear();
    }
}
