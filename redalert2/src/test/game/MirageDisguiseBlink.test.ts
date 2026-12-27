import { describe, expect, test } from 'bun:test';
// Weapon sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { DisguiseTrait } from '@/game/gameobject/trait/DisguiseTrait';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { WeaponRules } from '@/game/rules/WeaponRules';

// Task yr-disguise-infiltration-retail, yr-port row 5.5n: the Mirage Tank fake-blink.
// Retail UnitClass::Fire 0x741340 starts DisguiseBlinkTimer (+0x1EC) for
// Weapon+0x13C DisguiseFakeBlinkTime frames once the bullet is out, for a type
// with DisguiseWhenStill (+0xD32), and does not clear the disguise
// (gamemd.exe.asm:1432622-1432637). EvaluateTarget refuses a disguised target
// while that timer is idle; while it runs, a human-controlled scanner refuses
// and any other scanner accepts when Random::Range(0,99) <=
// DisabledDisguiseDetectionPercent[house difficulty] (asm:1312616-1312656).
// ReceiveDamage clears the disguise and holds it off 2 x damage frames
// (asm:1328117-1328148); movement only clears it (asm:1441028-1441038).

const SHOT_TICK = 300;
const BLINK = 15; // [MirageGun] DisguiseFakeBlinkTime
const ROF = 30;
const INFANTRY_BLINK = 45; // a value no 5.5n timer equals, so a leftover read shows

function mirageWorld() {
    const tree = { name: 'TREE01', type: ObjectType.Terrain };
    const context: any = {
        currentTick: 0,
        map: { tiles: { getByMapCoords: (x: number, y: number) => ({ x, y }) },
            tileOccupation: { getGroundObjectsOnTile: () => [] } },
        alliances: { areAllied: (_: any, other: any) => other.allied },
        rules: {
            general: { infantryBlinkDisguiseTime: INFANTRY_BLINK, defaultMirageDisguises: ['TREE01'] },
            getObject: (name: string) => (name === 'TREE01' ? tree : { name, type: ObjectType.Terrain }),
        },
        events: { dispatch() { } },
        generateRandomInt: () => 0,
    };
    const disguiseTrait = new DisguiseTrait();
    const mirage: any = {
        id: 1, name: 'MGTK', tile: { rx: 4, ry: 4 }, onBridge: false,
        owner: { firepowerMultiplier: 1, removeOwnedObject() { } },
        isDestroyed: false,
        lastFireTick: -100,
        rules: { name: 'MGTK', burst: 1, distributedFire: false, radialFireSegments: 0, disguiseWhenStill: true, permaDisguise: false },
        art: { turretOffset: 0 },
        direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(1000, 0, 1000), tileElevation: 0, getMapPosition: () => ({ x: 1000, y: 1000 }) },
        isUnit: () => true, isVehicle: () => true, isAircraft: () => false, isInfantry: () => false, isBuilding: () => false, isTechno: () => true,
        getFoundationCenterOffset: () => ({ x: 0, y: 0 }),
        attackTrait: { attackState: AttackState.Idle },
        moveTrait: { moveState: MoveState.Idle },
        healthTrait: { getHitPoints: () => 200 },
        disguiseTrait,
    };
    const tick = () => {
        disguiseTrait[NotifyTick.onTick](mirage, context);
    };
    return { context, mirage, disguiseTrait, tick };
}

function mirageGun(mirage: any, fakeBlinkTime = BLINK) {
    const rules: any = { name: 'MirageGun', damage: 50, rof: ROF, range: 6, burst: 1, disguiseFakeBlinkTime: fakeBlinkTime };
    return new Weapon(WeaponType.Primary, mirage, rules, { rules: {} } as any, { name: 'Invisible' } as any, new FlhCoords([0, 0, 0]), {} as any);
}

function fireAt(world: ReturnType<typeof mirageWorld>, weapon: Weapon) {
    const fakeProjectile = {
        isAircraft: () => false, tileElevation: 0,
        position: {
            tile: { rx: 5, ry: 4 }, tileElevation: 0, worldPosition: new Vector3(1000, 0, 1000),
            moveToLeptons() { }, moveByLeptons() { }, moveByLeptons3() { },
        },
    };
    const engine: any = {
        get currentTick() { return world.context.currentTick; },
        events: { dispatch() { } },
        map: { isWithinHardBounds: () => true },
        createProjectile: () => fakeProjectile,
        spawnObject() { },
        generateRandomInt: (min: number) => min,
        mapShroudTrait: { getPlayerShroud: () => undefined },
        rules: { combatDamage: { incoming: 0 }, audioVisual: { gravity: 6 } },
    };
    const target: any = { obj: { id: 2, isTechno: () => false, owner: {} }, tile: { rx: 5, ry: 4 }, getWorldCoords: () => new Vector3(0, 0, 0) };
    weapon.fire(target, engine);
}

