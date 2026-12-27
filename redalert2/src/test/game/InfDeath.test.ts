import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { InfDeathType } from '@/game/gameobject/infantry/InfDeathType';
import { getDeathAnim, getDeathSequence } from '@/game/gameobject/infantry/sequenceMap';
import { SequenceType } from '@/game/art/SequenceType';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandType } from '@/game/type/LandType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { AnimToInfantryTrait } from '@/game/trait/AnimToInfantryTrait';
import { GasCloudTrait } from '@/game/trait/GasCloudTrait';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { Terrain } from '@/game/map/Terrain';
import { SpeedType } from '@/game/type/SpeedType';
import { getAnimDurationTicks } from '@/game/art/animDuration';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { Warhead } from '@/game/Warhead';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { HuntTask } from '@/game/gameobject/task/HuntTask';

// Task yr-infdeath-virus-mutate-brute: InfDeath 8/9/10 and the MakeInfantry ->
// [General] AnimToInfantry hook that turns GENDEATH into a Brute.

// Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini: [General]
// lines 146, 258, 484-489 and 555-561, and the five warhead sections that carry
// InfDeath 8, 9 and 10 (26980-26986, 27076-27081, 27232-27240, 27300-27303).
// `ParadropPlane` is not in retail's [General] at all, but GeneralRules.readIni
// refuses a section without it, so it is scaffolding.
const RULES_INI = `[General]
ParadropPlane=PDPLANE
MutateExplosion=yes ; Should the Genetic Mutator use the MutateExplosionWarhead instead of just affecting a 3x3 cell area?
AnimToInfantry=BRUTE
PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR;gs NAAPWR
PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP
PrerequisiteBarracks=NAHAND,GAPILE,YABRCK
PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS
PrerequisiteTech=GATECH,NATECH,YATECH
PrerequisiteProc=GAREFN,NAREFN,YAREFN
InfantryExplode=S_BANG34 ; animation when infantry just explodes
FlamingInfantry=FLAMEGUY  ; anim to use for special onfire infantry logic
InfantryHeadPop=YURIDIE;gs other generic death anims
InfantryNuked=NUKEDIE
InfantryVirus=VIRUSD
InfantryBrute=BRUTDIE
InfantryMutate=GENDEATH

[VirusGas]
;Spread=512
CellSpread=1
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,0%
InfDeath=8
Poison=yes

[Virus]
Verses=100%,100%,100%,1%,1%,1%,1%,1%,1%,1%,100% ; see note in comments above about 1%
AnimList=PIFF
ProneDamage=100%
Bullets=yes
InfDeath=8

[Mutate]
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
InfDeath=9

[GunWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1

[BoomWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=2

[MutateExplosion]
CellSpread=5;2
PercentAtMax=1
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
InfDeath=9

[Battering]
;;Verses=100%,100%,100%,0%,0%,0%,20%,20%,20%,200%,100%
Verses=100%,100%,100%,0%,0%,0%,30%,30%,20%,200%,100%
InfDeath=10
`;

const ini = new IniFile(RULES_INI);
const general = new GeneralRules();
general.readIni(ini.getSection('General') as any);
const warheadRules = (name: string) => new WarheadRules(ini.getSection(name));

const BRUTE_RULES = { name: 'BRUTE', type: ObjectType.Infantry };

function makeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, dx: rx, dy: rx + ry, landType: LandType.Clear, onBridgeLandType: undefined };
}

interface WorldOpts {
    /** Cells whose land will not take a man on foot. */
    unwalkable?: string[];
    /**
     * Cells findObstacles reports as taken, keyed the way `obstacleKey` builds
     * them: `"4,4"` blocks the ground, `"4,4@bridge"` blocks the deck above it.
     */
    obstructed?: string[];
    /** Cells holding a building. */
    buildings?: string[];
    /**
     * Cells carrying a bridge overlay, by the overlay's tileElevation: 4 is a
     * high bridge (Game.ts:252), 0 a low one lying on the ground. The land
     * under a raised deck is beach - the Water zone - and the deck itself is
     * road, so a zone read off the wrong layer is visible in the result.
     */
    bridges?: Record<string, number>;
}

/** Ground and deck are separate layers to `findObstacles`, so they key apart. */
const obstacleKey = (tile: any, onBridge: boolean | undefined) =>
    tile.rx + ',' + tile.ry + (onBridge ? '@bridge' : '');

