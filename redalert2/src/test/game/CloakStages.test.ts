// SharedDetectCloakTrait drags in RadarTrait and the unit trait graph, which
// cycles back through the unit traits; importing HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import {
    CloakableTrait,
    CloakState,
    CloakVisualLevel,
    cloakTransitionLevel,
} from '@/game/gameobject/trait/CloakableTrait';
import * as visibility from '@/game/cloakVisibility';
import { Techno } from '@/game/gameobject/Techno';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { locateGameRes } from '@/test/support/headlessGame';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifySpawn as GameNotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { LandTargeting } from '@/game/type/LandTargeting';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { EventType } from '@/game/event/EventType';
import { ObjectCloakPlugin, cloakOpacity } from '@/engine/renderable/entity/plugin/ObjectCloakPlugin';

// Task yr-cloak-stages (spec cloak-and-detection, SPEC-CLK-7): retail's cloak is
// a four-state machine (TechnoClass+0x220) driven by a StageClass counter that
// steps once per CloakingSpeed frames on a CloakingStages scale - per-frame
// update 0x6FB740, Cloak 0x703770, Uncloak 0x7036C0, VisualCharacter 0x703860.

const STAGES = 9; // retail [General] CloakingStages=9 (rulesmd.ini:413)
const CLOAK_DELAY = 0.02; // retail [General] CloakDelay=.02 (rulesmd.ini:64)
// Every tick loop below is bounded, so a broken state machine fails instead of hanging.

function fakeGame() {
    const events: any[] = [];
    return {
        currentTick: 0,
        generateRandomInt: (_min: number, _max: number): number => { throw Error('unexpected cloak roll'); },
        rules: { audioVisual: { conditionRed: 0.25 } },
        events: { dispatch: (e: any) => events.push(e) },
        dispatched: events,
    };
}

function fakeUnit(cloakingSpeed: number, owner: any = { name: 'enemy' }) {
    return {
        name: 'SQD',
        owner,
        rules: { cloakingSpeed, underwater: false }, tileElevation: 0,
        inPlayfield: true,
        healthTrait: { health: 100, getHitPoints(): number { return this.health; } },
        zone: ZoneType.Ground,
        isVehicle: () => true,
        isInfantry: () => false,
        isAircraft: () => false,
        isBuilding: () => false,
        isTechno: () => true,
        isUnit: () => true,
        temporalTrait: { getTarget: () => undefined },
        cloakableTrait: undefined as any,
    };
}

/** A unit with a CloakableTrait, spawned on tick 0. */
function makeCloaker(cloakingSpeed: number, cloakDelay: number = CLOAK_DELAY) {
    const game = fakeGame();
    const unit = fakeUnit(cloakingSpeed);
    const trait = new CloakableTrait(unit, cloakDelay, STAGES);
    unit.cloakableTrait = trait;
    trait[NotifySpawn.onSpawn](unit, game);
    const tick = () => {
        trait[NotifyTick.onTick](unit, game);
        game.currentTick++;
    };
    /** Ticks until the trait enters `state`; returns the tick it entered on. */
    const runUntil = (state: CloakState, limit: number = 500): number => {
        for (let i = 0; i < limit; i++) {
            const at = game.currentTick;
            tick();
            if (trait.getCloakState() === state) {
                return at;
            }
        }
        throw new Error(`state ${CloakState[state]} not reached in ${limit} ticks`);
    };
    return { game, unit, trait, tick, runUntil };
}

describe('cloak stage timing (AC-1, AC-2)', () => {
    test('AC-1: CloakingSpeed=1 reaches Cloaked exactly 5 ticks after Cloaking begins', () => {
        const c = makeCloaker(1);
        const began = c.runUntil(CloakState.Cloaking);
        expect(c.trait.isCloaked()).toBe(false);
        const cloaked = c.runUntil(CloakState.Cloaked);
        expect(cloaked - began).toBe(5);
        expect(c.trait.isCloaked()).toBe(true);
    });

    test('AC-2: CloakingSpeed=5 reaches Cloaked exactly 25 ticks after Cloaking begins', () => {
        const c = makeCloaker(5);
        const began = c.runUntil(CloakState.Cloaking);
        const cloaked = c.runUntil(CloakState.Cloaked);
        expect(cloaked - began).toBe(25);
    });

    test('every state change dispatches an ObjectCloakChange event', () => {
        const c = makeCloaker(1);
        c.runUntil(CloakState.Cloaked);
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        c.runUntil(CloakState.Uncloaked);
        const changes = c.game.dispatched.filter((e) => e.type === EventType.ObjectCloakChange);
        expect(changes.length).toBe(4);
        expect(changes.map(e => e.audible)).toEqual([true, false, true, false]);
    });
});

