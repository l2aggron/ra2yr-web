import { describe, expect, test } from 'bun:test';
// Warhead sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { IniSection } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectArt } from '@/game/art/ObjectArt';
import { ParticleSystemRules } from '@/game/rules/ParticleSystemRules';
import { ParticleRules } from '@/game/rules/ParticleRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { GasParticle } from '@/game/gas/GasParticle';
import { GasParticleSystem } from '@/game/gas/GasParticleSystem';
import { GasCloudTrait } from '@/game/trait/GasCloudTrait';
import { getWindVector } from '@/game/gas/windTable';

// Task yr-gas-cloud-particles (particle-rules slice). Retail keeps two
// DIFFERENT hardcoded BehavesLike string tables: ParticleSystemTypeClass's
// (.data:00836EE0, Smoke=0/Gas=1/Fire=2/Spark=3/Railgun=4) and
// ParticleTypeClass's own (.data:008370BC, Gas=0/Smoke=1/Fire=2/Spark=3/
// Railgun=4). Sharing one enum between the two loaders reproduces the YRpp
// bug and turns every damaging gas cloud into smoke.

function particleSystemSection(entries: Record<string, string>): IniSection {
    const section = new IniSection('GasCloudSys');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return section;
}

function particleSection(entries: Record<string, string>): IniSection {
    const section = new IniSection('VirusCloud1');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return section;
}

function animArt(entries: Record<string, string>): ObjectArt {
    const section = new IniSection('VIRUSD');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return new ObjectArt(ObjectType.Animation, { imageName: 'VIRUSD' } as any, section as any);
}

describe('ParticleSystemRules', () => {
    test('AC-1: [GasCloudSys]-shaped section exposes HoldsWhat and resolves BehavesLike=Gas to ordinal 1 in the system table', () => {
        const rules = new ParticleSystemRules().readIni(particleSystemSection({
            HoldsWhat: 'GasCloud1',
            BehavesLike: 'Gas',
        }));
        expect(rules.holdsWhat).toBe('GasCloud1');
        // Retail system table: Smoke=0, Gas=1, Fire=2, Spark=3, Railgun=4.
        expect(rules.behavesLike).toBe(1);
    });

    test('AC-2: a particle-system section with no Lifetime reports -1', () => {
        const rules = new ParticleSystemRules().readIni(particleSystemSection({
            HoldsWhat: 'GasCloud1',
            BehavesLike: 'Gas',
        }));
        expect(rules.lifetime).toBe(-1);
    });
});

describe('ParticleRules', () => {
    test('AC-3: [VirusCloud1]-shaped section exposes its fields', () => {
        const rules = new ParticleRules().readIni(particleSection({
            Image: 'TXGASG',
            MaxDC: '30',
            MaxEC: '1000',
            Damage: '5',
            Warhead: 'VirusGas',
            EndStateAI: '20',
            StartStateAI: '2',
            StateAIAdvance: '4',
            DeleteOnStateLimit: 'yes',
            Translucency: '50',
            WindEffect: '0',
            NextParticle: 'VirusCloudD1',
            NextParticleOffset: '10,20,30',
            Velocity: '1.5',
            Deacc: '0.01',
        }));
        expect(rules.image).toBe('TXGASG');
        expect(rules.maxDC).toBe(30);
        expect(rules.maxEC).toBe(1000);
        expect(rules.damage).toBe(5);
        expect(rules.warhead).toBe('VirusGas');
        expect(rules.endStateAI).toBe(20);
        expect(rules.startStateAI).toBe(2);
        expect(rules.stateAIAdvance).toBe(4);
        expect(rules.deleteOnStateLimit).toBe(true);
        expect(rules.translucency).toBe(50);
        expect(rules.windEffect).toBe(0);
        expect(rules.nextParticle).toBe('VirusCloudD1');
        expect(rules.nextParticleOffset).toEqual([10, 20, 30]);
        expect(rules.velocity).toBe(1.5);
        // ParticleTypeClass stores Deacc by fstp dword (asm 1006366) after ReadDouble's float32.
        expect(rules.deacc).toBe(Math.fround(0.01));
    });

    test('AC-4: BehavesLike resolves through the particle type\'s own table (Gas=0, Smoke=1, Fire=2, Spark=3, Railgun=4)', () => {
        const ordinals: Record<string, number> = { Gas: 0, Smoke: 1, Fire: 2, Spark: 3, Railgun: 4 };
        for (const [name, ordinal] of Object.entries(ordinals)) {
            const rules = new ParticleRules().readIni(particleSection({ BehavesLike: name }));
            expect(rules.behavesLike).toBe(ordinal);
        }
    });
});

describe('ObjectArt SpawnsParticle/NumParticles', () => {
    test('AC-5: [VIRUSD]-shaped art exposes SpawnsParticle and NumParticles', () => {
        const art = animArt({ SpawnsParticle: 'VirusCloud1', NumParticles: '3' });
        expect(art.spawnsParticle).toBe('VirusCloud1');
        expect(art.numParticles).toBe(3);
    });

    test('AC-6: an animation with no SpawnsParticle reports no particle and a count of 0', () => {
        const art = animArt({});
        expect(art.spawnsParticle).toBeUndefined();
        expect(art.numParticles).toBe(0);
    });
});