function world(opts: WorldOpts = {}) {
    const tiles = new Map<string, any>();
    for (let x = 0; x < 9; x++) {
        for (let y = 0; y < 9; y++) {
            tiles.set(x + ',' + y, makeTile(x, y));
        }
    }
    const key = (tile: any) => tile.rx + ',' + tile.ry;
    const unwalkable = new Set(opts.unwalkable ?? []);
    const obstructed = new Set(opts.obstructed ?? []);
    const buildings = new Set(opts.buildings ?? []);
    for (const [cell, tileElevation] of Object.entries(opts.bridges ?? {})) {
        // As TileOccupation builds them (SPEC-BRDG-29): a raised deck keeps the
        // beach under it as the cell's land and adds a road layer above; a low
        // bridge ([LOBRDG01..] Land=Road, NoUseTileLandType=true) turns the
        // cell itself into road and adds no layer.
        const tile = tiles.get(cell);
        if (tileElevation > 0) {
            tile.landType = LandType.Beach;
            tile.onBridgeLandType = LandType.Road;
        }
        else {
            tile.landType = LandType.Road;
        }
    }
    // TileOccupation.getBridgeOnTile: only a raised deck is a bridge layer.
    const bridgeOnTile = (tile: any) => {
        const tileElevation = opts.bridges?.[key(tile)];
        return tileElevation === undefined || tileElevation <= 0 ? undefined : { tileElevation, isBridge: () => true };
    };
    const created: any[] = [];
    const spawned: { obj: any; tile: any }[] = [];
    const destroyed: any[] = [];
    // The real Civilian house is neutral (Player.isNeutral: an unplayable country).
    const civilian = { name: 'civilian', isAi: false, isNeutral: true, isCombatant: () => false };
    const animToInfantryTrait = new AnimToInfantryTrait();
    // The scenario's one global gas system, unowned as in play (GameFactory.ts).
    const gasCloudTrait = new GasCloudTrait(undefined);
    // Cells Terrain.reserveCell holds, keyed like `obstacleKey`, with a count.
    const reserved = new Map<string, number>();
    const game: any = {
        currentTick: 0,
        animToInfantryTrait,
        gasCloudTrait,
        rules: {
            general,
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead' },
            hasObject: (name: string, type: ObjectType) => name === 'BRUTE' && type === ObjectType.Infantry,
            getObject: () => BRUTE_RULES,
            // [VirusCloud1] (rulesmd.ini), the particle [VIRUSD] spawns.
            getParticle: () => ({ maxDC: 30, maxEC: 1000, damage: 5, warhead: 'VirusGas', windEffect: 0, stateAIAdvance: 4, endStateAI: 20, deleteOnStateLimit: false, nextParticle: '', nextParticleOffset: [] }),
            getWarhead: (name: string) => warheadRules(name),
        },
        art: {
            hasObject: () => false,
            // [GENDEATH] is the one stock section that sets MakeInfantry, to 0.
            // [VIRUSD] (artmd.ini:15458) is the one stock anim with SpawnsParticle.
            getAnimation: (name: string) => ({
                imageName: name,
                art: { getNumber: (_key: string, fallback: number) => fallback },
                makeInfantry: name === 'GENDEATH' ? 0 : -1,
                spawnsParticle: name === 'VIRUSD' ? 'VirusCloud1' : undefined,
                numParticles: name === 'VIRUSD' ? 3 : 0,
            }),
        },
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => tiles.get(x + ',' + y) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getBridgeOnTile: bridgeOnTile, getObjectsOnTile: () => [] },
            terrain: {
                getPassableSpeed: (tile: any) => (unwalkable.has(key(tile)) ? 0 : 1),
                findObstacles: (node: any) => (obstructed.has(obstacleKey(node.tile, node.onBridge)) ? [{ obj: {}, static: true }] : []),
                reserveCell: (tile: any, bridgeLevel: boolean) => {
                    const k = obstacleKey(tile, bridgeLevel);
                    reserved.set(k, (reserved.get(k) ?? 0) + 1);
                },
                releaseCell: (tile: any, bridgeLevel: boolean) => {
                    const k = obstacleKey(tile, bridgeLevel);
                    const count = (reserved.get(k) ?? 0) - 1;
                    if (count > 0) reserved.set(k, count);
                    else reserved.delete(k);
                },
            },
            getObjectsOnTile: () => [],
            getGroundObjectsOnTile: (tile: any) => (buildings.has(key(tile)) ? [{ isBuilding: () => true }] : []),
            // Mirrors TileOccupation.getTileZone (TileOccupation.ts:116-118).
            getTileZone: (tile: any, useBaseLandType: boolean = false) => getZoneType(useBaseLandType ? tile.landType : (tile.onBridgeLandType ?? tile.landType)),
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        getCivilianPlayer: () => civilian,
        createUnitForPlayer: (rules: any, player: any) => {
            // What a freshly constructed Infantry carries: on the ground, at
            // elevation 0, in the Ground zone.
            const unit: any = {
                name: rules.name,
                rules,
                owner: player,
                onBridge: false,
                zone: ZoneType.Ground,
                position: { tileElevation: 0 },
                isSpawned: true,
                traits: { filter: () => [] },
                resetGuardModeToIdle: () => undefined,
                isInfantry: () => true,
            };
            unit.unitOrderTrait = new UnitOrderTrait(unit);
            created.push(unit);
            return unit;
        },
        spawnObject: (obj: any, tile: any) => spawned.push({ obj, tile }),
        destroyObject: (obj: any) => destroyed.push(obj),
        generateRandomInt: (min: number) => min,
    };
    const tick = (count: number) => {
        for (let i = 0; i < count; i++) {
            game.currentTick++;
            gasCloudTrait[NotifyTick.onTick](game);
            animToInfantryTrait[NotifyTick.onTick](game);
        }
    };
    return { game, tiles, created, spawned, destroyed, civilian, tick, obstructed, animToInfantryTrait, gasCloudTrait, reserved };
}