describe('5.4i cloak (SPEC-CLK-27..29)', () => {
    test('AC-1 Darken rolls after stepping and on held frames, 10 stays and 9 silently reverses', () => {
        const c = makeCloaker(2, 0);
        c.tick();
        c.unit.healthTrait.health = 25;
        const draws: number[] = [];
        c.game.generateRandomInt = (min, max) => {
            expect([min, max]).toEqual([0, 99]);
            draws.push(c.game.currentTick);
            return draws.length === 1 ? 10 : 9;
        };
        for (let i = 1; i <= 7; i++) c.tick();
        expect(draws).toEqual([6, 7]);
        expect(c.trait.getCloakState()).toBe(CloakState.Uncloaking);
        expect(c.game.dispatched.map(e => e.audible)).toEqual([true, false]);
    });

    test('AC-2 ready at ConditionRed rejects 4 and accepts 3 below red', () => {
        const c = makeCloaker(1, 0);
        c.unit.healthTrait.health = 25;
        c.game.generateRandomInt = (min, max) => {
            expect([min, max]).toEqual([0, 99]);
            return 4 - c.game.currentTick;
        };
        c.tick();
        expect(c.trait.getCloakState()).toBe(CloakState.Uncloaked);
        c.unit.healthTrait.health = 24;
        c.tick();
        expect(c.trait.getCloakState()).toBe(CloakState.Cloaking);
        expect(c.game.dispatched.map(e => e.audible)).toEqual([true]);
    });

    test('AC-3/6 inside waits without rolls while red, then cloaks above red without rolls', () => {
        const c = makeCloaker(1);
        expect(c.trait.getCloakState()).toBe(CloakState.Uncloaked);
        c.unit.healthTrait.health = 25;
        for (let i = 0; i < 18; i++) c.tick();
        expect(c.game.dispatched).toEqual([]);
        c.unit.healthTrait.health = 26;
        expect(c.runUntil(CloakState.Cloaked)).toBe(23);
    });

    test('AC-5 outside vehicle starts submerged and silently Cloaked', () => {
        const game = fakeGame();
        const unit = { ...fakeUnit(1), inPlayfield: false };
        unit.rules.underwater = true;
        const trait = unit.cloakableTrait = new CloakableTrait(unit, CLOAK_DELAY, STAGES, true);
        trait[NotifySpawn.onSpawn](unit, game);
        expect(trait.isCloaked()).toBe(true);
        expect(visibility.isSubmerged(unit)).toBe(true);
        expect(game.dispatched.filter(e => e.type === EventType.ObjectCloakChange).map(e => e.audible)).toEqual([false]);
    });

    test('AC-5 outside excludes non-vehicles and a promotion, even on later spawn', () => {
        for (const vehicle of [true, false]) {
            const game = fakeGame();
            const unit = fakeUnit(1);
            unit.inPlayfield = false;
            unit.isVehicle = () => vehicle;
            const trait = new CloakableTrait(unit, CLOAK_DELAY, STAGES, !vehicle);
            if (vehicle) trait[NotifyTick.onTick](unit, game);
            trait[NotifySpawn.onSpawn](unit, game);
            expect(trait.getCloakState()).toBe(CloakState.Uncloaked);
            expect(game.dispatched).toEqual([]);
        }
    });

    test('a vehicle that a Cloak crate hid enters Cloaked from outside, as the crate sets the same byte', () => {
        const game = fakeGame();
        const unit = fakeUnit(1);
        unit.inPlayfield = false;
        const trait = new CloakableTrait(unit, CLOAK_DELAY, STAGES, true);
        trait[NotifySpawn.onSpawn](unit, game);
        expect(trait.isCloaked()).toBe(true);
    });

    test('a killing hit on a Cloaked object starts no Uncloaking and no sound', () => {
        const c = makeCloaker(1, 0);
        c.runUntil(CloakState.Cloaked);
        const before = c.game.dispatched.length;
        c.unit.healthTrait.health = 0;
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        expect(c.trait.isCloaked()).toBe(true);
        expect(c.game.dispatched.length).toBe(before);
    });
});

