import { version } from '@/version';

// Injected by vite.config.ts as `<package version>+<git short sha>`; undefined under bun test.
declare const __RA2_BUILD_ID__: string | undefined;

/**
 * Bump when the LAN control-message format changes in a way old builds cannot read.
 * 2: ping/pong envelopes and the launch descriptor's turnTicks/inputDelayTicks (task input-delay).
 * 3: lan-game-links, lan-game-relay, lan-game-vote and lan-game-drop, and no dropPeerIds in lan-game-turn (task peer-timeout).
 */
export const NET_PROTOCOL_VERSION = 3;

export interface NetIdentity {
    protocol: number;
    build: string;
    data: string;
}

export type NetRejectReason = 'protocol' | 'build' | 'data' | 'missing';

export interface NetMismatch {
    reason: NetRejectReason;
    ours?: string;
    theirs?: string;
}

export function buildId(): string {
    return typeof __RA2_BUILD_ID__ !== 'undefined' ? __RA2_BUILD_ID__ : `${version}+dev`;
}

export function createNetIdentity(modHash: number): NetIdentity {
    return {
        protocol: NET_PROTOCOL_VERSION,
        build: buildId(),
        data: (modHash >>> 0).toString(16).padStart(8, '0'),
    };
}

function isNetIdentity(value: unknown): value is NetIdentity {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const v = value as Record<string, unknown>;
    return typeof v.protocol === 'number' && typeof v.build === 'string' && typeof v.data === 'string';
}

/** Returns undefined when the remote identity matches ours, else the first differing field. */
export function compareNetIdentity(local: NetIdentity, remote: unknown): NetMismatch | undefined {
    if (!isNetIdentity(remote)) {
        return { reason: 'missing' };
    }
    if (local.protocol !== remote.protocol) {
        return { reason: 'protocol', ours: String(local.protocol), theirs: String(remote.protocol) };
    }
    if (local.build !== remote.build) {
        return { reason: 'build', ours: local.build, theirs: remote.build };
    }
    if (local.data !== remote.data) {
        return { reason: 'data', ours: local.data, theirs: remote.data };
    }
    return undefined;
}

export function describeNetRejection(reason: NetRejectReason, ours?: string, theirs?: string): string {
    const values = ours !== undefined || theirs !== undefined ? ` (ours ${ours ?? '?'}, theirs ${theirs ?? '?'})` : '';
    switch (reason) {
        case 'protocol':
            return `different network protocol${values}`;
        case 'build':
            return `different game build${values}`;
        case 'data':
            return `different game data (rules, art or AI files)${values}`;
        default:
            return 'no build identity';
    }
}
