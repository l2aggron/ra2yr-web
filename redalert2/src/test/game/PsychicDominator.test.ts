import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { IniFile } from '@/data/IniFile';
import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { ArmorType } from '@/game/type/ArmorType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { EventType } from '@/game/event/EventType';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { PsychicDominatorEffect } from '@/game/superweapon/PsychicDominatorEffect';
import { AnimFrameClock } from '@/game/art/animDuration';

// Task yr-psychic-dominator-timeline: retail PsychicDominatorClass (0x53B080)
// fires when DominatorFirstAnim reaches DominatorFireAtPercentage of its frames,
// then rides DominatorSecondAnim to its end. The blast is [DominatorWH]
// (CellSpread=7) and the capture sweep is DominatorCaptureRange (clamped to 10);
// captured units get no blast shield - Verses keeps the warhead off them.

const noTraits = { filter: () => [] };
const MAP = 41;
const CENTER = 20;

// Retail rulesmd.ini [DominatorWH]: only building armours (Concrete/Special_1)
// take the blast in full, Special_2 6%; every unit armour 0%.
const WARHEAD_INI = `[DominatorWH]
CellSpread=7
PercentAtMax=.2
Verses=0%,0%,0%,0%,0%,0%,0%,0%,100%,100%,6%
`;

// The [General] keys GeneralRules refuses to default, plus the Dominator block.
const GENERAL_INI = `[General]
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR
PrerequisiteFactory=GAWEAP
PrerequisiteBarracks=GAPILE
PrerequisiteRadar=GAAIRC
PrerequisiteTech=GATECH
PrerequisiteProc=GAREFN
DominatorFirstAnim=PDFXCLD
DominatorSecondAnim=PDFXLOC
DominatorFireAtPercentage=20
DominatorWarhead=DominatorWH
DominatorDamage=1000
DominatorCaptureRange=1
`;

type ArtKeys = Record<string, Record<string, number>>;

interface WorldOpts {
    general?: Partial<Record<string, string | number>>;
    art?: ArtKeys;
}