// Task yr-gas-cloud-particles (gas-sim slice): the global gas system, the
// anim-middle-frame emission hook, particle lifetime/state/drift/wind, and the
// per-cell MaxDC damage tick with kill credit. kflow/tasks/ACTIVE/
// yr-gas-cloud-particles/yr-gas-cloud-particles.md and kflow/specs/gas-clouds.md
// carry the retail decompile this is modelled on.

const VIRUS_GAS_INI = `[VirusGas]
CellSpread=1
PercentAtMax=1
Poison=yes
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,0%
`;

const virusGasWarhead = new Warhead(new WarheadRules(new IniFile(VIRUS_GAS_INI).getSection('VirusGas') as any));

/** A [VirusCloud1]-shaped particle type, everything overridable per test. */
function dummyType(overrides: any = {}) {
    return {
        image: 'TXGASG',
        translucency: 0,
        startStateAI: 0,
        maxDC: 30,
        maxEC: 1000,
        damage: 5,
        warhead: virusGasWarhead,
        windEffect: 0,
        stateAIAdvance: 4,
        endStateAI: 20,
        deleteOnStateLimit: false,
        nextParticle: undefined,
        nextParticleOffset: undefined,
        ...overrides,
    };
}

/** A cell that reports whatever objects the test put on it, at a given map position (default the origin). */
function tileOf(objects: any[] = [], rx: number = 0, ry: number = 0) {
    return { objects, rx, ry };
}

/** A generic damageable techno standing on `tile` - not infantry, not a building. */
function gasVictim(tile: any, overrides: any = {}) {
    const health = overrides.health ?? 100;
    const obj: any = {
        name: 'victim',
        tile,
        zone: ZoneType.Ground,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        rules: {
            armor: 'none',
            warpable: true,
            immune: false,
            immuneToRadiation: false,
            immuneToPsionics: false,
            immuneToPsionicWeapons: false,
            immuneToPoison: false,
            invisibleInGame: false,
            insignificant: false,
            wall: false,
            typeImmune: false,
            fraidycat: false,
        },
        owner: { isCombatant: () => true },
        isTechno: () => true,
        isUnit: () => true,
        isInfantry: () => false,
        isBuilding: () => false,
        isAircraft: () => false,
        isVehicle: () => true,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        moveTrait: { reservedPathNodes: [], isMoving: () => false },
        // Read by Warhead's ReceiveDamage scatter step for a survivor (SPEC-CRUSH-41).
        unitOrderTrait: { hasTasks: () => false },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        crateBonuses: { armor: 1 },
        onAttack: () => undefined,
        applyRocking: () => undefined,
        ...overrides,
    };
    obj.healthTrait = {
        health,
        hitPoints: health,
        getHitPoints() { return this.hitPoints; },
        inflictDamage(amount: number) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = this.hitPoints;
        },
        healBy: () => undefined,
    };
    return obj;
}

function makeGame(overrides: any = {}) {
    return {
        currentTick: 0,
        generateRandomInt: (min: number) => min,
        rules: { general: { windDirection: 0 }, combatDamage: { playerScatter: false } },
        gameOpts: { destroyableBridges: true },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
        // No cell registered by default: a test whose damage tick never fires
        // (high MaxDC) never calls getByMapCoords, so this is never missed.
        map: { getObjectsOnTile: () => [], tiles: { getByMapCoords: () => undefined } },
        ...overrides,
    };
}

/**
 * A game world that records every kill and every cell the damage tick looked
 * at. `homeTile` is what `map.tiles.getByMapCoords` reports for the particle's
 * starting cell (map position 0,0) - the tile the damage tick resolves the
 * particle's own location through on every tick, not a tile stored once at
 * spawn (GasParticle.ts's `applyDamageTick`).
 */
function makeTrackedGame(overrides: any = {}) {
    const { homeTile = tileOf(), ...rest } = overrides;
    const destroyed: any[] = [];
    const tileQueries: any[] = [];
    const game = makeGame({
        destroyObject: (obj: any, killer: any) => destroyed.push({ obj, killer }),
        map: {
            getObjectsOnTile: (tile: any) => {
                tileQueries.push(tile);
                return tile?.objects ?? [];
            },
            tiles: { getByMapCoords: () => homeTile },
        },
        ...rest,
    });
    return { game, destroyed, tileQueries };
}

function makeParticle(type: any, tile: any, id: number = 0) {
    return new GasParticle(id, type, tile, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
}

/** A small deterministic generator: the same seed replays the same sequence. */
function seededRng(seed: number) {
    let state = seed >>> 0;
    return (min: number, max: number) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return min + (state % (max - min + 1));
    };
}