describe('5.5ai submerge', () => {
    test('AC-1 both transitions count only for Underwater', () => {
        const c = makeCloaker(1);
        for (const state of [CloakState.Uncloaked, CloakState.Cloaking, CloakState.Cloaked, CloakState.Uncloaking]) {
            if (state === CloakState.Uncloaking) c.trait.uncloak(c.game);
            c.runUntil(state);
            c.unit.rules.underwater = true;
            expect(visibility.isSubmerged(c.unit)).toBe(state !== CloakState.Uncloaked);
            c.unit.rules.underwater = false;
            expect(visibility.isSubmerged(c.unit)).toBe(false);
        }
    });

    test('AC-2 AC-4 rearm blocks even a veteran until the first ready tick', () => {
        const c = makeCloaker(1, 0);
        Object.assign(c.unit, {
            veteranTrait: { hasVeteranAbility: () => true },
            attackTrait: new AttackTrait({}, {}),
            secondaryWeapon: { getCooldownTicks: () => 2 - c.game.currentTick },
        });
        c.unit.healthTrait.health = 25;
        c.tick();
        c.tick();
        c.game.generateRandomInt = () => 3;
        c.tick();
        expect(c.trait.getCloakState()).toBe(CloakState.Cloaking);
    });

    test('AC-3 AC-4 only the chosen weapon range blocks the dive', () => {
        const c = makeCloaker(1, 0);
        const attack = new AttackTrait({}, {});
        const obj = { tile: {} };
        const selected = {};
        Object.assign(attack, {
            currentTarget: { obj, tile: obj.tile },
            chosenWeapon: (unit: any, target: any) => target === obj && unit === c.unit ? selected : undefined,
            losHelper: { hasLineOfSight: () => true },
            rangeHelper: { isInWeaponRange: (_: any, target: any, weapon: any) =>
                target === obj && weapon === selected && c.game.currentTick === 0 },
        });
        Object.assign(c.unit, { attackTrait: attack });
        expect(c.runUntil(CloakState.Cloaking)).toBe(1);
    });

    test('AC-6 a warped victim still receives its cloak tick through Techno.update', () => {
        const c = makeCloaker(1, 0);
        c.runUntil(CloakState.Cloaked);
        Object.assign(c.unit, {
            flashTicks: 0,
            warpedOutTrait: { isActive: () => true },
            cachedTraits: { tick: [c.trait] },
        });
        Techno.prototype.update.call(c.unit as any, c.game as any);
        expect(c.trait.getCloakState()).toBe(CloakState.Uncloaking);
    });

    test('AC-3 a target behind a cliff does not block the dive', () => {
        const c = makeCloaker(1, 0);
        const attack = new AttackTrait({}, {});
        Object.assign(attack, {
            currentTarget: { obj: { tile: {} } }, chosenWeapon: () => ({}),
            losHelper: { hasLineOfSight: () => false }, rangeHelper: { isInWeaponRange: () => true },
        });
        Object.assign(c.unit, { attackTrait: attack });
        c.tick();
        expect(c.trait.getCloakState()).toBe(CloakState.Cloaking);
    });

    test('AC-5 a unit on a deck and one docked at a plain repair bay may cloak', () => {
        for (const state of [{ onBridge: true, tileElevation: 4 },
            { traits: { find: () => ({ dock: { rules: { weaponsFactory: false } } }) } }]) {
            const c = makeCloaker(1, 0);
            Object.assign(c.unit, state);
            c.tick();
            expect(c.trait.getCloakState()).toBe(CloakState.Cloaking);
        }
    });

    test('AC-6 a victim caught while Cloaking finishes, sheds its eraser and surfaces', () => {
        const c = makeCloaker(1, 0);
        c.runUntil(CloakState.Cloaking);
        Object.assign(c.unit, { flashTicks: 0, warpedOutTrait: { isActive: () => true }, cachedTraits: { tick: [c.trait] } });
        const states: CloakState[] = [];
        for (let i = 0; i < 60; i++) {
            Techno.prototype.update.call(c.unit as any, c.game as any);
            c.game.currentTick++;
            if (states.at(-1) !== c.trait.getCloakState()) states.push(c.trait.getCloakState());
        }
        expect(states).toEqual([CloakState.Cloaking, CloakState.Cloaked, CloakState.Uncloaking, CloakState.Uncloaked]);
    });

    const forced = {
        offline: { robotControlTrait: { isOffline: () => true } },
        grabbed: { parasiteableTrait: { isParalyzed: () => true } },
        warped: { warpedOutTrait: { isActive: () => true } },
    };
    const gates = { ...forced, lifted: { magnetizedTrait: { isLifted: () => true } }, airborne: { tileElevation: 1 },
        aboveDeck: { onBridge: true, tileElevation: 5 },
        docked: { traits: { find: () => ({ dock: { rules: { weaponsFactory: true } } }) } },
        leavingYard: { unitOrderTrait: { getCurrentTask: () => ({ getFactory: () => ({ rules: { weaponsFactory: true } }) }) } } };
    for (const [name, gate] of Object.entries(gates)) {
        test('AC-5 before the red roll, veteran bypass only for status effects: ' + name, () => {
            const c = makeCloaker(1, 0);
            Object.assign(c.unit, gate);
            c.unit.healthTrait.health = 25;
            c.tick();
            Object.assign(c.unit, { veteranTrait: { hasVeteranAbility: (a: VeteranAbility) => a === VeteranAbility.CLOAK } });
            if (name in forced) c.game.generateRandomInt = () => 0;
            c.tick();
            expect(c.trait.getCloakState()).toBe(name in forced ? CloakState.Cloaking : CloakState.Uncloaked);
        });
    }
    for (const [name, gate] of Object.entries(forced)) {
        test('AC-6 veteran resists, ordinary cloak breaks audibly: ' + name, () => {
            const c = makeCloaker(1, 0);
            c.runUntil(CloakState.Cloaked);
            let veteran = true;
            Object.assign(c.unit, gate, { veteranTrait: { hasVeteranAbility: () => veteran } });
            c.tick();
            expect(c.trait.isCloaked()).toBe(true);
            veteran = false;
            c.tick();
            expect(c.trait.getCloakState()).toBe(CloakState.Uncloaking);
            expect(c.game.dispatched.at(-1).audible).toBe(true);
        });
    }
});