function infantryAt(tile: any, overrides: any = {}) {
    const obj: any = {
        name: 'E1',
        tile,
        onBridge: false,
        tileElevation: 0,
        zone: ZoneType.Ground,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        infDeathType: InfDeathType.None,
        stance: 0,
        isPanicked: false,
        crateBonuses: { armor: 1 },
        rules: {
            armor: 0,
            isHuman: true,
            fraidycat: false,
            insignificant: false,
            typeImmune: false,
            wall: false,
            immune: false,
            immuneToRadiation: false,
            immuneToPsionics: false,
            invisibleInGame: false,
            warpable: true,
        },
        position: { tile },
        direction: 0,
        owner: { name: 'victim', isCombatant: () => true },
        invulnerableTrait: { isActive: () => false },
        moveTrait: { isIdle: () => true, reservedPathNodes: [] },
        unitOrderTrait: { hasTasks: () => false, addTask: () => undefined },
        isTechno: () => true,
        isUnit: () => true,
        isInfantry: () => true,
        isBuilding: () => false,
        isAircraft: () => false,
        isVehicle: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        onAttack: () => undefined,
        applyRocking: () => undefined,
        ...overrides,
    };
    obj.healthTrait = {
        health: 100,
        hitPoints: 100,
        getHitPoints() { return this.hitPoints; },
        inflictDamage(amount: number) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = this.hitPoints;
        },
        healBy: () => undefined,
    };
    return obj;
}

/** Kill `victim` with `warheadName`, fired by `killer`. */
function kill(game: any, warheadName: string, victim: any, killer: any) {
    const warhead = new Warhead(warheadRules(warheadName) as any);
    warhead.inflictDamage(1000, victim, { player: killer, weapon: undefined } as any, game);
    return warhead;
}

const deathAnimOf = (deathType: InfDeathType) => getDeathAnim({ general, animationNames: [] }, deathType);

const deathSequenceOf = (deathType: InfDeathType, available: SequenceType[] = []) =>
    getDeathSequence({
        zone: ZoneType.Ground,
        rules: { isHuman: true },
        art: { sequences: new Map(available.map((seq) => [seq, {}])) },
        isCrashing: false,
    }, deathType);

describe('AC-1 the warhead parser resolves InfDeath 8, 9 and 10', () => {
    test('the three YR death types are no longer None', () => {
        expect(warheadRules('VirusGas').infDeath).toBe(InfDeathType.Virus);
        expect(warheadRules('Mutate').infDeath).toBe(InfDeathType.Mutate);
        expect(warheadRules('MutateExplosion').infDeath).toBe(InfDeathType.Mutate);
        expect(warheadRules('Battering').infDeath).toBe(InfDeathType.Brute);
    });

    test('the [General] death animations parse from their own section', () => {
        expect(general.infantryVirus).toBe('VIRUSD');
        expect(general.infantryBrute).toBe('BRUTDIE');
        expect(general.infantryMutate).toBe('GENDEATH');
        expect(general.animToInfantry).toEqual(['BRUTE']);
    });

    test('the four keys with a built-in default read the ini value, not the default', () => {
        // Retail's own values equal the GeneralRules defaults, so only values
        // that differ from both can tell a parsed key from an ignored one.
        const modded = new GeneralRules();
        // The first seven lines are the scaffolding GeneralRules.readIni demands.
        modded.readIni(new IniFile(`[General]
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR
PrerequisiteFactory=GAWEAP
PrerequisiteBarracks=GAPILE
PrerequisiteRadar=GAAIRC
PrerequisiteTech=GATECH
PrerequisiteProc=GAREFN
InfantryExplode=XEXPLODE
FlamingInfantry=XFLAMING
InfantryHeadPop=XHEADPOP
InfantryNuked=XNUKED
`).getSection('General') as any);
        expect(modded.infantryExplode).toBe('XEXPLODE');
        expect(modded.flamingInfantry).toBe('XFLAMING');
        expect(modded.infantryHeadPop).toBe('XHEADPOP');
        expect(modded.infantryNuked).toBe('XNUKED');
    });
});

describe('AC-2 an InfDeath=8 kill plays the Virus animation', () => {
    test('[VirusGas] leaves the victim on InfDeathType.Virus, which selects VIRUSD', () => {
        const { game, tiles, spawned } = world();
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'VirusGas', victim, { name: 'yuri', isCombatant: () => true });

        expect(victim.infDeathType).toBe(InfDeathType.Virus);
        expect(deathAnimOf(victim.infDeathType)).toBe('VIRUSD');
        // The Virus death is an animation, not a death sequence.
        expect(deathSequenceOf(victim.infDeathType, [SequenceType.Die1, SequenceType.Die2])).toBeUndefined();
        expect(spawned).toHaveLength(0);
    });
});