describe('AC-7: exactly one gas particle system holds every emitted particle', () => {
    test('two separate SpawnsParticle emissions land in the very same system instance', () => {
        const trait = new GasCloudTrait({ name: 'GasHouse' });
        const game = makeGame();
        const type = dummyType({ maxDC: 9999 });

        trait.trackAnimation({ spawnsParticle: type, numParticles: 3, middleOffsetTicks: 2, tile: tileOf(), location: { x: 0, y: 0 } }, game);
        for (let i = 0; i < 2; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        const systemAfterFirst = trait.system;
        expect(systemAfterFirst.particles).toHaveLength(3);

        trait.trackAnimation({ spawnsParticle: type, numParticles: 2, middleOffsetTicks: 2, tile: tileOf(), location: { x: 5, y: 5 } }, game);
        for (let i = 0; i < 2; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }

        expect(trait.system).toBe(systemAfterFirst);
        expect(trait.system.particles).toHaveLength(5);
    });
});

describe('AC-8: the global system never expires, with or without particles', () => {
    test('thousands of empty ticks change nothing, and the system still works afterwards', () => {
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const game = makeGame();

        for (let i = 0; i < 3000; i++) {
            game.currentTick++;
            system[NotifyTick.onTick](game);
        }
        expect(system.particles).toHaveLength(0);

        const type = dummyType({ maxEC: 2 });
        const p = system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game);
        game.currentTick++;
        system[NotifyTick.onTick](game);
        game.currentTick++;
        system[NotifyTick.onTick](game);

        expect(system.particles).not.toContain(p);
    });
});

describe('AC-9: an animation with SpawnsParticle emits NumParticles at its own middle frame', () => {
    test('exactly NumParticles particles appear on the tick the middle frame is reached, at the anim\'s own location', () => {
        const trait = new GasCloudTrait({ name: 'GasHouse' });
        const game = makeGame();
        const type = dummyType({ maxDC: 9999 });
        const tile = tileOf();

        trait.trackAnimation({ spawnsParticle: type, numParticles: 3, middleOffsetTicks: 30, tile, location: { x: 7, y: 9 } }, game);

        for (let i = 0; i < 29; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        expect(trait.system.particles).toHaveLength(0);

        game.currentTick++;
        trait[NotifyTick.onTick](game);

        expect(trait.system.particles).toHaveLength(3);
        for (const p of trait.system.particles) {
            expect(p.tile).toBe(tile);
            expect(p.location).toEqual({ x: 7, y: 9 });
            expect(p.type).toBe(type);
        }
    });
});

describe('AC-10: no further particles are emitted after the middle frame', () => {
    test('ticking well past the middle frame emits nothing more', () => {
        const trait = new GasCloudTrait({ name: 'GasHouse' });
        const game = makeGame();
        const type = dummyType({ maxDC: 9999 });

        trait.trackAnimation({ spawnsParticle: type, numParticles: 3, middleOffsetTicks: 30, tile: tileOf(), location: { x: 0, y: 0 } }, game);

        for (let i = 0; i < 30; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        expect(trait.system.particles).toHaveLength(3);

        for (let i = 0; i < 90; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        expect(trait.system.particles).toHaveLength(3);
    });
});

describe('AC-11: a fresh particle\'s lifetime lands in [MaxEC, 2×MaxEC − 1]', () => {
    test('every draw across a spread of RNG outcomes stays in range', () => {
        const maxEC = 37;
        const type = dummyType({ maxEC });
        const rng = seededRng(1);
        const game = makeGame({ generateRandomInt: rng });
        const system = new GasParticleSystem({ name: 'GasHouse' });

        for (let i = 0; i < 200; i++) {
            const p = system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game);
            expect(p.remainingEC).toBeGreaterThanOrEqual(maxEC);
            expect(p.remainingEC).toBeLessThanOrEqual(2 * maxEC - 1);
        }
    });
});

describe('AC-12: the lifetime is drawn from the synchronised RNG', () => {
    test('two identically seeded runs draw the identical sequence of lifetimes', () => {
        const type = dummyType({ maxEC: 41 });
        const drawSequence = () => {
            const game = makeGame({ generateRandomInt: seededRng(99) });
            const system = new GasParticleSystem({ name: 'GasHouse' });
            return Array.from({ length: 10 }, () =>
                system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game).remainingEC);
        };

        const first = drawSequence();
        const second = drawSequence();
        expect(second).toEqual(first);
        // Not every draw is the same number - otherwise a constant would pass too.
        expect(new Set(first).size).toBeGreaterThan(1);
    });
});

describe('AC-13: a particle whose remaining lifetime reaches 0 is removed', () => {
    test('after exactly RemainingEC ticks the particle is gone from the system', () => {
        const type = dummyType({ maxEC: 4 });
        const game = makeGame({ generateRandomInt: () => 0 });
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const p = system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game);
        expect(p.remainingEC).toBe(4);

        for (let i = 0; i < 3; i++) {
            game.currentTick++;
            system[NotifyTick.onTick](game);
        }
        expect(system.particles).toContain(p);

        game.currentTick++;
        system[NotifyTick.onTick](game);
        expect(system.particles).not.toContain(p);
    });
});