const { dir } = locateGameRes();
test.skipIf(!dir)('sov06lmd 5.4i AC-5/6 SQD spawn across the playfield boundary', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'cloak-entry',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    try {
        for (const waypoint of [1, 0]) {
            const tile = game.map.getTileAtWaypoint(waypoint);
            expect(game.map.isWithinBounds(tile)).toBe(waypoint === 0);
            const squid = game.createUnitForPlayer(game.rules.getObject('SQD', ObjectType.Vehicle), game.localPlayer);
            game.spawnObject(squid, tile);
            expect(squid.cloakableTrait.isCloaked()).toBe(waypoint === 1);
            expect(visibility.isSubmerged(squid)).toBe(waypoint === 1);
        }
    } finally {
        game.dispose();
    }
}, 120_000);

describe('the half-cloaked window is targetable (AC-3, AC-4)', () => {
    function targeting(firerOwner: any) {
        const firer = {
            name: 'DEST',
            owner: firerOwner,
            rules: { landTargeting: LandTargeting.LandOk, navalTargeting: 0 },
            isUnit: () => true,
            isInfantry: () => false,
            isVehicle: () => true,
            isAircraft: () => false,
            isBuilding: () => false,
            isTechno: () => true,
        };
        return new WeaponTargeting(
            WeaponType.Primary,
            { isAntiGround: true, isAntiAir: false },
            { damage: 50 },
            {},
            firer as any,
            { prism: { type: 'ATESLA' } },
        );
    }
    const enemies = {
        areFriendly: () => false,
        isAlliedWithObject: () => false,
        alliances: { haveSharedIntel: () => false },
    };

    test('AC-3: an object that is Cloaking is a legal target for an enemy weapon', () => {
        const c = makeCloaker(5);
        const weapon = targeting({ name: 'us' });
        c.runUntil(CloakState.Cloaking);
        let samples = 0;
        for (let i = 0; i < 500 && c.trait.getCloakState() === CloakState.Cloaking; i++) {
            expect(weapon.canTarget(c.unit as any, undefined, enemies as any)).toBe(true);
            samples++;
            c.tick();
        }
        expect(samples).toBeGreaterThanOrEqual(25);
    });

    test('AC-4: a Cloaked object is refused to an enemy without shared intel', () => {
        const c = makeCloaker(1);
        const weapon = targeting({ name: 'us' });
        c.runUntil(CloakState.Cloaked);
        expect(weapon.canTarget(c.unit as any, undefined, enemies as any)).toBe(false);
    });
});