describe('AC-3 an InfDeath=10 kill plays the Brute animation and makes nothing', () => {
    test('[Battering] selects BRUTDIE and creates no unit', () => {
        const { game, tiles, created, spawned, tick } = world();
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'Battering', victim, { name: 'yuri', isCombatant: () => true });
        tick(120);

        expect(victim.infDeathType).toBe(InfDeathType.Brute);
        expect(deathAnimOf(victim.infDeathType)).toBe('BRUTDIE');
        expect(created).toHaveLength(0);
        expect(spawned).toHaveLength(0);
    });
});

describe('AC-4 an animation with MakeInfantry=N makes AnimToInfantry[N] when it ends', () => {
    test('an InfDeath=9 kill on open ground yields a Brute owned by the killer', () => {
        const { game, tiles, spawned, tick } = world();
        const home = tiles.get('4,4');
        const victim = infantryAt(home);
        const killer = { name: 'yuri', isCombatant: () => true };

        kill(game, 'Mutate', victim, killer);

        expect(victim.infDeathType).toBe(InfDeathType.Mutate);
        expect(deathAnimOf(victim.infDeathType)).toBe('GENDEATH');
        // GENDEATH runs its 60 ticks first; nothing exists while it plays.
        tick(60);
        expect(spawned).toHaveLength(0);
        tick(1);
        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.name).toBe('BRUTE');
        expect(spawned[0].obj.owner).toBe(killer);
        expect(spawned[0].tile).toBe(home);
    });

    test('a blocked cell delays the Brute rather than dropping it', () => {
        const { game, tiles, created, spawned, tick, obstructed } = world({ obstructed: ['4,4'] });
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'Mutate', victim, { name: 'yuri', isCombatant: () => true });
        tick(62);
        // Retail rewinds one animation frame and tries again next frame.
        expect(spawned).toHaveLength(0);
        obstructed.delete('4,4');
        tick(1);

        expect(spawned).toHaveLength(1);
        // The retries cost no extra objects: one Brute was created and held.
        expect(created).toHaveLength(1);
    });

    test('an unowned mutation falls back to the Civilian house', () => {
        const { game, tiles, spawned, civilian, tick } = world();
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'Mutate', victim, undefined);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.owner).toBe(civilian);
    });
});

describe('AC-5 a guarded cell means an ordinary death and no Brute', () => {
    const walledIn = ['2,2', '2,3', '2,4', '2,5', '2,6', '3,2', '3,3', '3,4', '3,5', '3,6',
        '4,2', '4,3', '4,4', '4,5', '4,6', '5,2', '5,3', '5,4', '5,5', '5,6',
        '6,2', '6,3', '6,4', '6,5', '6,6'];
    const cases: [string, WorldOpts][] = [
        ['the cell is not foot-walkable', { unwalkable: ['4,4'] }],
        ['the cell holds a building', { buildings: ['4,4'] }],
        ['no neighbouring cell is free', { unwalkable: walledIn }],
    ];
    for (const [label, opts] of cases) {
        test(label + ': an ordinary Die2 death, no mutation', () => {
            const { game, tiles, created, spawned, tick } = world(opts);
            const victim = infantryAt(tiles.get('4,4'));

            kill(game, 'Mutate', victim, { name: 'yuri', isCombatant: () => true });
            tick(120);

            expect(victim.infDeathType).toBe(InfDeathType.Explode);
            expect(deathSequenceOf(victim.infDeathType, [SequenceType.Die1, SequenceType.Die2])).toEqual([SequenceType.Die2]);
            expect(created).toHaveLength(0);
            expect(spawned).toHaveLength(0);
        });
    }

    test('a walkable cell with room one ring out still mutates', () => {
        const { game, tiles, spawned, tick } = world({
            unwalkable: ['3,3', '3,4', '3,5', '4,3', '4,5', '5,3', '5,4', '5,5'],
        });
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'Mutate', victim, { name: 'yuri', isCombatant: () => true });
        tick(61);

        expect(spawned).toHaveLength(1);
    });
});

describe('AC-6 a mutator cannot reach a man off the ground', () => {
    test('a paradropping infantryman takes no damage from an InfDeath=9 warhead', () => {
        const { game, tiles } = world();
        const falling = infantryAt(tiles.get('4,4'), { tileElevation: 6 });
        const warhead = new Warhead(warheadRules('MutateExplosion') as any);

        expect(warhead.computeDamage(10000, falling as any, game)).toBe(0);
    });

    test('a man standing on a bridge is at his surface and mutates normally', () => {
        const { game, tiles } = world();
        const onBridge = infantryAt(tiles.get('4,4'), { tileElevation: 4, onBridge: true });
        const warhead = new Warhead(warheadRules('MutateExplosion') as any);

        expect(warhead.computeDamage(10000, onBridge as any, game)).toBe(10000);
    });

    test('an ordinary warhead is unaffected by the height rule', () => {
        const { game, tiles } = world();
        const falling = infantryAt(tiles.get('4,4'), { tileElevation: 6 });
        const warhead = new Warhead(warheadRules('VirusGas') as any);

        expect(warhead.computeDamage(100, falling as any, game)).toBe(100);
    });
});

