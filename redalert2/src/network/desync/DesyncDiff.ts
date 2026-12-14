import { foldObjectParts, foldPlayerParts, type ObjectHashParts, type TraitHashPart } from '@/game/HashParts';
import { tagNumber, type DesyncObjectState, type DesyncPlayerState, type DesyncReport, type TurnRecord } from '@/network/desync/DesyncReport';

// The first difference between two peers' reports (SPEC-NET-DESYNC-6..9). "First" follows the
// order `Game.getHash` reads its parts: the last random, the next object id, the game fields, the
// triggers, the objects, the objects in limbo, the players, the alliances, the game traits
// (SPEC-NET-HASHCOV-8). The game fields and the triggers come before the objects, so a difference
// there, which can be the cause of an object difference, is named first. Within an object: id, owner, position, fields, traits;
// within a player: credits, enemy index, anger, fields, production, traits (SPEC-NET-HASHCOV-7).
// The checkpoint parts name the object, the member and the trait; the state at the stop tick names
// the field (it can be up to turnTicks + k ticks later).

export interface DesyncObjectRef {
    id: number;
    type: string;
    name: string;
    owner: string | null;
}

export type DesyncDiff =
    | { kind: 'none' }
    | { kind: 'incomparable'; reason: string }
    | { kind: 'turn'; tick: number; a: TurnRecord | null; b: TurnRecord | null }
    | {
        kind: 'state';
        member: 'lastRandom' | 'nextObjectId' | 'game' | 'triggers' | 'objects' | 'limbo' | 'players' | 'alliances' | 'traits';
        object: DesyncObjectRef | null;
        player: string | null;
        trait: string | null;
        /** Null where the trait has no `debugGetState`, or its state at the stop tick agrees. */
        field: string | null;
        a: unknown;
        b: unknown;
    };

export function diffDesyncReports(a: DesyncReport, b: DesyncReport): DesyncDiff {
    for (const key of ['gameId', 'buildId', 'tick', 'stopTick'] as const) {
        if (a[key] !== b[key]) {
            return { kind: 'incomparable', reason: `${key} differs: ${a[key]} vs ${b[key]}` };
        }
    }
    if (!a.checkpointParts || !b.checkpointParts) {
        return { kind: 'incomparable', reason: 'a report holds no checkpoint parts' };
    }
    const turn = firstTurnDiff(a.turns, b.turns);
    if (turn) {
        return turn;
    }
    return firstPartsDiff(a, b) ?? { kind: 'none' };
}

function firstTurnDiff(turnsA: TurnRecord[], turnsB: TurnRecord[]): DesyncDiff | null {
    if (!turnsA.length && !turnsB.length) {
        return null;
    }
    // A ring that aged out sooner holds fewer old turns: only ticks both could hold are compared.
    const from = Math.max(turnsA[0]?.tick ?? Infinity, turnsB[0]?.tick ?? Infinity);
    const byTickA = new Map(turnsA.map((turn) => [turn.tick, turn]));
    const byTickB = new Map(turnsB.map((turn) => [turn.tick, turn]));
    const ticks = [...new Set([...byTickA.keys(), ...byTickB.keys()])].filter((tick) => tick >= from).sort((x, y) => x - y);
    for (const tick of ticks) {
        const turnA = byTickA.get(tick) ?? null;
        const turnB = byTickB.get(tick) ?? null;
        if (JSON.stringify(turnA) !== JSON.stringify(turnB)) {
            return { kind: 'turn', tick, a: turnA, b: turnB };
        }
    }
    return null;
}

/** Equal as the report file keeps them: -0 differs from 0, NaN equals NaN. */
const same = (x: unknown, y: unknown) => tagNumber(x) === tagNumber(y);

const own = (value: object, key: string): unknown => (Object.hasOwn(value, key) ? (value as any)[key] : undefined);

function stateDiff(partial: Partial<Extract<DesyncDiff, { kind: 'state' }>> & Pick<Extract<DesyncDiff, { kind: 'state' }>, 'member'>): DesyncDiff {
    return { kind: 'state', object: null, player: null, trait: null, field: null, a: undefined, b: undefined, ...partial };
}