function world(opts: WorldOpts = {}) {
    const tiles: any[][] = [];
    for (let rx = 0; rx < MAP; rx++) {
        tiles[rx] = [];
        for (let ry = 0; ry < MAP; ry++) {
            tiles[rx][ry] = { rx, ry, z: 0, dx: rx, dy: rx + ry, terrainType: TerrainType.Clear, landType: LandType.Clear, rampType: 0 };
        }
    }
    const tileAt = (dx: number, dy = 0) => tiles[CENTER + dx][CENTER + dy];
    const center = tileAt(0);
    const objects: any[] = [];
    const events: any[] = [];
    const ownerChanges: Array<[any, any]> = [];
    const warheadIni = new IniFile(WARHEAD_INI);
    const artKeys: ArtKeys = opts.art ?? { PDFXCLD: { End: 49 } };
    const onTile = (tile: any) => objects.filter((o) => o.tile === tile);
    const game: any = {
        currentTick: 0,
        traits: { ...noTraits, get: () => ({ addSuperweaponActivatedEvent: () => undefined }) },
        rules: {
            // Only the pre-task code read [General] through rules.ini; kept so its RED run is behavioural.
            ini: new IniFile(GENERAL_INI),
            general: {
                dominatorWarhead: 'DominatorWH', dominatorDamage: 1000, dominatorCaptureRange: 1,
                dominatorFirstAnim: 'PDFXCLD', dominatorSecondAnim: 'PDFXLOC', dominatorFireAtPercentage: 20,
                ...opts.general,
            },
            audioVisual: { weaponNullifyAnim: 'IRONFX' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], mindControlAttackLineFrames: 0 },
            animationNames: new Set<string>(),
            getWarhead: (name: string) => new WarheadRules(warheadIni.getSection(name)),
        },
        art: {
            hasObject: () => false,
            getAnimation: (name: string) => ({
                imageName: name,
                art: { getNumber: (key: string, fallback: number) => artKeys[name]?.[key] ?? fallback },
            }),
        },
        map: {
            tileOccupation: { getBridgeOnTile: () => undefined, getObjectsOnTile: onTile },
            tiles: { getByMapCoords: (x: number, y: number) => tiles[x]?.[y], getNeighbourTile: () => undefined },
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: onTile,
            getGroundObjectsOnTile: onTile,
            getTileZone: () => ZoneType.Ground,
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        events: { dispatch: (event: any) => events.push(event) },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        changeObjectOwner: (obj: any, owner: any) => { ownerChanges.push([obj, owner]); obj.owner = owner; },
        destroyObject: () => undefined,
        generateRandomInt: (min: number) => min,
        generateRandom: () => 0,
    };
    const yuri: any = { name: 'Yuri', isAi: false, isCombatant: () => true };
    const allies: any = { name: 'Allies', isAi: false, isCombatant: () => true };
    const effect = new PsychicDominatorEffect(undefined, yuri, center);
    /** onStart + onTick until the effect reports finished; returns the count of onTick calls. */
    const run = (max = 500) => {
        effect.onStart(game);
        for (let i = 1; i <= max; i++) {
            game.currentTick++;
            if (effect.onTick(game)) return i;
        }
        throw new Error('effect never finished');
    };
    const anims = () => events.filter((e) => e.type === EventType.TriggerAnim).map((e) => e.name);
    const detonations = () => events.filter((e) => e.type === EventType.WarheadDetonate);
    /** Number of onTick calls until the blast lands (second anim / detonation). */
    const ticksUntilFire = () => {
        effect.onStart(game);
        for (let i = 1; i <= 500; i++) {
            const done = effect.onTick(game);
            if (anims().includes('PDFXLOC') || detonations().length) {
                expect(detonations()).toHaveLength(1);
                expect(anims()[anims().length - 1]).toBe('PDFXLOC');
                return i;
            }
            if (done) throw new Error('finished without firing');
        }
        throw new Error('never fired');
    };
    return { game, effect, events, objects, ownerChanges, tileAt, center, yuri, allies, run, anims, detonations, ticksUntilFire };
}

/** A ground vehicle fake: the Warhead sweep skips it (no healthTrait), the capture sweep sees it. */
function unit(name: string, tile: any, owner: any, extra: any = {}) {
    const setActiveFor: any[] = [];
    const u: any = {
        name, tile, owner, zone: ZoneType.Ground, traits: noTraits,
        isSpawned: true, isDisposed: false, isDestroyed: false, isCrashing: false,
        isUnit: () => true, isBuilding: () => false, isTechno: () => true, isVehicle: () => true,
        isInfantry: () => false, isAircraft: () => false, isOverlay: () => false, isTerrain: () => false,
        moveTrait: { reservedPathNodes: [] },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false, setActiveFor: (...args: any[]) => setActiveFor.push(args) },
        unitOrderTrait: { hasTasks: () => false, addTask: () => undefined },
        rules: { immuneToPsionics: false, balloonHover: false, armor: ArmorType.Heavy, typeImmune: false },
        setActiveFor,
        ...extra,
    };
    // ObjectFactory.ts:193 - an ImmuneToPsionics object gets no MindControllableTrait at all.
    if (!u.rules.immuneToPsionics) u.mindControllableTrait = new MindControllableTrait(u);
    return u;
}