describe('uncloaking (AC-5, AC-6)', () => {
    test('AC-5: damage on a Cloaked object enters Uncloaking at stage CloakingStages-1 on the same tick', () => {
        const c = makeCloaker(5);
        c.runUntil(CloakState.Cloaked);
        c.tick();
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        expect(c.trait.getCloakState()).toBe(CloakState.Uncloaking);
        expect(c.trait.getStage().value).toBe(STAGES - 1);
        expect(c.trait.getStage().step).toBe(-1);
        expect(c.trait.isCloaked()).toBe(false);
    });

    test('AC-6: CloakingSpeed=5 reaches Uncloaked exactly 40 ticks after Uncloaking begins', () => {
        const c = makeCloaker(5);
        c.runUntil(CloakState.Cloaked);
        c.tick();
        const hit = c.game.currentTick;
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        const uncloaked = c.runUntil(CloakState.Uncloaked);
        expect(uncloaked - hit).toBe(40);
    });
});

describe('re-cloak gates (AC-7, AC-8)', () => {
    test('AC-7: Cloaking does not begin until 18 ticks (CloakDelay .02) after Uncloaked', () => {
        const c = makeCloaker(1);
        c.runUntil(CloakState.Cloaked);
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        const uncloaked = c.runUntil(CloakState.Uncloaked);
        const recloak = c.runUntil(CloakState.Cloaking);
        expect(recloak - uncloaked).toBe(18);
    });

    test('AC-8: an Uncloaking object never begins Cloaking, even with no delay', () => {
        const c = makeCloaker(5, 0);
        c.runUntil(CloakState.Cloaked);
        c.trait[NotifyDamage.onDamage](c.unit, c.game);
        const seen: CloakState[] = [];
        for (let i = 0; i < 500 && c.trait.getCloakState() !== CloakState.Uncloaked; i++) {
            c.tick();
            seen.push(c.trait.getCloakState());
        }
        // The hit tick through the Uncloaked tick 40 later: 41 updates.
        expect(seen.length).toBe(41);
        expect(seen).not.toContain(CloakState.Cloaking);
    });

    test('uncloak while Uncloaked leaves the original delay intact', () => {
        const c = makeCloaker(1);
        for (let i = 0; i < 10; i++) c.tick();
        c.trait.uncloak(c.game);
        const began = c.runUntil(CloakState.Cloaking);
        expect(began).toBe(18);
    });
});

describe('visual level (AC-9)', () => {
    test('AC-9: stages 0..8 of 9 map to Normal, Indistinct x2, Darken x2, Shadowy x2, Ripple x2', () => {
        const L = CloakVisualLevel;
        const expected = [L.Normal, L.Indistinct, L.Indistinct, L.Darken, L.Darken,
            L.Shadowy, L.Shadowy, L.Ripple, L.Ripple];
        expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((v) => cloakTransitionLevel(v, 9))).toEqual(expected);
        expect(cloakTransitionLevel(9, 9)).toBe(L.Hidden);
    });

    test('the trait reports the level of its stage while Cloaking and Shadowy once Cloaked', () => {
        const c = makeCloaker(1);
        c.runUntil(CloakState.Cloaking);
        const levels: CloakVisualLevel[] = [c.trait.getVisualLevel()];
        for (let i = 0; i < 500 && !c.trait.isCloaked(); i++) {
            c.tick();
            levels.push(c.trait.getVisualLevel());
        }
        const L = CloakVisualLevel;
        expect(levels).toEqual([L.Normal, L.Indistinct, L.Indistinct, L.Darken, L.Darken, L.Shadowy]);
    });
});

describe('rules (AC-10, AC-11)', () => {
    // [SQD] and [DLPH] verbatim (rulesmd.ini:8048 / 7128), trimmed to the cloak keys.
    const NAVAL = `[SQD]
Cloakable=yes
CloakingSpeed=5 ; Slowish, low is faster
[DLPH]
Cloakable=yes
CloakingSpeed=1
[NOCLK]
Cloakable=yes
`;
    const techno = (section: string) =>
        new TechnoRules(ObjectType.Vehicle, new IniFile(NAVAL).getSection(section) as any, 0, {} as any);

    test('AC-10: CloakingSpeed is 5 for [SQD] and 1 for [DLPH]', () => {
        expect(techno('SQD').cloakingSpeed).toBe(5);
        expect(techno('DLPH').cloakingSpeed).toBe(1);
    });

    test('CloakingSpeed defaults to 7, the TechnoTypeClass constructor store (0x710BEC)', () => {
        expect(techno('NOCLK').cloakingSpeed).toBe(7);
    });

    // Keys GeneralRules.readIni requires to parse at all, then the cloak keys
    // verbatim from retail [General] (rulesmd.ini:64, 413).
    const GENERAL_REQUIRED = [
        'ParadropPlane=PDPLANE',
        'PrerequisitePower=GAPOWR',
        'PrerequisiteFactory=GAWEAP',
        'PrerequisiteBarracks=GAPILE',
        'PrerequisiteRadar=GAAIRC',
        'PrerequisiteTech=GATECH',
        'PrerequisiteProc=GAREFN',
    ].join('\n');
    const general = (extra: string) => {
        const rules = new GeneralRules();
        rules.readIni(new IniFile(`[General]\n${GENERAL_REQUIRED}\n${extra}\n`).getSection('General') as any);
        return rules;
    };

    test('AC-11: CloakingStages reads 9 from retail [General]', () => {
        const rules = general('CloakDelay=.02          ; forced delay that subs will remain on surface before allowing to submerge\nCloakingStages=9');
        expect(rules.cloakingStages).toBe(9);
        // INIClass::ReadDouble keeps the float32 of the text (SPEC-RULES-20); Rules+CloakDelay is a double holding it (fstp qword, asm 1075142).
        expect(rules.cloakDelay).toBe(Math.fround(0.02));
    });

    test('CloakingStages defaults to 9 when [General] omits it', () => {
        expect(general('').cloakingStages).toBe(9);
    });
});