describe('AC-14: the per-cell damage tick fires every MaxDC frames, the first MaxDC frames after creation', () => {
    test('no damage before MaxDC frames; exactly one Damage at MaxDC, another at 2×MaxDC', () => {
        const cell = tileOf();
        const victim = gasVictim(cell);
        cell.objects.push(victim);
        const type = dummyType({ maxDC: 30, damage: 5 });
        const particle = makeParticle(type, cell);
        const { game } = makeTrackedGame({ homeTile: cell });
        const house = { name: 'GasHouse' };

        for (let i = 0; i < 29; i++) {
            game.currentTick++;
            particle.tick(game, house);
        }
        expect(victim.healthTrait.health).toBe(100);

        game.currentTick++;
        particle.tick(game, house);
        expect(victim.healthTrait.health).toBe(95);

        for (let i = 0; i < 29; i++) {
            game.currentTick++;
            particle.tick(game, house);
        }
        expect(victim.healthTrait.health).toBe(95);

        game.currentTick++;
        particle.tick(game, house);
        expect(victim.healthTrait.health).toBe(90);
    });
    test('gap: a particle drifted off the tile array skips the damage for that tick and keeps its MaxDC cadence', () => {
        const cell = tileOf();
        const victim = gasVictim(cell);
        cell.objects.push(victim);
        const type = dummyType({ maxDC: 30, damage: 5 });
        const particle = makeParticle(type, cell);
        let onMap = false;
        const game = makeGame({
            map: {
                // The real TileOccupation dereferences tile.rx, so an
                // undefined tile throws exactly as production would.
                getObjectsOnTile: (tile: any) => { void tile.rx; return tile.objects; },
                tiles: { getByMapCoords: () => (onMap ? cell : undefined) },
            },
        });
        const house = { name: 'GasHouse' };

        for (let i = 0; i < 30; i++) {
            game.currentTick++;
            expect(() => particle.tick(game, house)).not.toThrow();
        }
        expect(victim.healthTrait.health).toBe(100);

        onMap = true;
        for (let i = 0; i < 29; i++) {
            game.currentTick++;
            particle.tick(game, house);
        }
        expect(victim.healthTrait.health).toBe(100);
        game.currentTick++;
        particle.tick(game, house);
        expect(victim.healthTrait.health).toBe(95);
    });

    test('through GasCloudTrait the first VIRUSD damage lands at tick 48', () => {
        const cell = tileOf();
        const victim = gasVictim(cell);
        cell.objects.push(victim);
        const { game } = makeTrackedGame({
            homeTile: cell, currentTick: 0,
            art: { getAnimation: () => ({ imageName: 'VIRUSD', spawnsParticle: 'VirusCloud1', numParticles: 1,
                art: { getNumber: (_key: string, fallback: number) => fallback } }) },
            rules: {
                ...makeGame().rules,
                getParticle: () => ({ ...dummyType({ maxDC: 30, damage: 5 }), nextParticleOffset: [] }),
                getWarhead: () => new WarheadRules(new IniFile(VIRUS_GAS_INI).getSection('VirusGas') as any),
            },
        });
        const trait = new GasCloudTrait({ name: 'GasHouse' });
        trait.playAnimation('VIRUSD', cell, game);
        for (let tick = 1; tick <= 18; tick++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        expect(trait.system.particles).toHaveLength(1);

        for (let i = 0; i < 29; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }
        expect(victim.healthTrait.health).toBe(100);

        game.currentTick++;
        trait[NotifyTick.onTick](game);
        expect(game.currentTick).toBe(48);
        expect(victim.healthTrait.health).toBe(95);
    });
});

describe('AC-15: the tick never touches an object outside the particle\'s own cell', () => {
    test('a neighbouring cell that the warhead CellSpread would otherwise reach is not queried nor damaged', () => {
        const ownCell = tileOf();
        const neighborCell = tileOf();
        const victim = gasVictim(ownCell);
        const neighbor = gasVictim(neighborCell);
        ownCell.objects.push(victim);
        neighborCell.objects.push(neighbor);
        const type = dummyType({ maxDC: 1 });
        const particle = makeParticle(type, ownCell);
        const { game, tileQueries } = makeTrackedGame({ homeTile: ownCell });

        game.currentTick++;
        particle.tick(game, { name: 'GasHouse' });

        expect(victim.healthTrait.health).toBeLessThan(100);
        expect(neighbor.healthTrait.health).toBe(100);
        expect(tileQueries).not.toContain(neighborCell);
    });

    test('the tick follows the particle\'s own drifting location, not the cell it was born in', () => {
        // The particle starts over ownCell but is given a velocity that crosses
        // a full tile boundary on the very next odd frame; the damage tick that
        // fires afterwards must query the cell the particle is now over.
        const ownCell = tileOf([], 0, 0);
        const farCell = tileOf([], 1, 0);
        const birthVictim = gasVictim(ownCell);
        const farVictim = gasVictim(farCell);
        ownCell.objects.push(birthVictim);
        farCell.objects.push(farVictim);
        const type = dummyType({ maxDC: 2, windEffect: 0 });
        const particle = new GasParticle(0, type, ownCell, { x: 0, y: 0 }, { x: 256, y: 0 }, 0, type.maxEC);
        const tiles = { getByMapCoords: (rx: number, ry: number) => (rx === 1 && ry === 0 ? farCell : ownCell) };
        // Always the range maximum: never satisfies the drift's low-bound-equality gate.
        const { game } = makeTrackedGame({ generateRandomInt: (_min: number, max: number) => max, map: { getObjectsOnTile: (tile: any) => tile?.objects ?? [], tiles } });

        game.currentTick = 1; // odd: velocity moves the particle into farCell
        particle.tick(game, { name: 'GasHouse' });
        game.currentTick = 2; // MaxDC=2: the damage tick fires now, over farCell
        particle.tick(game, { name: 'GasHouse' });

        expect(birthVictim.healthTrait.health).toBe(100);
        expect(farVictim.healthTrait.health).toBeLessThan(100);
    });
});

describe('AC-16: the tick damages the system\'s own house exactly like anyone else', () => {
    test('an object owned by the gas house still takes the tick', () => {
        const cell = tileOf();
        const house = { name: 'GasHouse', isCombatant: () => true };
        const ownUnit = gasVictim(cell, { owner: house });
        cell.objects.push(ownUnit);
        const type = dummyType({ maxDC: 1 });
        const particle = makeParticle(type, cell);
        const { game } = makeTrackedGame({ homeTile: cell });

        game.currentTick++;
        particle.tick(game, house);

        expect(ownUnit.healthTrait.health).toBeLessThan(100);
    });
});

describe('AC-17: Damage=0 applies no damage at all', () => {
    test('200 ticks of a Damage=0 particle leave health untouched', () => {
        const cell = tileOf();
        const victim = gasVictim(cell);
        cell.objects.push(victim);
        const type = dummyType({ maxDC: 1, damage: 0 });
        const particle = makeParticle(type, cell);
        const { game } = makeTrackedGame({ homeTile: cell });

        for (let i = 0; i < 200; i++) {
            game.currentTick++;
            particle.tick(game, { name: 'GasHouse' });
        }

        expect(victim.healthTrait.health).toBe(100);
    });
});

describe('AC-18: ImmuneToPoison zeroes the tick against a matching Poison warhead', () => {
    test('the immune object takes zero while a non-immune one in the same cell takes it in full', () => {
        const cell = tileOf();
        const immune = gasVictim(cell, { rules: { ...gasVictim(cell).rules, immuneToPoison: true } });
        const normal = gasVictim(cell);
        cell.objects.push(immune, normal);
        const type = dummyType({ maxDC: 1 });
        const particle = makeParticle(type, cell);
        const { game } = makeTrackedGame({ homeTile: cell });

        game.currentTick++;
        particle.tick(game, { name: 'GasHouse' });

        expect(immune.healthTrait.health).toBe(100);
        expect(normal.healthTrait.health).toBeLessThan(100);
    });
});

describe('AC-19: a gas-tick kill is credited to the system\'s owning house', () => {
    test('the destroyed callback receives the owning house as the killer\'s player', () => {
        const cell = tileOf();
        const house = { name: 'GasHouse' };
        const victim = gasVictim(cell, { health: 5 });
        cell.objects.push(victim);
        const type = dummyType({ maxDC: 1, damage: 5 });
        const particle = makeParticle(type, cell);
        const { game, destroyed } = makeTrackedGame({ homeTile: cell });

        game.currentTick++;
        particle.tick(game, house);

        expect(destroyed).toHaveLength(1);
        expect(destroyed[0].obj).toBe(victim);
        expect(destroyed[0].killer?.player).toBe(house);
    });
});

describe('AC-20: a gas-tick kill records no attacking object', () => {
    test('the killer carries no obj', () => {
        const cell = tileOf();
        const house = { name: 'GasHouse' };
        const victim = gasVictim(cell, { health: 5 });
        cell.objects.push(victim);
        const type = dummyType({ maxDC: 1, damage: 5 });
        const particle = makeParticle(type, cell);
        const { game, destroyed } = makeTrackedGame({ homeTile: cell });

        game.currentTick++;
        particle.tick(game, house);

        expect(destroyed).toHaveLength(1);
        expect(destroyed[0].killer?.obj).toBeUndefined();
    });
});

describe('AC-21: a NextParticle successor is created at Location + NextParticleOffset', () => {
    test('the successor appears where the expired particle stood, offset by NextParticleOffset', () => {
        const successorType = dummyType({ maxDC: 9999, maxEC: 9999, nextParticle: undefined });
        const type = dummyType({ maxDC: 9999, maxEC: 9999, nextParticle: successorType, nextParticleOffset: { x: 5, y: -3 } });
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const tile = tileOf();
        const p = system.spawnParticle(type, tile, { x: 10, y: 20 }, { x: 1, y: -1 }, 2, game);
        p.remainingEC = 1;

        game.currentTick++;
        system[NotifyTick.onTick](game);

        expect(system.particles).toHaveLength(1);
        const successor = system.particles[0];
        expect(successor).not.toBe(p);
        expect(successor.type).toBe(successorType);
        expect(successor.location).toEqual({ x: 15, y: 17 });
    });
});

describe('AC-22: the successor inherits speed and velocity', () => {
    test('the successor carries the expired particle\'s own speed and velocity vector', () => {
        const successorType = dummyType({ maxDC: 9999, maxEC: 9999, nextParticle: undefined });
        const type = dummyType({ maxDC: 9999, maxEC: 9999, nextParticle: successorType, nextParticleOffset: { x: 0, y: 0 } });
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const p = system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 2, y: -2 }, 3, game);
        p.remainingEC = 1;

        game.currentTick++;
        system[NotifyTick.onTick](game);

        const successor = system.particles[0];
        expect(successor.velocity).toEqual({ x: 2, y: -2 });
        expect(successor.speed).toBe(3);
    });
});

