import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';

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
    /** The owner house's name; folded through `pushHashString`, null as -1 (SPEC-NET-HASHCOV-7). */
    owner: string | null;
    /** `position.worldPosition` x, y, z. */
    position: number[];
    /** `fnv32a` of the terms `getHashFields` writes: the class's own fields outside traits (SPEC-NET-HASHCOV-7). */
    fields: number;
    traits: TraitHashPart[];
}

export interface PlayerHashParts {
    name: string;
    credits: number;
    /** Index of the enemy house among the anger nodes, -1 for none. */
    enemyIndex: number;
    anger: number[];
    /** `fnv32a` of the terms `Player.getHashFields` writes (SPEC-NET-HASHCOV-7). */
    fields: number;
    /** `Production.getHash()`, -1 for a house without production. */
    production: number;
    traits: TraitHashPart[];
}

export interface GameHashParts {
    lastRandom: number;
    nextObjectId: number;
    /** `fnv32a` of the terms `Game.getHashFields` writes: the countdown and the afterTick queue (SPEC-NET-HASHCOV-8). */
    game: number;
    /** `TriggerManager.getHash()`: the instances, their conditions, the variables, the pending events (SPEC-NET-HASHCOV-8). */
    triggers: number;
    objects: ObjectHashParts[];
    /** The objects of the houses in limbo and out of the world, which `objects` does not hold (SPEC-NET-HASHCOV-8). */
    limbo: ObjectHashParts[];
    players: PlayerHashParts[];
    /** `alliances.getHash()` */
    alliances: number;
    traits: TraitHashPart[];
}

const doubleBytes = (...values: number[]) => [...new Uint8Array(new Float64Array(values).buffer)];

export function foldObjectParts(parts: ObjectHashParts): number {
    const out: number[] = [parts.id];
    pushHashString(out, parts.owner ?? undefined);
    for (const value of parts.position) {
        pushHashDouble(out, value);
    }
    out.push(parts.fields, ...parts.traits.map((trait) => trait.hash));
    return fnv32a(out);
}

export function foldPlayerParts(parts: PlayerHashParts): number {
    const out: number[] = [];
    pushHashDouble(out, parts.credits);
    out.push(parts.enemyIndex, ...parts.anger, parts.fields, parts.production, ...parts.traits.map((trait) => trait.hash));
    return fnv32a(out);
}

export function foldGameParts(parts: GameHashParts): number {
    return fnv32a([
        ...doubleBytes(parts.lastRandom),
        parts.nextObjectId,
        parts.game,
        parts.triggers,
        ...parts.objects.map(foldObjectParts),
        ...parts.limbo.map(foldObjectParts),
        ...parts.players.map(foldPlayerParts),
        parts.alliances,
        ...parts.traits.map((trait) => trait.hash),
    ]);
}

export function traitHashParts(traits: Array<{ getHash?(): number }>): TraitHashPart[] {
    return traits.map((trait) => ({ name: trait.constructor.name, hash: trait.getHash?.() ?? 0 }));
}