describe('detectors (AC-16)', () => {
    test('AC-16: a distant sensor neither uncloaks nor raises a radar event', () => {
        const c = makeCloaker(1);
        c.runUntil(CloakState.Cloaked);
        const target: any = c.unit;
        target.tile = { rx: 14, ry: 10 };
        target.position = {};
        const detector: any = {
            owner: { name: 'us', cloakSensors: { add: () => {} } },
            tile: { rx: 10, ry: 10 },
            rules: { sensorsSight: 8 },
            sensorsTrait: {},
            isTechno: () => true,
            isBuilding: () => false,
            getFoundation: () => ({ width: 1, height: 1 }),
        };
        const radarEvents: any[] = [];
        const game: any = Object.assign(c.game, {
            map: {
                technosByTile: { queryRange: () => [target] },
                tileOccupation: { calculateTilesForGameObject: (tile: any) => [tile] },
            },
            areFriendly: () => false,
            isAlliedWithObject: () => false,
            alliances: { getAllies: () => [] },
            traits: { get: (t: any) => (t === RadarTrait ? { addEventForPlayer: (...a: any[]) => radarEvents.push(a) } : undefined) },
        });
        new SharedDetectCloakTrait()[GameNotifySpawn.onSpawn](detector, game);
        expect(c.trait.getCloakState()).toBe(CloakState.Cloaked);
        expect(radarEvents.length).toBe(0);
    });
});

describe('the enemy view of a cloaked object (renderer plugin)', () => {
    // WorldView hands the RenderableFactory the local Player itself (GameScreen
    // getPlayerByName), the tool screens a BoxedVar of it; both must hide an
    // enemy's Cloaked object and keep a transition drawn.
    function plugin(localPlayer: any, trait: any) {
        const object3d = { visible: true };
        const owner = { name: 'enemy' };
        const alliances = { haveSharedIntel: (a: any, b: any) => a === b };
        const p = new ObjectCloakPlugin({ cloakableTrait: trait, owner, isDestroyed: false }, localPlayer, alliances,
            { get3DObject: () => object3d });
        return { p, object3d, owner };
    }

    test('a Cloaked enemy is hidden from a local Player passed bare or boxed', () => {
        for (const wrap of [(x: any) => x, (x: any) => ({ value: x })]) {
            const trait = { isCloaked: () => true };
            const { p, object3d } = plugin(wrap({ name: 'us' }), trait);
            p.update(0);
            expect(object3d.visible).toBe(false);
        }
    });

    test('a Cloaking enemy stays drawn; its own owner always sees it', () => {
        const cloaking = plugin({ name: 'us' }, { isCloaked: () => false });
        cloaking.p.update(0);
        expect(cloaking.object3d.visible).toBe(true);
        const own = plugin(undefined, { isCloaked: () => true });
        (own.p as any).localPlayer = own.owner;
        own.p.update(0);
        expect(own.object3d.visible).toBe(true);
    });

    test('cloakOpacity fades from Normal to the Shadowy half-opacity', () => {
        const L = CloakVisualLevel;
        expect([L.Normal, L.Indistinct, L.Darken, L.Shadowy, L.Ripple].map(cloakOpacity)).toEqual([1, 0.8, 0.65, 0.5, 0.3]);
        expect(cloakOpacity(undefined)).toBe(1);
    });
});