function firstPartsDiff(ra: DesyncReport, rb: DesyncReport): DesyncDiff | null {
    const a = ra.checkpointParts!;
    const b = rb.checkpointParts!;
    if (!same(a.lastRandom, b.lastRandom)) {
        return stateDiff({ member: 'lastRandom', a: a.lastRandom, b: b.lastRandom });
    }
    if (!same(a.nextObjectId, b.nextObjectId)) {
        return stateDiff({ member: 'nextObjectId', a: a.nextObjectId, b: b.nextObjectId });
    }
    for (const member of ['game', 'triggers'] as const) {
        if (!same(a[member], b[member])) {
            return stateDiff({ member, ...memberFieldDiff(member, ra.state?.[member], rb.state?.[member]) });
        }
    }
    const objects = firstObjectDiff('objects', a.objects, b.objects, ra.state?.objects, rb.state?.objects)
        ?? firstObjectDiff('limbo', a.limbo, b.limbo, ra.state?.limbo, rb.state?.limbo);
    if (objects) {
        return objects;
    }
    const playerCount = Math.min(a.players.length, b.players.length);
    for (let i = 0; i < playerCount; i++) {
        const playerA = a.players[i];
        const playerB = b.players[i];
        if (foldPlayerParts(playerA) === foldPlayerParts(playerB)) {
            continue;
        }
        const base = { member: 'players' as const, player: playerA.name };
        for (const key of ['credits', 'enemyIndex'] as const) {
            if (!same(playerA[key], playerB[key])) {
                return stateDiff({ ...base, field: key, a: playerA[key], b: playerB[key] });
            }
        }
        if (firstIndexDiff(playerA.anger, playerB.anger) !== null) {
            return stateDiff({ ...base, field: 'anger', a: playerA.anger, b: playerB.anger });
        }
        for (const key of ['fields', 'production'] as const) {
            if (!same(playerA[key], playerB[key])) {
                return stateDiff({ ...base, ...memberFieldDiff(key, statePlayer(ra, playerA.name)?.[key], statePlayer(rb, playerB.name)?.[key]) });
            }
        }
        const trait = firstTraitDiff(playerA.traits, playerB.traits);
        return stateDiff({ ...base, trait: trait?.name ?? null });
    }
    if (a.players.length !== b.players.length) {
        return stateDiff({ member: 'players', field: 'count', a: a.players.length, b: b.players.length });
    }
    if (!same(a.alliances, b.alliances)) {
        return stateDiff({ member: 'alliances', a: a.alliances, b: b.alliances });
    }
    const trait = firstTraitDiff(a.traits, b.traits);
    return trait ? stateDiff({ member: 'traits', trait: trait.name }) : null;
}

/**
 * The first object of one member (`objects` or `limbo`) whose parts differ: its id, owner,
 * position, fields or trait, the field read from that member's state at the stop tick. Then a
 * count that differs. Null when the member agrees.
 */
function firstObjectDiff(
    member: 'objects' | 'limbo',
    partsA: ObjectHashParts[],
    partsB: ObjectHashParts[],
    statesA: DesyncObjectState[] | undefined,
    statesB: DesyncObjectState[] | undefined,
): DesyncDiff | null {
    const count = Math.min(partsA.length, partsB.length);
    for (let i = 0; i < count; i++) {
        const objA = partsA[i];
        const objB = partsB[i];
        if (foldObjectParts(objA) === foldObjectParts(objB)) {
            continue;
        }
        const ref = { id: objA.id, type: objA.type, name: objA.name, owner: objA.owner };
        if (!same(objA.id, objB.id)) {
            return stateDiff({ member, object: ref, field: 'id', a: objA.id, b: objB.id });
        }
        if (!same(objA.owner, objB.owner)) {
            return stateDiff({ member, object: ref, field: 'owner', a: objA.owner, b: objB.owner });
        }
        const position = firstIndexDiff(objA.position, objB.position);
        if (position !== null) {
            return stateDiff({ member, object: ref, field: 'position', a: objA.position, b: objB.position });
        }
        const stateA = stateObject(statesA, objA);
        const stateB = stateObject(statesB, objB);
        if (!same(objA.fields, objB.fields)) {
            return stateDiff({ member, object: ref, ...memberFieldDiff('fields', stateA?.fields, stateB?.fields) });
        }
        const trait = firstTraitDiff(objA.traits, objB.traits);
        const field = trait ? firstFieldDiff(stateTrait(stateA, trait.name), stateTrait(stateB, trait.name)) : null;
        return stateDiff({ member, object: ref, trait: trait?.name ?? null, field: field?.path ?? null, a: field?.a, b: field?.b });
    }
    if (partsA.length !== partsB.length) {
        return stateDiff({ member, field: 'count', a: partsA.length, b: partsB.length });
    }
    return null;
}