describe('AC-23: no NextParticle means no successor', () => {
    test('an expiring particle with no NextParticle leaves nothing behind', () => {
        const type = dummyType({ maxDC: 9999, maxEC: 9999, nextParticle: undefined });
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const p = system.spawnParticle(type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game);
        p.remainingEC = 1;

        game.currentTick++;
        system[NotifyTick.onTick](game);

        expect(system.particles).toHaveLength(0);
    });
});

describe('AC-24: the velocity drift steps one axis by -1..+1, 1-in-8, even frames only', () => {
    // The "always minimum" RNG stub is this codebase's deterministic-trigger
    // convention (BulletFuse.test.ts, InfDeath.test.ts): a 1-in-N gate written as
    // generateRandomInt(0, N-1) === 0 always fires under it, and the -1..+1 draw
    // is biased to its lowest value, -1.
    test('a triggered even frame changes exactly one velocity axis by 1', () => {
        const type = dummyType({ windEffect: 0 });
        const particle = makeParticle(type, tileOf());
        const game = makeGame({ generateRandomInt: (min: number) => min, currentTick: 2 });

        particle.tick(game, { name: 'GasHouse' });

        const changedX = particle.velocity.x !== 0;
        const changedY = particle.velocity.y !== 0;
        expect(changedX !== changedY).toBe(true);
        expect(Math.abs(particle.velocity.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(particle.velocity.y)).toBeLessThanOrEqual(1);
        expect(particle.velocity.x + particle.velocity.y).toBe(-1);
    });

    test('the drift never fires on an odd frame, however the RNG rolls', () => {
        const type = dummyType({ windEffect: 0 });
        const particle = makeParticle(type, tileOf());
        const game = makeGame({ generateRandomInt: (min: number) => min, currentTick: 3 });

        particle.tick(game, { name: 'GasHouse' });

        expect(particle.velocity).toEqual({ x: 0, y: 0 });
    });
});

describe('AC-25: velocity stays clamped to [-2, 2]', () => {
    test('repeated triggered drift saturates and goes no further', () => {
        const type = dummyType({ windEffect: 0 });
        const particle = makeParticle(type, tileOf());
        const game = makeGame({ generateRandomInt: (min: number) => min });

        for (let i = 0; i < 5; i++) {
            game.currentTick += 2;
            particle.tick(game, { name: 'GasHouse' });
        }

        expect(Math.abs(particle.velocity.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(particle.velocity.y)).toBeLessThanOrEqual(2);
        expect(particle.velocity.x + particle.velocity.y).toBe(-2);
    });
});

describe('AC-26: velocity is added to location on odd frames only', () => {
    test('an even-frame tick leaves location unchanged; the following odd frame applies velocity in full', () => {
        const type = dummyType({ windEffect: 0 });
        const particle = new GasParticle(0, type, tileOf(), { x: 10, y: 10 }, { x: 2, y: -1 }, 0, type.maxEC);
        // Always the range maximum: never satisfies a low-bound-equality gate, so the drift never fires here.
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max, currentTick: 4 });

        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual({ x: 10, y: 10 });
        expect(particle.velocity).toEqual({ x: 2, y: -1 });

        game.currentTick = 5;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual({ x: 12, y: 9 });
    });
});