// Task yr-mutator-bridge-spawn-level: a Brute made out of a man who was
// standing on a raised bridge deck belongs ON the deck, not on the ground
// under it. Retail AnimClass::Update 0x423AC0
// (AnimClass_Update_0x423AC0.c:541-554) re-reads the cell after Unlimbo and
// sets OnBridge when the animation's Z sits strictly above the cell's floor.

/** The Brute the mutation of `victim` produced, once its animation has run. */
function mutateOnTile(opts: WorldOpts, cell: string, victimOverrides: any = {}) {
    const w = world(opts);
    const victim = infantryAt(w.tiles.get(cell), victimOverrides);
    kill(w.game, 'Mutate', victim, { name: 'yuri', isCombatant: () => true });
    w.tick(61);
    return w;
}

describe('yr-mutator-bridge-spawn-level: the Brute inherits the bridge level of the victim', () => {
    test('AC-1 a man mutated on a raised deck yields a Brute marked onBridge', () => {
        const { spawned } = mutateOnTile({ bridges: { '4,4': 4 } }, '4,4', { onBridge: true, tileElevation: 4 });

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.onBridge).toBe(true);
    });

    test('AC-2 the Brute stands at the deck elevation, not on the ground', () => {
        const { spawned } = mutateOnTile({ bridges: { '4,4': 4 } }, '4,4', { onBridge: true, tileElevation: 4 });

        expect(spawned[0].obj.position.tileElevation).toBe(4);
    });

    test('AC-3 the Brute takes its zone from the layer it stands on', () => {
        // A road deck over a beach: the two layers disagree about the zone, so
        // the assertion can tell which one was read.
        const opts = { bridges: { '4,4': 4 } };
        expect(getZoneType(LandType.Beach)).toBe(ZoneType.Water);
        expect(getZoneType(LandType.Road)).toBe(ZoneType.Ground);

        const onDeck = mutateOnTile(opts, '4,4', { onBridge: true, tileElevation: 4 });
        expect(onDeck.tiles.get('4,4').landType).toBe(LandType.Beach);
        expect(onDeck.spawned[0].obj.zone).toBe(ZoneType.Ground);

        // The same cell from underneath: now the beach is what counts.
        const underDeck = mutateOnTile(opts, '4,4');
        expect(underDeck.spawned[0].obj.zone).toBe(ZoneType.Water);
    });

    test('AC-4 a man not on a bridge yields a Brute on the ground', () => {
        const plain = mutateOnTile({}, '4,4');

        expect(plain.spawned[0].obj.onBridge).toBe(false);
        expect(plain.spawned[0].obj.position.tileElevation).toBe(0);

        // Standing UNDER a deck is the same case: the cell carries a bridge,
        // the man does not, so the Brute stays on the floor of the cell.
        const underDeck = mutateOnTile({ bridges: { '4,4': 4 } }, '4,4');

        expect(underDeck.spawned[0].obj.onBridge).toBe(false);
        expect(underDeck.spawned[0].obj.position.tileElevation).toBe(0);
    });

    test('AC-5 a low bridge lies on the ground, so it makes no OnBridge', () => {
        // Retail compares the cell floor with the animation Z strictly
        // (AnimClass_Update_0x423AC0.c:547-554); a low bridge is not above
        // anything, so the mark is never set. The man on it carries no mark
        // either (SPEC-BRDG-29), and a stale mark over a cell without a raised
        // deck - a deck destroyed during the animation - is not passed on.
        // Deliberate - do not "fix" this into a >= comparison.
        for (const victim of [{}, { onBridge: true }]) {
            const { spawned } = mutateOnTile({ bridges: { '4,4': 0 } }, '4,4', victim);

            expect(spawned).toHaveLength(1);
            expect(spawned[0].obj.onBridge).toBe(false);
            expect(spawned[0].obj.position.tileElevation).toBe(0);
        }
    });

    test('AC-9 a low bridge is gated on the ground, because that is where the Brute lands', () => {
        // The obstacle test and the placement have to name the same layer. A
        // low bridge yields no OnBridge mark (AC-5), so the man comes down on
        // the cell floor and it is the floor that has to be clear - asking the
        // deck instead would clear him against a layer he never reaches.
        const { spawned } = mutateOnTile({ bridges: { '4,4': 0 }, obstructed: ['4,4'] }, '4,4');

        expect(spawned).toHaveLength(0);
    });

    test('AC-10 a Brute off a low bridge stands on the bridge, not in the water it spans', () => {
        // The low bridge made its cell road (SPEC-BRDG-29), so the cell's own
        // land is the bridge's surface - the same Ground every other unit
        // crossing that bridge carries. Reading the span's water instead would
        // make him a naval-layer object (Target.usesGroundLayerUnderBridge).
        const { spawned } = mutateOnTile({ bridges: { '4,4': 0 } }, '4,4');

        expect(getZoneType(LandType.Beach)).toBe(ZoneType.Water);
        expect(spawned[0].obj.zone).toBe(ZoneType.Ground);
    });

    test('AC-6 a blocked cell under a free deck does not delay the Brute', () => {
        const { spawned } = mutateOnTile({ bridges: { '4,4': 4 }, obstructed: ['4,4'] }, '4,4', { onBridge: true, tileElevation: 4 });

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.onBridge).toBe(true);
        expect(spawned[0].obj.position.tileElevation).toBe(4);
    });
});