/** Idle ticks until the trait re-disguises; the tree is then on. */
function settleDisguised(world: ReturnType<typeof mirageWorld>) {
    for (let i = 0; i < 3 && !world.disguiseTrait.isDisguised(); i++) {
        world.tick();
        world.context.currentTick++;
    }
    expect(world.disguiseTrait.isDisguised()).toBe(true);
}

describe('5.5n AC-1: a DisguiseWhenStill vehicle fake-blinks for DisguiseFakeBlinkTime ticks after a shot', () => {
    test('5.5n AC-1 MirageGun T=15: blinking on shot..shot+14, not on shot+15', () => {
        const w = mirageWorld();
        w.context.currentTick = SHOT_TICK;
        fireAt(w, mirageGun(w.mirage));
        const blinking: number[] = [];
        // Retail's CDTimer has no lower bound (frames never run backwards), so the
        // probe starts at the shot.
        for (let t = SHOT_TICK; t <= SHOT_TICK + BLINK + 2; t++) {
            if (w.disguiseTrait.isFakeBlinking(t)) {
                blinking.push(t);
            }
        }
        expect(blinking).toEqual(Array.from({ length: BLINK }, (_, i) => SHOT_TICK + i));
    });
    test('5.5n AC-1 control: a vehicle without DisguiseWhenStill starts no blink', () => {
        const w = mirageWorld();
        w.mirage.rules.disguiseWhenStill = false;
        w.context.currentTick = SHOT_TICK;
        fireAt(w, mirageGun(w.mirage));
        expect(w.disguiseTrait.isFakeBlinking(SHOT_TICK)).toBe(false);
    });
    test('5.5n AC-1 control: a fresh trait is not blinking', () => {
        expect(new DisguiseTrait().isFakeBlinking(0)).toBe(false);
    });
});

describe('5.5n AC-2: firing keeps the disguise', () => {
    test('5.5n AC-2 the Mirage stays disguised as the same tree on every tick of one ROF period', () => {
        const w = mirageWorld();
        w.context.currentTick = SHOT_TICK - 5;
        settleDisguised(w);
        const before = w.disguiseTrait.getDisguise()?.rules.name;
        expect(before).toBe('TREE01');
        w.context.currentTick = SHOT_TICK;
        const weapon = mirageGun(w.mirage);
        const seen: Array<{ tick: number; disguised: boolean; as?: string }> = [];
        for (let t = SHOT_TICK; t < SHOT_TICK + ROF; t++) {
            w.context.currentTick = t;
            if (t === SHOT_TICK) {
                fireAt(w, weapon);
                w.mirage.attackTrait.attackState = AttackState.JustFired;
            }
            else {
                w.mirage.attackTrait.attackState = AttackState.Firing;
            }
            w.tick();
            seen.push({ tick: t, disguised: w.disguiseTrait.isDisguised(), as: w.disguiseTrait.getDisguise()?.rules.name });
        }
        expect(seen.filter((s) => !s.disguised || s.as !== before)).toEqual([]);
    });
});

describe('5.5n AC-3: damage holds the disguise off 2 x damage ticks', () => {
    // 5.5n R1-1: retail InfantryBlinkTimer is a CDTimer, so the hold-off ends on the first
    // frame with Frame - start >= time (asm:1441340-1441351): re-disguise at S + 2D whether
    // the hit lands before or after the unit's own tick of frame S.
    const DAMAGE = 40;
    const HIT_TICK = 500;
    function firstRedisguiseTick(hitAfterOwnTick: boolean): number {
        const w = mirageWorld();
        w.context.currentTick = HIT_TICK - 5;
        settleDisguised(w);
        while (w.context.currentTick < HIT_TICK) {
            w.tick();
            w.context.currentTick++;
        }
        if (hitAfterOwnTick) {
            w.tick();
        }
        w.disguiseTrait[NotifyDamage.onDamage](w.mirage, w.context, DAMAGE, undefined);
        expect(w.disguiseTrait.isDisguised()).toBe(false);
        if (!hitAfterOwnTick) {
            w.tick();
        }
        for (let t = HIT_TICK + 1; t <= HIT_TICK + 200; t++) {
            w.context.currentTick = t;
            w.tick();
            if (w.disguiseTrait.isDisguised()) {
                return t;
            }
        }
        return -1;
    }
    test('5.5n R1-1 AC-3 damage 40 after the unit\'s own tick of S: re-disguised at S + 80', () => {
        expect(firstRedisguiseTick(true)).toBe(HIT_TICK + 2 * DAMAGE);
    });
    test('5.5n R1-1 AC-3 damage 40 before the unit\'s own tick of S: re-disguised at S + 80', () => {
        expect(firstRedisguiseTick(false)).toBe(HIT_TICK + 2 * DAMAGE);
    });
});

