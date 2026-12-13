import { fnv32a } from '@/util/math';

// The inputs of `Game.getHash` kept apart, so that two peers whose hashes differ can name the
// first object, trait or member that differs (SPEC-NET-DESYNC-1). Each `fold*` repeats the byte
// order of the matching `getHash`; the check that they agree is DoubleRun "hash parts fold to
// getHash" (a real game). Change a `getHash` and its fold together.

export interface TraitHashPart {
    /** `trait.constructor.name`: minified in a production build, so a report from one names traits by it only as far as the build keeps names. */
    name: string;
    /** `trait.getHash?.() ?? 0` */
    hash: number;
}

export interface ObjectHashParts {
    id: number;
    type: string;
    name: string;
    owner: string | null;
    /** `position.worldPosition` x, y, z. */
    position: number[];
    traits: TraitHashPart[];
}

export interface PlayerHashParts {
    name: string;
    credits: number;
    /** Index of the enemy house among the anger nodes, -1 for none. */
    enemyIndex: number;
    anger: number[];
    traits: TraitHashPart[];
}

export interface GameHashParts {
    lastRandom: number;
    nextObjectId: number;
    objects: ObjectHashParts[];
    players: PlayerHashParts[];
    /** `alliances.getHash()` */
    alliances: number;
    traits: TraitHashPart[];
}

const doubleBytes = (...values: number[]) => [...new Uint8Array(new Float64Array(values).buffer)];

export function foldObjectParts(parts: ObjectHashParts): number {
    return fnv32a([parts.id, ...doubleBytes(...parts.position), ...parts.traits.map((trait) => trait.hash)]);
}

export function foldPlayerParts(parts: PlayerHashParts): number {
    return fnv32a([parts.credits, parts.enemyIndex, ...parts.anger, ...parts.traits.map((trait) => trait.hash)]);
}

export function foldGameParts(parts: GameHashParts): number {
    return fnv32a([
        ...doubleBytes(parts.lastRandom),
        parts.nextObjectId,
        ...parts.objects.map(foldObjectParts),
        ...parts.players.map(foldPlayerParts),
        parts.alliances,
        ...parts.traits.map((trait) => trait.hash),
    ]);
}

export function traitHashParts(traits: Array<{ getHash?(): number }>): TraitHashPart[] {
    return traits.map((trait) => ({ name: trait.constructor.name, hash: trait.getHash?.() ?? 0 }));
}
