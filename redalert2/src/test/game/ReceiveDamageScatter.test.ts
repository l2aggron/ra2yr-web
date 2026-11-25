import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { scattersFromDamage } from '@/game/gameobject/unit/crush';
import { HealthLevel } from '@/game/gameobject/unit/HealthLevel';

// Task yr-receive-damage-scatter (yr-port 5.3z): the scatter step at the end of
// retail TechnoClass::ReceiveDamage 0x701900
// (out/TechnoClass_ReceiveDamage_0x701900.c:565-667, gamemd.exe.asm:
// 1329013-1329248). A Foot that survives a hit it does not answer, with no
// order, standing, and not an aircraft, steps aside: always for an AI or
// neutral house, for a human house only with SCATTER or [CombatDamage]
// PlayerScatter=yes. InfantryClass::Scatter 0x51D0D0 then keeps a human
// house's deployed infantryman in place. SPEC-CRUSH-41.

const RULES_INI = `
[GunWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1

[DiskWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
PenetratesBunker=yes
`;
const ini = new IniFile(RULES_INI);
const gun = () => new Warhead(new WarheadRules(ini.getSection('GunWH')) as any);
const disk = () => new Warhead(new WarheadRules(ini.getSection('DiskWH')) as any);

type Kind = 'infantry' | 'vehicle' | 'aircraft' | 'building';

interface VictimOpts {
    kind?: Kind;
    house?: 'ai' | 'human' | 'neutral';
    fraidycat?: boolean;
    scatterAbility?: boolean;
    moving?: boolean;
    hasTask?: boolean;
    answering?: boolean;
    stance?: StanceType;
    hitPoints?: number;
    invulnerable?: boolean;
    attackTrait?: any;
}

function victim(o: VictimOpts = {}) {
    const kind = o.kind ?? 'infantry';
    const tasks: any[] = o.hasTask ? [{ name: 'busy' }] : [];
    const obj: any = {
        rules: { fraidycat: !!o.fraidycat, insignificant: false },
        owner: {
            isAi: o.house === undefined || o.house === 'ai',
            isNeutral: o.house === 'neutral',
            isCombatant: () => o.house !== 'neutral',
        },
        stance: o.stance ?? StanceType.None,
        panicTrait: { frames: 0 },
        position: { worldPosition: { x: 10 * 256 + 128, y: 0, z: 10 * 256 + 128 } },
        invulnerableTrait: { isActive: () => !!o.invulnerable },
        moveTrait: { isIdle: () => !o.moving, isMoving: () => !!o.moving },
        unitOrderTrait: {
            tasks,
            getTasks: () => tasks,
            hasTasks: () => tasks.length > 0,
            isIdle: () => tasks.length === 0,
            addTask: (task: any) => tasks.push(task),
        },
        attackTrait: 'attackTrait' in o ? o.attackTrait : { isAnsweringHit: () => !!o.answering },
        veteranTrait: {
            hasVeteranAbility: (ability: VeteranAbility) => !!o.scatterAbility && ability === VeteranAbility.SCATTER,
        },
        isTechno: () => true,
        isUnit: () => kind !== 'building',
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isAircraft: () => kind === 'aircraft',
        isBuilding: () => kind === 'building',
        onAttack: () => undefined,
    };
    obj.healthTrait = {
        hitPoints: o.hitPoints ?? 100,
        health: 100,
        level: HealthLevel.Green,
        getHitPoints() { return this.hitPoints; },
        inflictDamage(amount: number, source: any, world: any) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = this.hitPoints;
            // HealthTrait notifies NotifyDamage traits inside inflictDamage,
            // which is where AttackTrait records its answer.
            if (amount > 0 && obj.attackTrait?.[NotifyDamage.onDamage]) {
                obj.attackTrait[NotifyDamage.onDamage](obj, world, amount, source);
            }
        },
    };
    return obj;
}

function world(playerScatter = false) {
    return {
        // Every mission states Scatter=yes, the [MissionControl] default.
        rules: { combatDamage: { playerScatter }, missionControl: () => ({ scatter: true }) },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
    };
}

// The attacker is not a techno here, so the hit adds no house anger (Warhead.addHitAnger);
// anger has its own tests in HouseAngerNodes.test.ts.
const attacker = { obj: { name: 'attacker', isTechno: () => false }, player: { name: 'p' }, weapon: { warhead: { rules: {} } } };

// A techno attacker 4 tiles due east of the victim (10, 10); the mock victim
// has no Strength, so the hit adds no house anger here either.
const technoAttacker = {
    obj: { name: 'attacker', isTechno: () => true, isDestroyed: false, owner: { name: 'p' }, position: { worldPosition: { x: 14 * 256 + 128, y: 0, z: 10 * 256 + 128 } } },
    player: { name: 'p' },
};

function hit(target: any, opts: { playerScatter?: boolean; damage?: number; weaponInfo?: any } = {}) {
    const weaponInfo = 'weaponInfo' in opts ? opts.weaponInfo : attacker;
    gun().inflictDamage(opts.damage ?? 10, target, weaponInfo as any, world(opts.playerScatter) as any);
}

