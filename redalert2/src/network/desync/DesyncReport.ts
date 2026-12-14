import type { GameHashParts, ObjectHashParts, PlayerHashParts, TraitHashPart } from '@/game/HashParts';

// The report one peer saves when its checkpoint hash differs from a remote one
// (SPEC-NET-DESYNC-2..5). Each peer saves its own; `diffDesyncReports` compares two.

// Version 2 (SPEC-NET-HASHCOV-7): object parts carry `fields`, player parts `fields` and `production`,
// and the state carries the owner, the fields and the production.
// Version 3 (SPEC-NET-HASHCOV-8): the parts carry `game`, `triggers` and `limbo`, and so does the
// state. A file of an earlier version is rejected.
export const DESYNC_REPORT_VERSION = 3;
export const TURN_RING_MAX_TURNS = 256;
export const TURN_RING_MAX_BYTES = 1024 * 1024;
const MAX_STATE_DEPTH = 12;
const MAX_ITEMS = 100_000;
const MAX_STRING = 4096;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const CONTROL_CHARS_ALL = /[\u0000-\u001f\u007f-\u009f]/g;

/** The writer's side of the parser's control-character rule: such a character becomes `\uXXXX` text. */
function escapeControls(text: string): string {
    return text.replace(CONTROL_CHARS_ALL, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** An untrusted key or name made safe to print: quoted, cut, and with every control character escaped. */
export function showUntrusted(text: string): string {
    return JSON.stringify(text.slice(0, 80)).replace(/[\u007f-\u009f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * The JSON form of a number: finite numbers stay, NaN, +-Infinity and -0 become the string a
 * `JSON.stringify` of the report keeps (so a -0/+0 or NaN difference survives a file).
 */
export function tagNumber<T>(value: T): T | string {
    if (typeof value !== 'number') {
        return value;
    }
    if (Object.is(value, -0)) {
        return '-0';
    }
    return Number.isFinite(value) ? value : String(value);
}
const NUMBER_TAGS = new Set(['NaN', 'Infinity', '-Infinity', '-0']);

/** One executed turn: what each peer sent for `tick`, and the peers dropped on it. Action bytes are hex. */
export interface TurnRecord {
    tick: number;
    batches: Array<{ peer: string; data: string }>;
    drops: string[];
}

export interface DesyncObjectState {
    id: number;
    owner: string | null;
    fields: Record<string, unknown>;
    traits: Record<string, unknown>;
}

export interface DesyncPlayerState {
    name: string;
    credits: number;
    fields: Record<string, unknown>;
    /** `Production.debugGetState()`, null for a house without production. */
    production: Record<string, unknown> | null;
    traits: Record<string, unknown>;
}

/** `debugGetState` of the game at `stopTick`, cut to what the diff reads. */
export interface DesyncState {
    /** `Game.debugGetFields()`: the countdown and the afterTick queue. */
    game: Record<string, unknown>;
    /** `TriggerManager.debugGetState()`. */
    triggers: Record<string, unknown>;
    objects: DesyncObjectState[];
    /** The objects in limbo, in the order of `Game.getLimboObjects`. */
    limbo: DesyncObjectState[];
    players: DesyncPlayerState[];
    traits: Record<string, unknown>;
}

export interface DesyncReport {
    version: typeof DESYNC_REPORT_VERSION;
    gameId: string;
    buildId: string;
    localPlayer: string;
    remotePeerId: string;
    /** The checkpoint tick whose hashes differ. */
    tick: number;
    /** The tick the loop stopped on: the turn that carried the remote checkpoint. */
    stopTick: number;
    localHash: number;
    remoteHash: number;
    /** Hash parts of the local game after the update of `tick`; null where the game has none. */
    checkpointParts: GameHashParts | null;
    /** The game state at `stopTick`, where the game has `debugGetState`. */
    state: DesyncState | null;
    turns: TurnRecord[];
}

export type DesyncReportInput = Omit<DesyncReport, 'version' | 'state'> & { state: unknown };

/** The last executed turns, newest last, bounded by count and by action bytes. */
export class TurnRing {
    private readonly turns: TurnRecord[] = [];
    private bytes = 0;

    constructor(private readonly maxTurns = TURN_RING_MAX_TURNS, private readonly maxBytes = TURN_RING_MAX_BYTES) {}

    get byteSize(): number {
        return this.bytes;
    }

    push(turn: TurnRecord): void {
        this.turns.push(turn);
        this.bytes += turnBytes(turn);
        while (this.turns.length > this.maxTurns || this.bytes > this.maxBytes) {
            this.bytes -= turnBytes(this.turns.shift()!);
        }
    }

    toArray(): TurnRecord[] {
        return [...this.turns];
    }
}

const turnBytes = (turn: TurnRecord) => turn.batches.reduce((sum, batch) => sum + batch.data.length / 2, 0);

export function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function buildDesyncReport(input: DesyncReportInput): DesyncReport {
    return {
        version: DESYNC_REPORT_VERSION,
        ...input,
        checkpointParts: input.checkpointParts === null ? null : (toJsonValue(input.checkpointParts, 0, []) as GameHashParts),
        state: input.state === null ? null : (toJsonValue(input.state, 0, []) as DesyncState),
    };
}

/**
 * A JSON-stable copy of a state tree: functions and undefined fields are dropped, a class
 * instance, a cycle or a tree deeper than `MAX_STATE_DEPTH` becomes a short marker string,
 * a non-finite number or a -0 its tag (`tagNumber`). So `JSON.parse(JSON.stringify(x))` equals `x`.
 * ceiling: no size cap; a game with many thousands of objects writes a report of megabytes.
 */
function toJsonValue(value: unknown, depth: number, ancestors: object[]): unknown {
    if (typeof value === 'string') {
        return escapeControls(value);
    }
    if (value === null || typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return tagNumber(value);
    }
    if (typeof value !== 'object') {
        return undefined;
    }
    if (ancestors.includes(value) || depth > MAX_STATE_DEPTH) {
        return '[circular or too deep]';
    }
    if (Array.isArray(value)) {
        return value.map((item) => toJsonValue(item, depth + 1, [...ancestors, value]) ?? null);
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
        return `[${proto.constructor?.name ?? 'object'}]`;
    }
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(key)) {
            continue; // the parser rejects these keys, so a report must never hold one
        }
        const converted = toJsonValue(item, depth + 1, [...ancestors, value]);
        if (converted !== undefined) {
            copy[escapeControls(key)] = converted;
        }
    }
    return copy;
}

/** The report's state section from a game; null for a game without `debugGetState`. */
export function captureDesyncState(game: any): unknown {
    if (typeof game.debugGetState !== 'function') {
        return null;
    }
    const state = game.debugGetState();
    const objectState = (obj: any) => ({ id: obj.id, owner: obj.owner, fields: obj.fields, traits: obj.traits });
    return {
        game: state.game,
        triggers: state.triggers,
        objects: state.objects.map(objectState),
        limbo: state.limbo.map(objectState),
        players: state.players.map((player: any) => ({
            name: player.name,
            credits: player.credits,
            fields: player.fields,
            production: player.production,
            traits: player.traits,
        })),
        traits: state.traits,
    };
}

export function desyncReportFileName(report: Pick<DesyncReport, 'gameId' | 'localPlayer' | 'tick'>): string {
    if (!Number.isSafeInteger(report.tick)) {
        throw new DesyncReportError(`tick: expected a safe integer, got ${String(report.tick)}`);
    }
    const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
    return `desync-${safe(report.gameId)}-t${report.tick}-${safe(report.localPlayer)}.json`;
}

export class DesyncReportError extends Error {}

/** Validates a report read from a file: untrusted input, shape and size checked, no `eval`. */
export function parseDesyncReport(input: unknown): DesyncReport {
    const raw = typeof input === 'string' ? parseJson(input) : input;
    const root = obj(raw, 'report');
    forbidKeys(root, 'report', 0);
    if (root.version !== DESYNC_REPORT_VERSION) {
        throw new DesyncReportError(`version: expected ${DESYNC_REPORT_VERSION}`);
    }
    return {
        version: DESYNC_REPORT_VERSION,
        gameId: str(root.gameId, 'gameId'),
        buildId: str(root.buildId, 'buildId'),
        localPlayer: str(root.localPlayer, 'localPlayer'),
        remotePeerId: str(root.remotePeerId, 'remotePeerId'),
        tick: int(root.tick, 'tick'),
        stopTick: int(root.stopTick, 'stopTick'),
        localHash: num(root.localHash, 'localHash'),
        remoteHash: num(root.remoteHash, 'remoteHash'),
        checkpointParts: root.checkpointParts === null ? null : parseParts(root.checkpointParts),
        state: root.state === null ? null : parseState(root.state),
        turns: arr(root.turns, 'turns', TURN_RING_MAX_TURNS).map((turn, i) => parseTurn(turn, `turns[${i}]`)),
    };
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new DesyncReportError(`not JSON: ${showUntrusted((error as Error).message)}`);
    }
}

function forbidKeys(value: unknown, where: string, depth: number): void {
    if (typeof value === 'string') {
        // Every string leaf of the tree may reach the diff's printed output (a field value).
        // Lengths are bounded per field (`str`, the turn hex) and by the 64 MiB file cap, not here:
        // turn data is up to 2 MiB of hex and a state string may be long.
        if (CONTROL_CHARS.test(value)) {
            throw new DesyncReportError(`${where}: a string with a control character`);
        }
        return;
    }
    if (value === null || typeof value !== 'object') {
        return;
    }
    if (depth > MAX_STATE_DEPTH + 4) {
        throw new DesyncReportError(`${where}: nested deeper than ${MAX_STATE_DEPTH + 4} levels`);
    }
    for (const key of Object.keys(value)) {
        if (FORBIDDEN_KEYS.has(key)) {
            throw new DesyncReportError(`${where}: forbidden key ${showUntrusted(key)}`);
        }
        if (CONTROL_CHARS.test(key)) {
            throw new DesyncReportError(`${where}: key ${showUntrusted(key)} holds a control character`);
        }
        forbidKeys((value as any)[key], `${where}[${showUntrusted(key)}]`, depth + 1);
    }
}

function obj(value: unknown, where: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new DesyncReportError(`${where}: expected an object`);
    }
    return value as Record<string, unknown>;
}
function arr(value: unknown, where: string, max = MAX_ITEMS): unknown[] {
    if (!Array.isArray(value) || value.length > max) {
        throw new DesyncReportError(`${where}: expected an array of at most ${max}`);
    }
    return value;
}
function str(value: unknown, where: string): string {
    if (typeof value !== 'string' || value.length > MAX_STRING || CONTROL_CHARS.test(value)) {
        throw new DesyncReportError(`${where}: expected a string of at most ${MAX_STRING} characters with no control character`);
    }
    return value;
}
function num(value: unknown, where: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new DesyncReportError(`${where}: expected a finite number`);
    }
    return value;
}
function int(value: unknown, where: string): number {
    if (!Number.isInteger(value) || (value as number) < 0) {
        throw new DesyncReportError(`${where}: expected a non-negative integer`);
    }
    return value as number;
}
/** A hash-part number: finite, or one of the tags `tagNumber` writes (read back as the number). */
function partNum(value: unknown, where: string): number {
    if (typeof value === 'string' && NUMBER_TAGS.has(value)) {
        return Number(value);
    }
    return num(value, where);
}
const nums = (value: unknown, where: string) => arr(value, where).map((item, i) => partNum(item, `${where}[${i}]`));