describe('5.5n AC-4: movement drops the disguise with no hold-off', () => {
    test('5.5n AC-4 the first idle tick after a move re-disguises', () => {
        const w = mirageWorld();
        settleDisguised(w);
        w.mirage.moveTrait.moveState = MoveState.Moving;
        w.tick();
        expect(w.disguiseTrait.isDisguised()).toBe(false);
        w.mirage.moveTrait.moveState = MoveState.Idle;
        w.tick();
        expect(w.disguiseTrait.isDisguised()).toBe(true);
    });
});

// The scan's call: selectWeaponFromList(e, d, tile, weapons, game, false, true, true)
// reaches canAttackThroughDisguise(e, t, t.disguiseTrait, game, false, true, true).
function scanWorld(opts: { blinking: boolean; isAi: boolean; isNeutral?: boolean; roll?: number; difficultyIndex?: number; detectDisguise?: boolean }) {
    const rolls: Array<[number, number]> = [];
    const game: any = {
        currentTick: SHOT_TICK + 5,
        isCampaign: false,
        rules: { general: { disabledDisguiseDetectionPercent: [15, 5, 2] } },
        areFriendly: () => false,
        alliances: { areAllied: () => false },
        generateRandomInt: (min: number, max: number) => {
            rolls.push([min, max]);
            return opts.roll ?? 0;
        },
    };
    const disguiseTrait = new DisguiseTrait();
    disguiseTrait.disguiseAs({ rules: { name: 'TREE01', type: ObjectType.Terrain }, owner: undefined }, {}, { ...game, events: { dispatch() { } } });
    if (opts.blinking) {
        disguiseTrait.startFakeBlink(BLINK, SHOT_TICK);
    }
    const attacker: any = {
        owner: { isAi: opts.isAi, isNeutral: !!opts.isNeutral, isInPlayerControl: false, difficultyIndex: opts.difficultyIndex ?? 1, sharedDetectDisguiseTrait: { has: () => false } },
        rules: { detectDisguise: !!opts.detectDisguise },
    };
    const target: any = { moveTrait: { isIdle: () => true }, disguiseTrait };
    const trait = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);
    const scan = () => trait.canAttackThroughDisguise(attacker, target, disguiseTrait, game, false, true, true);
    const order = () => trait.canAttackThroughDisguise(attacker, target, disguiseTrait, game, false, false, false);
    return { scan, order, rolls };
}

describe('5.5n AC-5: an AI scanner rolls against DisabledDisguiseDetectionPercent while the Mirage blinks', () => {
    test('5.5n AC-5 medium (index 1, 5%): roll 5 accepts, with one generateRandomInt(0,99)', () => {
        const w = scanWorld({ blinking: true, isAi: true, roll: 5 });
        expect(w.scan()).toBe(true);
        expect(w.rolls).toEqual([[0, 99]]);
    });
    test('5.5n AC-5 medium (index 1, 5%): roll 6 refuses', () => {
        const w = scanWorld({ blinking: true, isAi: true, roll: 6 });
        expect(w.scan()).toBe(false);
        expect(w.rolls).toEqual([[0, 99]]);
    });
    test('5.5n AC-5 hard (index 0, 15%): roll 15 accepts, 16 refuses', () => {
        expect(scanWorld({ blinking: true, isAi: true, roll: 15, difficultyIndex: 0 }).scan()).toBe(true);
        expect(scanWorld({ blinking: true, isAi: true, roll: 16, difficultyIndex: 0 }).scan()).toBe(false);
    });
    test('5.5n AC-5 a neutral house is not human-controlled, so it rolls', () => {
        const w = scanWorld({ blinking: true, isAi: false, isNeutral: true, roll: 0 });
        expect(w.scan()).toBe(true);
        expect(w.rolls).toEqual([[0, 99]]);
    });
    test('5.5n AC-5 an order (not the scan) does not roll', () => {
        const w = scanWorld({ blinking: true, isAi: true, roll: 0 });
        expect(w.order()).toBe(false);
        expect(w.rolls).toEqual([]);
    });
});

describe('5.5n AC-6: a human scanner never rolls', () => {
    test('5.5n AC-6 human house refuses the blinking Mirage with no RNG call', () => {
        const w = scanWorld({ blinking: true, isAi: false, roll: 0 });
        expect(w.scan()).toBe(false);
        expect(w.rolls).toEqual([]);
    });
});