/** Records every GasCloudTrait.playAnimation call, then lets the real trait run. */
function recordPlays(gasCloudTrait: GasCloudTrait) {
    const plays: any[][] = [];
    const play = gasCloudTrait.playAnimation.bind(gasCloudTrait);
    gasCloudTrait.playAnimation = (...args: any[]) => {
        plays.push(args);
        return (play as any)(...args);
    };
    return plays;
}

describe('AC-7 an InfDeath=8 kill plays VIRUSD in the simulation, so its cloud is emitted', () => {
    test('a [Virus] kill hands VIRUSD on the victim cell, owned by the killer, to the gas system', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);
        const home = tiles.get('4,4');
        const victim = infantryAt(home);
        const killer = { name: 'yuri', isCombatant: () => true };

        kill(game, 'Virus', victim, killer);

        // InfantryClass_ReceiveDamage_0x517FA0.c:286-301: new AnimClass(InfantryVirus,
        // victim's Location) then SetOwnerHouse(killer->Owner).
        expect(plays).toHaveLength(1);
        expect(plays[0][0]).toBe('VIRUSD');
        expect(plays[0][1]).toBe(home);
        expect(plays[0][3]).toBe(killer);
        // [VIRUSD] SpawnsParticle=VirusCloud1, NumParticles=3, at its middle frame
        // (AnimClass::Middle 0x424F00): frame 17 of 35 after one initial update.
        tick(17);
        expect(gasCloudTrait.system.particles).toHaveLength(0);
        tick(1);
        expect(gasCloudTrait.system.particles).toHaveLength(3);
        expect(gasCloudTrait.system.particles.every((p: any) => p.tile === home)).toBe(true);
    });

    test('a kill by the cloud itself ([VirusGas], no attacking house) releases another cloud', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);
        const victim = infantryAt(tiles.get('4,4'));

        kill(game, 'VirusGas', victim, undefined);
        tick(18);

        expect(plays).toHaveLength(1);
        expect(plays[0][3]).toBeUndefined();
        expect(gasCloudTrait.system.particles).toHaveLength(3);
    });

    test('InfDeath 9 and 10 kills play nothing in the gas system', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);

        kill(game, 'Battering', infantryAt(tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });
        kill(game, 'Mutate', infantryAt(tiles.get('6,6')), { name: 'yuri', isCombatant: () => true });
        tick(61);

        expect(plays).toHaveLength(0);
        expect(gasCloudTrait.system.particles).toHaveLength(0);
    });
});

describe('AC-8 a NotHuman or paradropping Virus victim emits the single retail particle', () => {
    test('a NotHuman victim dies Die1 and emits exactly one VirusCloud1 particle, at once', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);
        const home = tiles.get('4,4');
        const dog = infantryAt(home);
        dog.rules.isHuman = false;

        kill(game, 'Virus', dog, { name: 'yuri', isCombatant: () => true });
        // :223-237 creates VIRUSD, spawns ONE particle of its SpawnsParticle
        // into the global system (ecx = dword_A8ED78, gamemd.exe.asm:498672) and
        // deletes the anim (vtable +0x20, push 1), so it never reaches its middle frame.
        tick(1);
        expect(gasCloudTrait.system.particles).toHaveLength(1);
        expect(gasCloudTrait.system.particles[0].tile).toBe(home);
        tick(60);
        expect(gasCloudTrait.system.particles).toHaveLength(1);
        expect(plays).toHaveLength(0);
        expect(getDeathSequence({ zone: ZoneType.Ground, rules: { isHuman: false }, art: { sequences: new Map([[SequenceType.Die1, {}], [SequenceType.Die2, {}]]) }, isCrashing: false }, dog.infDeathType)).toEqual([SequenceType.Die1]);
    });

    test('a man killed on the parachute emits exactly one particle and no VIRUSD', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);
        const falling = infantryAt(tiles.get('4,4'), { stance: StanceType.Paradrop });

        kill(game, 'Virus', falling, { name: 'yuri', isCombatant: () => true });
        tick(61);

        // :186-200, the Paradrop (33) arm: the same single particle.
        expect(gasCloudTrait.system.particles).toHaveLength(1);
        expect(plays).toHaveLength(0);
    });

    test('a JumpJet victim explodes and emits nothing', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const rocketeer = infantryAt(tiles.get('4,4'));
        rocketeer.rules.jumpJet = true;

        kill(game, 'Virus', rocketeer, { name: 'yuri', isCombatant: () => true });
        tick(61);

        // :178-183 runs before the Paradrop and NotHuman arms for every InfDeath.
        expect(rocketeer.infDeathType).toBe(InfDeathType.ExplodeAlt);
        expect(gasCloudTrait.system.particles).toHaveLength(0);
    });
});