function parseTraitParts(value: unknown, where: string): TraitHashPart[] {
    return arr(value, where).map((item, i) => {
        const part = obj(item, `${where}[${i}]`);
        return { name: str(part.name, `${where}[${i}].name`), hash: partNum(part.hash, `${where}[${i}].hash`) };
    });
}

function parseObjectParts(item: unknown, where: string): ObjectHashParts {
    const o = obj(item, where);
    return {
        id: partNum(o.id, `${where}.id`),
        type: str(o.type, `${where}.type`),
        name: str(o.name, `${where}.name`),
        owner: o.owner === null ? null : str(o.owner, `${where}.owner`),
        position: nums(o.position, `${where}.position`),
        fields: partNum(o.fields, `${where}.fields`),
        traits: parseTraitParts(o.traits, `${where}.traits`),
    };
}

function parseParts(value: unknown): GameHashParts {
    const parts = obj(value, 'checkpointParts');
    return {
        lastRandom: partNum(parts.lastRandom, 'checkpointParts.lastRandom'),
        nextObjectId: partNum(parts.nextObjectId, 'checkpointParts.nextObjectId'),
        game: partNum(parts.game, 'checkpointParts.game'),
        triggers: partNum(parts.triggers, 'checkpointParts.triggers'),
        objects: arr(parts.objects, 'checkpointParts.objects').map((item, i) => parseObjectParts(item, `checkpointParts.objects[${i}]`)),
        limbo: arr(parts.limbo, 'checkpointParts.limbo').map((item, i) => parseObjectParts(item, `checkpointParts.limbo[${i}]`)),
        players: arr(parts.players, 'checkpointParts.players').map((item, i): PlayerHashParts => {
            const where = `checkpointParts.players[${i}]`;
            const p = obj(item, where);
            return {
                name: str(p.name, `${where}.name`),
                credits: partNum(p.credits, `${where}.credits`),
                enemyIndex: partNum(p.enemyIndex, `${where}.enemyIndex`),
                anger: nums(p.anger, `${where}.anger`),
                fields: partNum(p.fields, `${where}.fields`),
                production: partNum(p.production, `${where}.production`),
                traits: parseTraitParts(p.traits, `${where}.traits`),
            };
        }),
        alliances: partNum(parts.alliances, 'checkpointParts.alliances'),
        traits: parseTraitParts(parts.traits, 'checkpointParts.traits'),
    };
}