describe('5.5n AC-7: no blink, no roll', () => {
    test('5.5n AC-7 an AI scanner refuses a still Mirage with no RNG call', () => {
        const w = scanWorld({ blinking: false, isAi: true, roll: 0 });
        expect(w.scan()).toBe(false);
        expect(w.rolls).toEqual([]);
    });
});

describe('5.5n R1-2: a DetectDisguise scanner skips the disguise block', () => {
    // EvaluateTarget asm:1312623-1312628: GetTechnoType()+0xD31 DetectDisguise set jumps to
    // loc_6F8551 before the timer test and the roll, so the target is accepted with no draw.
    test('5.5n R1-2 an AI DetectDisguise scanner accepts the blinking Mirage with no RNG call', () => {
        const w = scanWorld({ blinking: true, isAi: true, roll: 99, detectDisguise: true });
        expect(w.scan()).toBe(true);
        expect(w.rolls).toEqual([]);
    });
    test('5.5n R1-2 an AI DetectDisguise scanner accepts the still Mirage with no RNG call', () => {
        const w = scanWorld({ blinking: false, isAi: true, roll: 99, detectDisguise: true });
        expect(w.scan()).toBe(true);
        expect(w.rolls).toEqual([]);
    });
    test('5.5n R1-2 a human DetectDisguise scanner accepts it too', () => {
        const w = scanWorld({ blinking: false, isAi: false, detectDisguise: true });
        expect(w.scan()).toBe(true);
        expect(w.rolls).toEqual([]);
    });
});

describe('5.5n AC-8: the rules parse the two keys', () => {
    const ini = new IniFile([
        '[General]',
        'DisabledDisguiseDetectionPercent=15,5,2',
        // The keys readIni throws without.
        'ParadropPlane=PDPLANE',
        'PrerequisitePower=GAPOWR',
        'PrerequisiteFactory=GAWEAP',
        'PrerequisiteBarracks=GAPILE',
        'PrerequisiteRadar=GAAIRC',
        'PrerequisiteTech=GATECH',
        'PrerequisiteProc=GAREFN',
        '[MirageGun]',
        'DisguiseFakeBlinkTime=15',
        '[MirageGunE]',
        'DisguiseFakeBlinkTime=5',
        '[105mm]',
        'Damage=65',
        '',
    ].join('\n'));
    test('5.5n AC-8 DisabledDisguiseDetectionPercent is an int list', () => {
        const general = new GeneralRules();
        general.readIni(ini.getSection('General') as any);
        expect(general.disabledDisguiseDetectionPercent).toEqual([15, 5, 2]);
    });
    test('5.5n AC-8 DisguiseFakeBlinkTime per weapon, 0 when absent', () => {
        expect(new WeaponRules(ini.getSection('MirageGun') as any).disguiseFakeBlinkTime).toBe(15);
        expect(new WeaponRules(ini.getSection('MirageGunE') as any).disguiseFakeBlinkTime).toBe(5);
        expect(new WeaponRules(ini.getSection('105mm') as any).disguiseFakeBlinkTime).toBe(0);
    });
});

test('9.13 AC-10 a hit leaves the Spy disguised', () => {
    const { mirage, context, disguiseTrait } = mirageWorld();
    mirage.rules.permaDisguise = true;
    disguiseTrait.disguiseAs({ rules: { name: 'E2' }, owner: {} }, mirage, context);
    disguiseTrait[NotifyDamage.onDamage](mirage, context, 5);
    expect(disguiseTrait.isDisguised()).toBe(true);
});

test('9.13 AC-11, 9.13 AC-12 and 9.13 AC-13 only the first infantry on the same layer holds off disguise', () => {
    const { mirage, context, disguiseTrait, tick } = mirageWorld();
    const enemy = { isInfantry: () => true, owner: {}, onBridge: false };
    const cell: any[] = [{ isInfantry: () => false }, { ...enemy, onBridge: true },
        { ...enemy, owner: { allied: true } }, enemy];
    context.map.tileOccupation.getGroundObjectsOnTile = (tile: any) => tile.x === 3 && tile.y === 3 ? cell : [];
    tick();
    context.currentTick = 7;
    tick();
    expect(disguiseTrait.isDisguised()).toBe(true);
    cell.splice(2, 1);
    context.currentTick = 8;
    tick();
    expect(disguiseTrait.isDisguised()).toBe(true);
    context.currentTick = 9;
    tick();
    expect(disguiseTrait.isDisguised()).toBe(false);
    context.currentTick = 10;
    tick();
    cell.pop();
    context.currentTick += INFANTRY_BLINK - 1;
    tick();
    expect(disguiseTrait.isDisguised()).toBe(false);
    context.currentTick++;
    tick();
    expect(disguiseTrait.isDisguised()).toBe(true);
});