/** A concrete building fake reaching just far enough for Warhead.detonate to hit it. */
function building(tile: any, owner: any) {
    const hits: number[] = [];
    const b: any = {
        name: 'GAPOWR', tile, owner, traits: noTraits, crateBonuses: { armor: 1 },
        isSpawned: true, isDisposed: false, isDestroyed: false, isCrashing: false,
        isUnit: () => false, isBuilding: () => true, isTechno: () => true, isVehicle: () => false,
        isInfantry: () => false, isAircraft: () => false, isOverlay: () => false, isTerrain: () => false,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        healthTrait: { health: 100, getHitPoints: () => 1000, inflictDamage: (n: number) => { hits.push(n); } },
        onAttack: () => undefined,
        rules: { armor: ArmorType.Concrete, immune: false, invisibleInGame: false, warpable: true, typeImmune: false, wall: false, fraidycat: false, insignificant: false, immuneToPsionics: true },
        hits,
    };
    return b;
}

describe('AC-1 rules parse', () => {
    test('AC-1 [General] Dominator* keys and [CombatDamage] PermaControlledAnimationType', () => {
        const general: any = new GeneralRules();
        general.readIni(new IniFile(GENERAL_INI).getSection('General') as any);
        expect(general.dominatorFirstAnim).toBe('PDFXCLD');
        expect(general.dominatorSecondAnim).toBe('PDFXLOC');
        expect(general.dominatorFireAtPercentage).toBe(20);
        expect(general.dominatorWarhead).toBe('DominatorWH');
        expect(general.dominatorDamage).toBe(1000);
        expect(general.dominatorCaptureRange).toBe(1);
        const cd = new CombatDamageRules().readIni(new IniFile('[CombatDamage]\nPermaControlledAnimationType=MINDANIMR\n').getSection('CombatDamage') as any);
        expect(cd.permaControlledAnimationType).toBe('MINDANIMR');
    });
});

describe('AC-2 fire timing follows DominatorFirstAnim', () => {
    test('AC-2 20% of 50 frames at 1 frame/tick fires on the 10th tick, not the 45th', () => {
        const w = world();
        const fired = w.ticksUntilFire();
        expect(fired).not.toBe(45);
        expect(fired).toBe(10);
    });
    test('AC-2 50% of 50 frames fires on the 25th tick', () => {
        const w = world({ general: { dominatorFireAtPercentage: 50 } });
        expect(w.ticksUntilFire()).toBe(25);
    });
    test('AC-2 Rate=300 (3 ticks per frame) fires on the 30th tick', () => {
        const w = world({ art: { PDFXCLD: { End: 49, Rate: 300 } } });
        expect(w.ticksUntilFire()).toBe(30);
    });
    test('AC-2 missing DominatorSecondAnim: nothing dispatched, first tick ends the effect', () => {
        const w = world({ general: { dominatorSecondAnim: '' } });
        w.effect.onStart(w.game);
        expect(w.events).toHaveLength(0);
        expect(w.effect.onTick(w.game)).toBe(true);
        expect(w.detonations()).toHaveLength(0);
        expect(w.anims()).toHaveLength(0);
    });
});

describe('AC-2 the effect always terminates', () => {
    test('AC-2 DominatorFireAtPercentage=150 fires when the 50-frame first anim runs out (50th tick)', () => {
        const w = world({ general: { dominatorFireAtPercentage: 150 } });
        expect(w.ticksUntilFire()).toBe(50);
    });
    test('PDFXLOC without End finishes on frame 20 of 21 at Rate=300', () => {
        const w = world({ art: { PDFXCLD: { End: 49 }, PDFXLOC: { Rate: 300 } } });
        expect(w.run(500)).toBe(10 + 20 * 3);
    });
    test('AC-2 Rate=0 falls back to the default rate: still fires and finishes', () => {
        const w = world({ art: { PDFXCLD: { End: 49, Rate: 0 }, PDFXLOC: { End: 49, Rate: 0 } } });
        const ticks = w.run(500);
        expect(w.detonations()).toHaveLength(1);
        expect(ticks).toBe(10 + 49);
    });
});

describe('AnimFrameClock frame count', () => {
    test('Start=10 with no End still counts the assumed 60 frames', () => {
        const clock = new AnimFrameClock({ art: { getNumber: (key: string, fallback: number) => (key === 'Start' ? 10 : fallback) } });
        expect(clock.frameCount).toBe(60);
    });
});