describe('AC-9 a scheduled mutation holds the death cell until the Brute is placed', () => {
    test('the cell is reserved from the kill to the placement, then released', () => {
        const { game, tiles, spawned, reserved, tick } = world();
        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });

        // 0x517FA0.c:368 marks the cell; AnimClass_Update_0x423AC0.c:83-88 re-marks it each frame.
        expect(reserved.get('4,4')).toBe(1);
        tick(60);
        expect(reserved.get('4,4')).toBe(1);
        // :510 unmarks it just before the Brute is unlimboed.
        tick(1);
        expect(spawned).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });

    test('a blocked retry keeps the reservation; the landing releases it', () => {
        const { game, tiles, spawned, reserved, obstructed, tick } = world({ obstructed: ['4,4'] });
        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });

        tick(70);
        expect(spawned).toHaveLength(0);
        expect(reserved.get('4,4')).toBe(1);
        obstructed.delete('4,4');
        tick(1);
        expect(spawned).toHaveLength(1);
        expect(reserved.size).toBe(0);
    });

    test('a guarded death (Die2) reserves nothing', () => {
        const { game, tiles, reserved } = world({ buildings: ['4,4'] });
        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });

        expect(reserved.size).toBe(0);
    });

    // Retail 0x426270 writes the alt flags only for a raised-deck cell (flag 0x100), and a low
    // bridge is its cell's own ground (SPEC-BRDG-29), so a hold there goes on the ground layer.
    test('the hold is filed under the layer the man stands on: raised deck on the bridge layer, low bridge and under-deck on the ground', () => {
        const low = world({ bridges: { '4,4': 0 } });
        kill(low.game, 'Mutate', infantryAt(low.tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });
        expect([...low.reserved.keys()]).toEqual(['4,4']);

        const deck = world({ bridges: { '4,4': 4 } });
        kill(deck.game, 'Mutate', infantryAt(deck.tiles.get('4,4'), { onBridge: true, tileElevation: 4 }), { name: 'yuri', isCombatant: () => true });
        expect([...deck.reserved.keys()]).toEqual(['4,4@bridge']);

        const under = world({ bridges: { '4,4': 4 } });
        kill(under.game, 'Mutate', infantryAt(under.tiles.get('4,4')), { name: 'yuri', isCombatant: () => true });
        expect([...under.reserved.keys()]).toEqual(['4,4']);

        low.tick(61);
        expect(low.reserved.size).toBe(0);
    });

    test('Terrain: a hold on a low-bridge cell blocks a vehicle on the ground, the only layer there', () => {
        const noop = { subscribe: () => {} };
        const terrain = new Terrain(
            { forEach: () => {} } as any,
            'temperate' as any,
            { isWithinBounds: () => true, onLocalResize: noop } as any,
            { onChange: noop, getObjectsOnTile: () => [] } as any,
            { getLandRules: () => ({ getSpeedModifier: () => 1 }) } as any,
        );
        // A low bridge's cell as TileOccupation builds it: road, no bridge layer.
        const cell: any = { rx: 4, ry: 4, landType: LandType.Road, onBridgeLandType: undefined };
        terrain.reserveCell(cell, false);
        expect(terrain.getPassableSpeed(cell, SpeedType.Track, false, false)).toBe(0);
        expect(terrain.getPassableSpeed(cell, SpeedType.Track, false, true)).toBe(0);
    });

    test('Terrain: a reserved cell is impassable to a vehicle, open to infantry, and per layer', () => {
        const noop = { subscribe: () => {} };
        const terrain = new Terrain(
            { forEach: () => {} } as any,
            'temperate' as any,
            { isWithinBounds: () => true, onLocalResize: noop } as any,
            { onChange: noop, getObjectsOnTile: () => [] } as any,
            { getLandRules: () => ({ getSpeedModifier: () => 1 }) } as any,
        );
        const cell: any = { rx: 4, ry: 4, landType: LandType.Clear, onBridgeLandType: LandType.Road };
        const vehicle = (bridgeLevel: boolean) => terrain.getPassableSpeed(cell, SpeedType.Track, false, bridgeLevel);

        terrain.reserveCell(cell, false);
        terrain.reserveCell(cell, false);
        expect(vehicle(false)).toBe(0);
        expect(vehicle(true)).toBe(1);
        expect(terrain.getPassableSpeed(cell, SpeedType.Foot, true, false)).toBe(1);
        // Two mutations on one cell: the first landing does not free the second hold.
        terrain.releaseCell(cell, false);
        expect(vehicle(false)).toBe(0);
        terrain.releaseCell(cell, false);
        expect(vehicle(false)).toBe(1);
    });
});

describe('AC-10 a mutation records the killer house for the GENDEATH remap', () => {
    test('arm 9 stores the house; arm 8 stores none', () => {
        const { game, tiles } = world();
        const killer = { name: 'yuri', isCombatant: () => true };
        const mutated = infantryAt(tiles.get('4,4'));
        const virused = infantryAt(tiles.get('6,6'));

        kill(game, 'Mutate', mutated, killer);
        kill(game, 'Virus', virused, killer);

        // 0x517FA0.c:352-363 sets LightConvert from the house colour scheme
        // on the GENDEATH anim only; :293-301 (VIRUSD) sets the owner alone.
        expect(mutated.deathAnimRemapHouse).toBe(killer);
        expect(virused.deathAnimRemapHouse).toBeUndefined();
    });
});