const firstIndexDiff = (xs: number[], ys: number[]): number | null => {
    const length = Math.max(xs.length, ys.length);
    for (let i = 0; i < length; i++) {
        if (!same(xs[i], ys[i])) {
            return i;
        }
    }
    return null;
};

function firstTraitDiff(xs: TraitHashPart[], ys: TraitHashPart[]): TraitHashPart | null {
    const length = Math.max(xs.length, ys.length);
    for (let i = 0; i < length; i++) {
        if (xs[i]?.hash !== ys[i]?.hash || xs[i]?.name !== ys[i]?.name) {
            return xs[i] ?? ys[i];
        }
    }
    return null;
}

/** The debug state of one object at the stop tick, from the states of its member, or undefined. */
function stateObject(states: DesyncObjectState[] | undefined, obj: ObjectHashParts): DesyncObjectState | undefined {
    return states?.find((candidate) => candidate.id === obj.id);
}

/** The debug state of one player at the stop tick, or undefined. */
function statePlayer(report: DesyncReport, name: string): DesyncPlayerState | undefined {
    return report.state?.players.find((candidate) => candidate.name === name);
}

/** The debug state of one trait of one object's state at the stop tick, or undefined. */
function stateTrait(state: DesyncObjectState | undefined, traitName: string): unknown {
    const traits = state?.traits;
    return traits ? own(traits, traitName) : undefined;
}

/**
 * The field of a member whose hash differs (`game`, `triggers`, `fields` or `production`): `<member>.<path>` of the
 * first leaf that differs at the stop tick. The member alone where the state holds no difference
 * under it, or where one side holds no tree (a house without production).
 */
function memberFieldDiff(member: string, a: unknown, b: unknown): { field: string; a?: unknown; b?: unknown } {
    const diff = firstFieldDiff(a, b);
    if (!diff) {
        return { field: member };
    }
    return { field: diff.path === '(value)' ? member : `${member}.${diff.path}`, a: diff.a, b: diff.b };
}

interface FieldDiff {
    path: string;
    a: unknown;
    b: unknown;
}

/** The first leaf that differs between two JSON values, as a path like `units[0].hitPoints`. */
function firstFieldDiff(a: unknown, b: unknown, path = ''): FieldDiff | null {
    if (a === undefined && b === undefined) {
        return null;
    }
    const isTree = (value: unknown): value is object => value !== null && typeof value === 'object';
    if (!isTree(a) || !isTree(b) || Array.isArray(a) !== Array.isArray(b)) {
        return same(a, b) ? null : { path: path || '(value)', a, b };
    }
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const key of keys) {
        const child = Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
        const diff = firstFieldDiff(own(a, key), own(b, key), child);
        if (diff) {
            return diff;
        }
    }
    return null;
}

export function describeDesyncDiff(diff: DesyncDiff): string {
    switch (diff.kind) {
        case 'none':
            return 'no difference in the turns or the checkpoint parts';
        case 'incomparable':
            return `the reports cannot be compared: ${diff.reason}`;
        case 'turn':
            return `first difference: the turn of tick ${diff.tick} differs (a: ${JSON.stringify(diff.a)}, b: ${JSON.stringify(diff.b)})`;
        case 'state': {
            const where = [
                diff.object ? `object #${diff.object.id} ${diff.object.name} (${diff.object.type}, owner ${diff.object.owner ?? 'none'})` : null,
                diff.player ? `player ${diff.player}` : null,
                diff.trait ? `trait ${diff.trait}` : null,
                diff.field ? `field ${diff.field}` : null,
            ].filter(Boolean).join(', ');
            const values = diff.field !== null || diff.a !== undefined || diff.b !== undefined ? `: ${JSON.stringify(diff.a)} vs ${JSON.stringify(diff.b)}` : '';
            return `first difference in ${diff.member}${where ? `: ${where}` : ''}${values}`;
        }
    }
}