describe('AC-3 two radii: CellSpread blast vs DominatorCaptureRange capture', () => {
    test('AC-3 a building at 6 cells is damaged; a vehicle at 6 is not captured; one at 1 is', () => {
        const w = world();
        const b = building(w.tileAt(6), w.allies);
        const far = unit('FAR', w.tileAt(-6), w.allies);
        const near = unit('NEAR', w.tileAt(1), w.allies);
        w.objects.push(b, far, near);
        w.run();
        expect(w.detonations()).toHaveLength(1);
        // lerp(1000, 200, 6/7) floored - Concrete is 100% in [DominatorWH].
        expect(b.hits).toEqual([314]);
        expect(far.owner).toBe(w.allies);
        expect(far.mindControllableTrait.isPermanent()).toBe(false);
        expect(near.owner).toBe(w.yuri);
        expect(near.mindControllableTrait.isPermanent()).toBe(true);
        expect(w.ownerChanges).toEqual([[near, w.yuri]]);
    });
    test('AC-3 DominatorCaptureRange=50 sweeps at most 10 cells', () => {
        const w = world({ general: { dominatorCaptureRange: 50 } });
        const ten = unit('TEN', w.tileAt(10), w.allies);
        const eleven = unit('ELEVEN', w.tileAt(11), w.allies);
        w.objects.push(ten, eleven);
        w.run();
        expect(ten.owner).toBe(w.yuri);
        expect(ten.mindControllableTrait.isPermanent()).toBe(true);
        expect(eleven.owner).toBe(w.allies);
        expect(eleven.mindControllableTrait.isPermanent()).toBe(false);
    });
});

describe("AC-3 the capture footprint is retail's rounded CellSpread shape, not a square", () => {
    test('AC-3 range 2: the (+2,+2) corner is outside, (+2,+1) is inside', () => {
        const w = world({ general: { dominatorCaptureRange: 2 } });
        const corner = unit('CORNER', w.tileAt(2, 2), w.allies);
        const edge = unit('EDGE', w.tileAt(2, 1), w.allies);
        w.objects.push(corner, edge);
        w.run();
        expect(edge.owner).toBe(w.yuri);
        expect(corner.owner).toBe(w.allies);
        expect(corner.mindControllableTrait.isPermanent()).toBe(false);
    });
    test('AC-3 range 1 still captures all eight neighbours', () => {
        const w = world();
        const ring: any[] = [];
        for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) if (dx || dy) ring.push(unit(`R${dx}${dy}`, w.tileAt(dx, dy), w.allies));
        w.objects.push(...ring);
        w.run();
        for (const u of ring) expect(u.owner).toBe(w.yuri);
    });
});

describe('AC-4 what the capture sweep refuses', () => {
    const cases: Array<[string, (w: ReturnType<typeof world>) => any]> = [
        ['a building', (w) => building(w.tileAt(0), w.allies)],
        ['ImmuneToPsionics (no mindControllableTrait)', (w) => unit('IMM', w.tileAt(1), w.allies, { rules: { immuneToPsionics: true, balloonHover: false, armor: ArmorType.Heavy, typeImmune: false } })],
        ['an Iron-Curtained unit', (w) => unit('IC', w.tileAt(1), w.allies, { invulnerableTrait: { isActive: () => true, setActiveFor: () => undefined } })],
        ['BalloonHover', (w) => unit('HOVER', w.tileAt(1), w.allies, { rules: { immuneToPsionics: false, balloonHover: true, armor: ArmorType.Heavy, typeImmune: false } })],
        ['a unit in the air', (w) => unit('AIR', w.tileAt(1), w.allies, { zone: ZoneType.Air })],
    ];
    for (const [label, make] of cases) {
        test(`AC-4 ${label} stays with its owner`, () => {
            const w = world();
            const victim = make(w);
            w.objects.push(victim);
            w.run();
            expect(victim.owner).toBe(w.allies);
            expect(victim.mindControllableTrait?.isPermanent() ?? false).toBe(false);
            expect(w.ownerChanges).toHaveLength(0);
        });
    }
});