describe('AC-27: WindEffect=N moves the particle by one wind vector every 10/N frames', () => {
    test('WindEffect=2 steps every 5th frame and none in between', () => {
        const windDirection = 3;
        const type = dummyType({ windEffect: 2 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max, rules: { general: { windDirection } } });
        const wind = getWindVector(windDirection);

        for (let tick = 1; tick <= 4; tick++) {
            game.currentTick = tick;
            particle.tick(game, { name: 'GasHouse' });
            expect(particle.location).toEqual({ x: 0, y: 0 });
        }

        game.currentTick = 5;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual(wind);

        for (let tick = 6; tick <= 9; tick++) {
            game.currentTick = tick;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.location).toEqual(wind);

        game.currentTick = 10;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual({ x: wind.x * 2, y: wind.y * 2 });
    });

    test('a fractional 10/N cadence still steps on an integer schedule (WindEffect=3, every 3rd frame)', () => {
        const windDirection = 3;
        const type = dummyType({ windEffect: 3 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max, rules: { general: { windDirection } } });
        const wind = getWindVector(windDirection);

        for (let tick = 1; tick <= 2; tick++) {
            game.currentTick = tick;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.location).toEqual({ x: 0, y: 0 });

        game.currentTick = 3;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual(wind);

        for (let tick = 4; tick <= 5; tick++) {
            game.currentTick = tick;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.location).toEqual(wind);

        game.currentTick = 6;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.location).toEqual({ x: wind.x * 2, y: wind.y * 2 });
    });
});