// Task yr-ai-house-reflexes (SPEC-INFD-17): AnimClass_Update_0x423AC0.c:557-559
// queues Mission::Hunt on the product WHEN its owner, after the Civilian
// fallback, is not HouseClass+0x1EC IsHumanPlayer.
describe('SPEC-INFD-17 a MakeInfantry product of a house that is not human hunts', () => {
    const liveTasks = (unit: any) => unit.unitOrderTrait.getTasks().filter((task: any) => !task.isCancelling());

    test('AC-15 a Brute made for an AI house holds one HuntTask', () => {
        const { game, tiles, spawned, tick } = world();
        const ai = { name: 'yuri', isAi: true, isNeutral: false, isCombatant: () => true };

        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), ai);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.owner).toBe(ai);
        const live = liveTasks(spawned[0].obj);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });

    test('AC-16 a Brute made for a human house holds no task', () => {
        const { game, tiles, spawned, tick } = world();
        const human = { name: 'player', isAi: false, isNeutral: false, isCombatant: () => true };

        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), human);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(liveTasks(spawned[0].obj)).toHaveLength(0);
    });

    test('AC-17 a Brute that falls back to the Civilian house holds one HuntTask', () => {
        const { game, tiles, spawned, civilian, tick } = world();

        kill(game, 'Mutate', infantryAt(tiles.get('4,4')), undefined);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.owner).toBe(civilian);
        const live = liveTasks(spawned[0].obj);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-11 the animation duration truncates 900/Rate to whole ticks per frame', () => {
    const anim = (rate?: number) => ({ art: { getNumber: (key: string, fallback: number) => (key === 'Rate' && rate !== undefined ? rate : fallback) } });
    test('Rate=375 (WCCLOUD1-3) is 2 ticks a frame, Rate=500 is 1, no Rate is 1', () => {
        // AnimTypeClass::LoadFromINI 0x427D00: `mov eax, 384h; cdq; idiv ecx` (SPEC-AFC-1).
        expect(getAnimDurationTicks(anim(375))).toBe(120);
        expect(getAnimDurationTicks(anim(500))).toBe(60);
        expect(getAnimDurationTicks(anim(350))).toBe(120);
        expect(getAnimDurationTicks(anim())).toBe(60);
    });
});

describe('SPEC-INFD-13 a man killed on the parachute explodes (retail 0x517FA0.c:184-202)', () => {
    const yuri = { name: 'yuri', isCombatant: () => true };

    test.each(['GunWH', 'BoomWH', 'Mutate'])('an InfDeath=%s warhead leaves ExplodeAlt on a paradropper', (wh) => {
        const { game, tiles } = world();
        const falling = infantryAt(tiles.get('4,4'), { stance: StanceType.Paradrop });
        kill(game, wh, falling, yuri);
        expect(falling.infDeathType).toBe(InfDeathType.ExplodeAlt);
    });

    test('InfDeath=8 emits one particle, no VIRUSD, and ExplodeAlt', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const plays = recordPlays(gasCloudTrait);
        const falling = infantryAt(tiles.get('4,4'), { stance: StanceType.Paradrop });
        kill(game, 'Virus', falling, yuri);
        tick(61);
        expect(falling.infDeathType).toBe(InfDeathType.ExplodeAlt);
        expect(gasCloudTrait.system.particles).toHaveLength(1);
        expect(plays).toHaveLength(0);
    });

    test('a JumpJet paradropper emits no particle', () => {
        const { game, tiles, gasCloudTrait, tick } = world();
        const falling = infantryAt(tiles.get('4,4'), { stance: StanceType.Paradrop });
        falling.rules.jumpJet = true;
        kill(game, 'Virus', falling, yuri);
        tick(61);
        expect(falling.infDeathType).toBe(InfDeathType.ExplodeAlt);
        expect(gasCloudTrait.system.particles).toHaveLength(0);
    });

    test('a grounded man keeps the warhead death type', () => {
        const { game, tiles } = world();
        const walker = infantryAt(tiles.get('4,4'));
        kill(game, 'BoomWH', walker, yuri);
        expect(walker.infDeathType).toBe(InfDeathType.Explode);
    });

    test('a human in the Paradrop stance gets no death sequence', () => {
        const art = { sequences: new Map([[SequenceType.Tumble, {}], [SequenceType.Die1, {}], [SequenceType.Die2, {}]]) };
        const unit = { zone: ZoneType.Air, rules: { isHuman: true }, art, isCrashing: false };
        expect(getDeathSequence(unit, InfDeathType.ExplodeAlt, StanceType.Paradrop)).toBeUndefined();
        expect(getDeathSequence(unit, InfDeathType.ExplodeAlt)).toEqual([SequenceType.Tumble]);
    });
});