describe('AC-5 permanence', () => {
    test('AC-5 a mastermind link is severed, nothing new is linked, and the units outlive every controller', () => {
        const w = world();
        const soviets: any = { name: 'Soviets', isAi: false, isCombatant: () => true };
        const mastermind: any = { name: 'MIND', owner: soviets, isDestroyed: false, traits: noTraits, isVehicle: () => true };
        const controller = new MindControllerTrait(mastermind, 3, true);
        mastermind.mindControllerTrait = controller;
        const a = unit('A', w.tileAt(1), w.allies);
        const b = unit('B', w.tileAt(-1), w.allies);
        controller.control(a, w.game);
        expect(a.owner).toBe(soviets);
        expect(controller.getTargets()).toEqual([a]);
        w.objects.push(a, b);
        w.run();
        expect(controller.getTargets()).toEqual([]);
        for (const u of [a, b]) {
            expect(u.owner).toBe(w.yuri);
            expect(u.mindControllableTrait.isPermanent()).toBe(true);
            expect(u.mindControllableTrait.isActive()).toBe(false);
        }
        // Every controller dies: nothing reverts.
        controller.releaseAll(w.game);
        controller[NotifyUnspawn.onUnspawn](mastermind, w.game);
        for (const u of [a, b]) {
            expect(u.owner).toBe(w.yuri);
            expect(u.mindControllableTrait.isPermanent()).toBe(true);
        }
        expect(controller.getTargets()).toHaveLength(0);
    });
});

describe('AC-6 no blast shield', () => {
    test('AC-6 captured units are never made invulnerable and the source carries no BLAST_SHIELD', () => {
        const w = world();
        const near = unit('NEAR', w.tileAt(1), w.allies);
        const at = unit('AT', w.tileAt(0), w.allies);
        w.objects.push(near, at);
        w.run();
        expect(near.owner).toBe(w.yuri);
        expect(near.setActiveFor).toEqual([]);
        expect(at.setActiveFor).toEqual([]);
        const src = readFileSync(import.meta.dir + '/../../game/superweapon/PsychicDominatorEffect.ts', 'utf8');
        expect(/BLAST_SHIELD/.test(src)).toBe(false);
    });
});

test('IonBlast AC-1 fires once immediately before the second anim', () => {
    const w = world();
    w.run();
    const waves = w.events.filter(e => e.type === EventType.IonBlast);
    expect(waves).toHaveLength(1);
    expect(waves[0].tile).toBe(w.center);
    expect(w.events[w.events.indexOf(waves[0]) + 1]).toMatchObject({ type: EventType.TriggerAnim, name: 'PDFXLOC' });
});

test('IonBlast AC-6 rendering the event leaves the superweapon hash alone', async () => {
    const { SuperWeaponsTrait } = await import('@/game/trait/SuperWeaponsTrait');
    const { SuperWeaponFxHandler } = await import('@/engine/renderable/fx/handler/SuperWeaponFxHandler');
    const { GameEventBus } = await import('@/game/GameEventBus');
    const w = world();
    const state = new SuperWeaponsTrait();
    (state as any).addEffect(w.effect);
    const bus = new GameEventBus();
    const effects: any[] = [];
    w.game.events = bus;
    new SuperWeaponFxHandler(w.game, { addEffect: (fx: any) => effects.push(fx) } as any, {} as any).init();
    w.run();
    expect(effects).toHaveLength(1);
    const before = state.getHash();
    effects[0].create3DObject();
    effects[0].update(0);
    expect(state.getHash()).toBe(before);
    w.effect.status++;
    expect(state.getHash()).not.toBe(before);
});