describe('AC-28: WindEffect=0 disables wind entirely', () => {
    test('200 ticks of a WindEffect=0 particle leave it exactly where it started', () => {
        const type = dummyType({ windEffect: 0 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max, rules: { general: { windDirection: 3 } } });

        for (let tick = 1; tick <= 200; tick++) {
            game.currentTick = tick;
            particle.tick(game, { name: 'GasHouse' });
        }

        expect(particle.location).toEqual({ x: 0, y: 0 });
    });
});

describe('AC-29: the wind displacement is the vector selected by [General] WindDirection', () => {
    test('the wind table gives different directions different vectors', () => {
        const vectors = new Set(Array.from({ length: 8 }, (_, direction) => JSON.stringify(getWindVector(direction))));
        expect(vectors.size).toBeGreaterThan(1);
    });

    test('two scenarios differing only in WindDirection displace a particle differently', () => {
        const type = dummyType({ windEffect: 10 }); // cadence 10/10 = 1: every frame
        const particleA = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const particleB = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const neverDrift = (_min: number, max: number) => max;
        const gameA = makeGame({ generateRandomInt: neverDrift, currentTick: 1, rules: { general: { windDirection: 1 } } });
        const gameB = makeGame({ generateRandomInt: neverDrift, currentTick: 1, rules: { general: { windDirection: 5 } } });

        particleA.tick(gameA, { name: 'GasHouse' });
        particleB.tick(gameB, { name: 'GasHouse' });

        expect(particleA.location).toEqual(getWindVector(1));
        expect(particleB.location).toEqual(getWindVector(5));
        expect(particleA.location).not.toEqual(particleB.location);
    });

    test('GeneralRules parses [General] WindDirection', () => {
        const GENERAL_INI = `[General]
PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR;gs NAAPWR
PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP
PrerequisiteBarracks=NAHAND,GAPILE,YABRCK
PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS
PrerequisiteTech=GATECH,NATECH,YATECH
PrerequisiteProc=GAREFN,NAREFN,YAREFN
ParadropPlane=BADR
WindDirection=3
`;
        const general = new GeneralRules();
        general.readIni(new IniFile(GENERAL_INI).getSection('General') as any);
        expect(general.windDirection).toBe(3);
    });
});

describe('AC-30: the state counter advances every StateAIAdvance frames of age, +1 for an odd id', () => {
    test('an even-id particle steps once every StateAIAdvance ticks', () => {
        const type = dummyType({ stateAIAdvance: 4, endStateAI: 9999, deleteOnStateLimit: false, windEffect: 0 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });

        for (let i = 0; i < 4; i++) {
            game.currentTick++;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.state).toBe(1);

        for (let i = 0; i < 4; i++) {
            game.currentTick++;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.state).toBe(2);
    });

    test('an odd-id particle steps once every StateAIAdvance+1 ticks', () => {
        const type = dummyType({ stateAIAdvance: 4, endStateAI: 9999, deleteOnStateLimit: false, windEffect: 0 });
        const particle = new GasParticle(1, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });
        const stepTicks: number[] = [];

        for (let i = 1; i <= 20; i++) {
            game.currentTick++;
            const before = particle.state;
            particle.tick(game, { name: 'GasHouse' });
            if (particle.state !== before) {
                stepTicks.push(i);
            }
        }
        expect(stepTicks.length).toBeGreaterThan(1);
        for (let k = 1; k < stepTicks.length; k++) {
            expect(stepTicks[k] - stepTicks[k - 1]).toBe(5);
        }
    });

    test('the particle id phases the step: (id + age) % divisor, so equal-parity ids step on different frames', () => {
        const type = dummyType({ stateAIAdvance: 4, endStateAI: 9999, deleteOnStateLimit: false, windEffect: 0 });
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });
        const firstStep = (id: number) => {
            const particle = new GasParticle(id, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
            for (let i = 1; i <= 10; i++) {
                particle.tick(game, { name: 'GasHouse' });
                if (particle.state > 0) {
                    return i;
                }
            }
            return -1;
        };
        // divisor 4 for even ids: age where (id + age) % 4 == 0.
        expect(firstStep(0)).toBe(4);
        expect(firstStep(2)).toBe(2);
        // divisor 5 for odd ids.
        expect(firstStep(1)).toBe(4);
        expect(firstStep(3)).toBe(2);
    });

    test('gap: StateAIAdvance=0 on an even id does not stall the counter with a divide-by-zero', () => {
        const type = dummyType({ stateAIAdvance: 0, endStateAI: 9999, deleteOnStateLimit: false, windEffect: 0 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });

        game.currentTick++;
        particle.tick(game, { name: 'GasHouse' });

        expect(particle.state).toBe(1);
    });
});