const scatters = (target: any) => target.unitOrderTrait.tasks.filter((t: any) => t instanceof ScatterTask).length;

describe('the ReceiveDamage scatter step (SPEC-CRUSH-41)', () => {
    test('AC-1 an idle AI infantryman that survives an unanswered hit queues one ScatterTask', () => {
        const v = victim({ kind: 'infantry', house: 'ai' });
        hit(v);
        expect(scatters(v)).toBe(1);
    });

    test('AC-2 an idle AI vehicle that survives an unanswered hit queues one ScatterTask', () => {
        const v = victim({ kind: 'vehicle', house: 'ai' });
        hit(v);
        expect(scatters(v)).toBe(1);
    });

    test('AC-3 a hit that sets a retaliation target queues no ScatterTask', () => {
        const trait = new AttackTrait({} as any, {} as any);
        (trait as any).shouldRetaliate = () => true;
        const v = victim({ kind: 'vehicle', house: 'ai', attackTrait: trait });
        hit(v);
        expect(trait.isAnsweringHit()).toBe(true);
        expect(scatters(v)).toBe(0);
    });

    test('AC-3 control: the same AttackTrait with no answer lets the unit scatter', () => {
        const trait = new AttackTrait({} as any, {} as any);
        (trait as any).shouldRetaliate = () => false;
        const v = victim({ kind: 'vehicle', house: 'ai', attackTrait: trait });
        hit(v);
        expect(trait.isAnsweringHit()).toBe(false);
        expect(scatters(v)).toBe(1);
    });

    test('AC-4 an idle human rookie GI with PlayerScatter=no queues no ScatterTask', () => {
        const v = victim({ kind: 'infantry', house: 'human' });
        hit(v, { playerScatter: false });
        expect(scatters(v)).toBe(0);
    });

    test('AC-5 an idle human unit with SCATTER queues one ScatterTask', () => {
        const inf = victim({ kind: 'infantry', house: 'human', scatterAbility: true });
        hit(inf);
        expect(scatters(inf)).toBe(1);
        const veh = victim({ kind: 'vehicle', house: 'human', scatterAbility: true });
        hit(veh);
        expect(scatters(veh)).toBe(1);
    });

    test('AC-6 PlayerScatter=yes makes an idle human rookie queue one ScatterTask', () => {
        const v = victim({ kind: 'infantry', house: 'human' });
        hit(v, { playerScatter: true });
        expect(scatters(v)).toBe(1);
    });

    test('AC-7 a victim with a task queues no ScatterTask from this path', () => {
        const v = victim({ kind: 'infantry', house: 'ai', hasTask: true });
        hit(v);
        expect(scatters(v)).toBe(0);
    });

    test('AC-8 a moving victim queues no ScatterTask from this path', () => {
        const v = victim({ kind: 'vehicle', house: 'ai', moving: true });
        hit(v);
        expect(scatters(v)).toBe(0);
    });

    test('AC-9 a fatal hit queues no ScatterTask', () => {
        const v = victim({ kind: 'vehicle', house: 'ai', hitPoints: 10 });
        hit(v, { damage: 10 });
        expect(scatters(v)).toBe(0);
    });

    test('AC-9 a fatal hit on a Fraidycat queues no ScatterTask', () => {
        const v = victim({ kind: 'infantry', house: 'neutral', fraidycat: true, hitPoints: 10 });
        hit(v, { damage: 10 });
        expect(scatters(v)).toBe(0);
        expect(v.panicTrait.frames).toBe(0);
    });

    test('AC-10 a building queues no ScatterTask', () => {
        const v = victim({ kind: 'building', house: 'ai' });
        hit(v);
        expect(scatters(v)).toBe(0);
    });

    test('AC-11 an aircraft queues no ScatterTask', () => {
        const v = victim({ kind: 'aircraft', house: 'ai' });
        hit(v);
        expect(scatters(v)).toBe(0);
    });

    test('AC-12 a human deployed infantryman with PlayerScatter=yes queues no ScatterTask', () => {
        const v = victim({ kind: 'infantry', house: 'human', stance: StanceType.Deployed });
        hit(v, { playerScatter: true });
        expect(scatters(v)).toBe(0);
    });

    test('AC-13 an idle unarmed neutral vehicle with Insignificant=no queues one ScatterTask', () => {
        // An unarmed vehicle carries no AttackTrait.
        const v = victim({ kind: 'vehicle', house: 'neutral', attackTrait: undefined });
        hit(v);
        expect(v.rules.insignificant).toBe(false);
        expect(scatters(v)).toBe(1);
    });

    test('AC-14 an idle AI unit damaged with no attacker queues one ScatterTask', () => {
        // MapRadiationTrait passes no weaponInfo; GasParticle passes a house
        // and no object. Neither can be answered.
        const rad = victim({ kind: 'infantry', house: 'ai', attackTrait: new AttackTrait({} as any, {} as any) });
        hit(rad, { weaponInfo: undefined });
        expect(scatters(rad)).toBe(1);
        const gas = victim({ kind: 'vehicle', house: 'ai', attackTrait: new AttackTrait({} as any, {} as any) });
        hit(gas, { weaponInfo: { player: { name: 'p' } } });
        expect(scatters(gas)).toBe(1);
    });

    // Task 5.3zz (yr-fraidycat-receive-damage): InfantryClass::ReceiveDamage
    // 0x517FA0 sends a Fraidycat hit by an attacker object away from it and
    // sets its panic counter to 300; FraidycatReceiveDamage.test.ts holds the rest.
    test('AC-15 an idle Fraidycat civilian hit by a techno has panic 300', () => {
        const v = victim({ kind: 'infantry', house: 'neutral', fraidycat: true });
        hit(v, { weaponInfo: technoAttacker });
        expect(v.panicTrait.frames).toBe(300);
    });

    test('AC-16 an idle Fraidycat civilian hit by a techno queues one ScatterTask away from it', () => {
        const v = victim({ kind: 'infantry', house: 'neutral', fraidycat: true });
        hit(v, { weaponInfo: technoAttacker });
        expect(scatters(v)).toBe(1);
        expect(v.unitOrderTrait.tasks[0].options?.awayFrom).toEqual({ x: 14 * 256 + 128, y: 10 * 256 + 128 });
    });

    test('AC-16 an idle Fraidycat civilian hit with no attacker object queues one ScatterTask with no coordinate', () => {
        const v = victim({ kind: 'infantry', house: 'neutral', fraidycat: true });
        hit(v);
        expect(scatters(v)).toBe(1);
        expect(v.unitOrderTrait.tasks[0].options?.awayFrom).toBeUndefined();
    });

    test('a bunkered AI tank hit by a PenetratesBunker warhead queues no ScatterTask', () => {
        // EnterBunkerTask limbos the tank (Game.limboObject, keepRendered):
        // it is out of the sim, and TankBunkerTrait queues its exit task when
        // the bunker lets it out. A ScatterTask queued here would run first.
        const trait = new AttackTrait({} as any, {} as any);
        (trait as any).shouldRetaliate = () => false;
        const v = victim({ kind: 'vehicle', house: 'ai', attackTrait: trait });
        v.limboData = { keepRendered: true };
        v.isSpawned = false;
        disk().inflictDamage(10, v, attacker as any, world() as any);
        expect(v.healthTrait.getHitPoints()).toBe(90);
        expect(scatters(v)).toBe(0);
    });

    test('an AI unit with live opportunity fire and no task queues no ScatterTask', () => {
        // The trait runs opportunityFireTask itself (onTick) while the order
        // queue is empty; onDamage records no answer while it is live. Retail's
        // unit has a Target (+0x2B4) then and stays.
        const trait = new AttackTrait({} as any, {} as any);
        (trait as any).opportunityFireTask = { name: 'opportunity fire' };
        (trait as any).shouldRetaliate = () => true;
        const v = victim({ kind: 'vehicle', house: 'ai', attackTrait: trait });
        expect(v.unitOrderTrait.hasTasks()).toBe(false);
        hit(v);
        expect(scatters(v)).toBe(0);
    });

    test('an Iron Curtained idle AI vehicle queues no ScatterTask (retail exits before the step)', () => {
        const v = victim({ kind: 'vehicle', house: 'ai', invulnerable: true });
        hit(v, { damage: 0 });
        expect(scatters(v)).toBe(0);
    });
});