function parseObjectState(item: unknown, where: string): DesyncObjectState {
    const o = obj(item, where);
    return {
        id: num(o.id, `${where}.id`),
        owner: o.owner === null ? null : str(o.owner, `${where}.owner`),
        fields: obj(o.fields, `${where}.fields`),
        traits: obj(o.traits, `${where}.traits`),
    };
}

function parseState(value: unknown): DesyncState {
    const state = obj(value, 'state');
    return {
        game: obj(state.game, 'state.game'),
        triggers: obj(state.triggers, 'state.triggers'),
        objects: arr(state.objects, 'state.objects').map((item, i) => parseObjectState(item, `state.objects[${i}]`)),
        limbo: arr(state.limbo, 'state.limbo').map((item, i) => parseObjectState(item, `state.limbo[${i}]`)),
        players: arr(state.players, 'state.players').map((item, i): DesyncPlayerState => {
            const where = `state.players[${i}]`;
            const p = obj(item, where);
            return {
                name: str(p.name, `${where}.name`),
                credits: num(p.credits, `${where}.credits`),
                fields: obj(p.fields, `${where}.fields`),
                production: p.production === null ? null : obj(p.production, `${where}.production`),
                traits: obj(p.traits, `${where}.traits`),
            };
        }),
        traits: obj(state.traits, 'state.traits'),
    };
}

function parseTurn(value: unknown, where: string): TurnRecord {
    const turn = obj(value, where);
    return {
        tick: int(turn.tick, `${where}.tick`),
        batches: arr(turn.batches, `${where}.batches`).map((item, i) => {
            const batch = obj(item, `${where}.batches[${i}]`);
            const data = batch.data;
            if (typeof data !== 'string' || data.length > 2 * TURN_RING_MAX_BYTES) {
                throw new DesyncReportError(`${where}.batches[${i}].data: expected a hex string within the ring's byte bound`);
            }
            if (!/^([0-9a-f]{2})*$/.test(data)) {
                throw new DesyncReportError(`${where}.batches[${i}].data: expected hex`);
            }
            return { peer: str(batch.peer, `${where}.batches[${i}].peer`), data };
        }),
        drops: arr(turn.drops, `${where}.drops`).map((item, i) => str(item, `${where}.drops[${i}]`)),
    };
}