describe('AC-31: without DeleteOnStateLimit the state wraps at EndStateAI and the particle survives', () => {
    test('the counter cycles back to 0 and keeps ticking', () => {
        const type = dummyType({ stateAIAdvance: 1, endStateAI: 3, deleteOnStateLimit: false, windEffect: 0 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, type.maxEC);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });

        const states: number[] = [];
        for (let i = 0; i < 5; i++) {
            game.currentTick++;
            particle.tick(game, { name: 'GasHouse' });
            states.push(particle.state);
        }

        expect(states).toEqual([1, 2, 0, 1, 2]);
        expect(particle.expired).toBe(false);
    });
});

describe('AC-32: DeleteOnStateLimit expires the particle exactly when state reaches EndStateAI', () => {
    test('the particle expires ahead of its remaining lifetime', () => {
        const type = dummyType({ stateAIAdvance: 1, endStateAI: 3, deleteOnStateLimit: true, windEffect: 0, maxEC: 1000 });
        const particle = new GasParticle(0, type, tileOf(), { x: 0, y: 0 }, { x: 0, y: 0 }, 0, 1000);
        const game = makeGame({ generateRandomInt: (_min: number, max: number) => max });

        for (let i = 0; i < 2; i++) {
            game.currentTick++;
            particle.tick(game, { name: 'GasHouse' });
        }
        expect(particle.expired).toBe(false);

        game.currentTick++;
        particle.tick(game, { name: 'GasHouse' });
        expect(particle.expired).toBe(true);
        expect(particle.remainingEC).toBeGreaterThan(0);
    });
});

describe('GasCloudTrait.playAnimation: the art SpawnsParticle name resolves through the rules particle table', () => {
    test('emits NumParticles at the middle frame, with the warhead and NextParticle chain resolved from Rules', () => {
        const successorRules = { maxDC: 5, maxEC: 50, damage: 0, warhead: 'VirusGas', windEffect: 0, stateAIAdvance: 4, endStateAI: 20, deleteOnStateLimit: true, nextParticle: '', nextParticleOffset: [] };
        const particleRules = { maxDC: 30, maxEC: 1000, damage: 5, warhead: 'VirusGas', windEffect: 0, stateAIAdvance: 4, endStateAI: 20, deleteOnStateLimit: false, nextParticle: 'VirusCloudD1', nextParticleOffset: [1, -1] };
        const rules = {
            getParticle: (name: string) => name === 'VirusCloud1' ? particleRules : successorRules,
            getWarhead: (name: string) => new WarheadRules(new IniFile(VIRUS_GAS_INI).getSection(name) as any),
        };
        const art = { imageName: 'VIRUSD', spawnsParticle: 'VirusCloud1', numParticles: 3, art: { getNumber: (_key: string, defaultValue: number) => defaultValue } };
        const game = makeTrackedGame({ rules, art: { getAnimation: () => art }, currentTick: 0 }).game;
        const trait = new GasCloudTrait({ name: 'GasHouse' });

        trait.playAnimation('VIRUSD', tileOf(), game);
        for (let i = 0; i < 18; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }

        expect(trait.system.particles).toHaveLength(3);
        const spawned = trait.system.particles[0].type;
        expect(spawned.maxDC).toBe(30);
        expect(spawned.warhead).toBeInstanceOf(Warhead);
        expect(spawned.nextParticle?.maxDC).toBe(5);
        expect(spawned.nextParticle?.deleteOnStateLimit).toBe(true);
        expect(spawned.nextParticleOffset).toEqual({ x: 1, y: -1 });
    });

    test('an animation with no SpawnsParticle is a no-op', () => {
        const art = { spawnsParticle: undefined, numParticles: 0, art: { getNumber: (_key: string, defaultValue: number) => defaultValue } };
        const game = makeTrackedGame({ art: { getAnimation: () => art }, currentTick: 0 }).game;
        const trait = new GasCloudTrait({ name: 'GasHouse' });

        trait.playAnimation('SOMEANIM', tileOf(), game);
        for (let i = 0; i < 30; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }

        expect(trait.system.particles).toHaveLength(0);
    });
});