describe('AC-17 scattersFromDamage: one test per false branch', () => {
    const base = (o: VictimOpts = {}) => victim({ kind: 'infantry', house: 'ai', ...o });

    test('true for an idle standing AI infantryman (the baseline the false branches move from)', () => {
        expect(scattersFromDamage(base(), false, false)).toBe(true);
    });
    test('false while the victim answers the hit', () => {
        expect(scattersFromDamage(base(), false, true)).toBe(false);
    });
    test('false for a building (not a Foot)', () => {
        expect(scattersFromDamage(base({ kind: 'building' }), false, false)).toBe(false);
    });
    test('false for an aircraft', () => {
        expect(scattersFromDamage(base({ kind: 'aircraft' }), false, false)).toBe(false);
    });
    test('false for a victim with a task', () => {
        expect(scattersFromDamage(base({ hasTask: true }), false, false)).toBe(false);
    });
    test('false for a moving victim', () => {
        expect(scattersFromDamage(base({ moving: true }), false, false)).toBe(false);
    });
    test('false for a human house without SCATTER or PlayerScatter', () => {
        expect(scattersFromDamage(base({ house: 'human' }), false, false)).toBe(false);
    });
    test('false for a victim in limbo (a tank dug into a bunker)', () => {
        expect(scattersFromDamage({ ...base({ kind: 'vehicle' }), limboData: { keepRendered: true } }, false, false)).toBe(false);
    });
    test('false for a human house deployed infantryman even with PlayerScatter', () => {
        expect(scattersFromDamage(base({ house: 'human', stance: StanceType.Deployed }), true, false)).toBe(false);
    });
});
