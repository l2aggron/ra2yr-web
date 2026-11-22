import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { Player } from '@/game/Player';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { SelfHealingTrait } from '@/game/gameobject/trait/SelfHealingTrait';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { HouseSelfHealTrait } from '@/game/trait/HouseSelfHealTrait';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { NotifyTick as NotifyObjectTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { Traits } from '@/game/Traits';

// Task yr-house-self-heal: the Tech Hospital / Machine Shop heal
// ([General] SelfHeal{Infantry,Unit}{Frames,Amount} driven by a building's
// InfantryGainSelfHeal / UnitsGainSelfHeal) is house-wide and separate from
// SelfHealing= / the veteran SELF_HEAL ability.

/**
 * Verbatim rulesmd.ini excerpts (kflow/sources/gamemd-decompile/cache/rulesmd.ini).
 * `[General]` carries lines 34-37 and the six prerequisite categories from
 * 484-489; `ParadropPlane` is not in retail's `[General]` at all but
 * GeneralRules.readIni refuses a section without it, so it is scaffolding.
 */
const GENERAL_INI =
    '[General]\n' +
    'ParadropPlane=PDPLANE\n' +
    'PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR;gs NAAPWR\n' +
    'PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP\n' +
    'PrerequisiteBarracks=NAHAND,GAPILE,YABRCK\n' +
    'PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS\n' +
    'PrerequisiteTech=GATECH,NATECH,YATECH\n' +
    'PrerequisiteProc=GAREFN,NAREFN,YAREFN\n' +
    'RepairRate=.016         ; minutes between applying repair step\n' +
    'SelfHealInfantryFrames=50\n' +
    'SelfHealInfantryAmount=20\n' +
    'SelfHealUnitFrames=75\n' +
    'SelfHealUnitAmount=5 ;gs Tech Machine Shop and Tech Hospital\n';

const OBJECT_INI =
    '[CATHOSP]\n' +
    'Name=Tech Hospital\n' +
    'Strength=800\n' +
    "InfantryGainSelfHeal=1 ; one 'unit' of SelfHealInfantryAmount per SelfHealInfantryFrames\n" +
    '[CAMACH]\n' +
    'Name=Tech Machine Shop\n' +
    'Strength=800\n' +
    "UnitsGainSelfHeal=1 ; one 'unit' of SelfHealUnitAmount per SelfHealUnitFrames\n" +
    '[GAPOWR]\n' +
    'Name=Allied Power Plant\n' +
    'Strength=1000\n' +
    '[E2]\n' +
    'Name=Conscript\n' +
    'Strength=125\n' +
    '[HTNK]\n' +
    'Name=Rhino Heavy Tank\n' +
    'Strength=400\n' +
    '[DLPH]\n' +
    'Name=Dolphin\n' +
    'Strength=200\n' +
    'Organic=yes\n' +
    '[ZEP]\n' +
    'Name=Kirov Airship\n' +
    'Strength=2000\n';

const objectIni = new IniFile(OBJECT_INI);

function generalRulesFrom(extra: string): GeneralRules {
    const rules = new GeneralRules();
    const base = 'ParadropPlane=PDPLANE\n' + GENERAL_INI.split('\n').filter((l) => /^Prerequisite/.test(l)).join('\n') + '\n';
    rules.readIni(new IniFile('[General]\n' + base + extra).getSection('General') as any);
    return rules;
}

function healFrames(general: GeneralRules, upTo: number): number[] {
    const world: any = {
        rules: { general },
        currentTick: 0,
        traits: { filter: () => [] },
        events: { dispatch: () => undefined }
    };
    const conscript = makeObject(ObjectType.Infantry, 'E2', undefined, 25);
    const trait = new SelfHealingTrait();
    const frames: number[] = [];
    for (world.currentTick = 1; world.currentTick <= upTo; world.currentTick++) {
        const before = conscript.healthTrait.getHitPoints();
        (trait as any)[NotifyObjectTick.onTick](conscript, world);
        if (conscript.healthTrait.getHitPoints() !== before) frames.push(world.currentTick);
    }
    return frames;
}

function generalRules(): GeneralRules {
    const rules = new GeneralRules();
    rules.readIni(new IniFile(GENERAL_INI).getSection('General') as any);
    return rules;
}

function technoRules(type: ObjectType, section: string, general: any = {}): TechnoRules {
    return new TechnoRules(type, objectIni.getSection(section), 0, general);
}

let nextId = 1;

function makeObject(type: ObjectType, section: string, owner: Player | undefined, hitPoints?: number) {
    const rules = technoRules(type, section);
    const object: any = {
        id: String(nextId++),
        name: section,
        type,
        owner,
        rules,
        buildLimit: 0,
        isSpawned: true,
        isDestroyed: false,
        isCrashing: false,
        traits: { filter: () => [], find: () => undefined, add: () => undefined },
        isInfantry: () => type === ObjectType.Infantry,
        isVehicle: () => type === ObjectType.Vehicle,
        isBuilding: () => type === ObjectType.Building,
        isAircraft: () => type === ObjectType.Aircraft
    };
    object.healthTrait = new HealthTrait(rules.strength, object, 0.5, 0.25);
    if (hitPoints !== undefined) {
        object.healthTrait.setHitPoints(hitPoints);
    }
    owner?.addOwnedObject(object);
    return object;
}

function scenario() {
    const general = generalRules();
    const players: Player[] = [];
    const game: any = {
        rules: { general },
        currentTick: 1,
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        getAllPlayers: () => players
    };
    const trait = new HouseSelfHealTrait();
    const addPlayer = (name: string) => {
        const player = new Player(name);
        players.push(player);
        return player;
    };
    /** Runs frames game.currentTick .. game.currentTick + n - 1, as Game.update does. */
    const tick = (n: number) => {
        for (let i = 0; i < n; i++) {
            (trait as any)[NotifyTick.onTick](game);
            game.currentTick++;
        }
    };
    /** Runs up to and including the given frame. */
    const tickTo = (frame: number) => tick(frame - game.currentTick + 1);
    return { game, general, addPlayer, tick, tickTo, trait };
}

describe('self-heal rules (AC-1)', () => {
    test('the four [General] cadence keys and the two building counters parse', () => {
        const general = generalRules();
        expect(general.selfHealInfantryFrames).toBe(50);
        expect(general.selfHealInfantryAmount).toBe(20);
        expect(general.selfHealUnitFrames).toBe(75);
        expect(general.selfHealUnitAmount).toBe(5);

        // Retail stores these as int counters, not flags: the house sums them and
        // multiplies the [General] amount by the sum.
        expect(technoRules(ObjectType.Building, 'CATHOSP').infantryGainSelfHeal).toBe(1);
        expect(technoRules(ObjectType.Building, 'CATHOSP').unitsGainSelfHeal).toBe(0);
        expect(technoRules(ObjectType.Building, 'CAMACH').unitsGainSelfHeal).toBe(1);
        expect(technoRules(ObjectType.Building, 'CAMACH').infantryGainSelfHeal).toBe(0);
        expect(technoRules(ObjectType.Building, 'GAPOWR').infantryGainSelfHeal).toBe(0);
        expect(technoRules(ObjectType.Building, 'GAPOWR').unitsGainSelfHeal).toBe(0);
    });
});

describe('retail defaults and integer reads (RulesClass ctor 0x665650)', () => {
    test('keys absent -> frames 1000, amounts 1, RepairRate .016 (period 14)', () => {
        const general = generalRulesFrom('');
        expect(general.selfHealInfantryFrames).toBe(1000);
        expect(general.selfHealInfantryAmount).toBe(1);
        expect(general.selfHealUnitFrames).toBe(1000);
        expect(general.selfHealUnitAmount).toBe(1);
        expect(healFrames(general, 30)).toEqual([14, 28]);
    });

    test('a fractional ini value is read as an int', () => {
        const general = generalRulesFrom('SelfHealInfantryAmount=20.9\nSelfHealInfantryFrames=50.7\n');
        expect(general.selfHealInfantryAmount).toBe(20);
        expect(general.selfHealInfantryFrames).toBe(50);
    });

    test('RepairRate=.0175 heals on frame 15, not 16 (truncated period)', () => {
        expect(healFrames(generalRulesFrom('RepairRate=.0175\n'), 31)).toEqual([15, 30]);
    });

    test('RepairRate below 1/900 never heals (period 0)', () => {
        expect(healFrames(generalRulesFrom('RepairRate=.001\n'), 100)).toEqual([]);
    });

    test('a non-combatant house that owns a hospital heals its own infantry', () => {
        const s = scenario();
        const civilian = s.addPlayer('civilian');
        (civilian as any).isNeutral = true;
        makeObject(ObjectType.Building, 'CATHOSP', civilian);
        const conscript = makeObject(ObjectType.Infantry, 'E2', civilian, 25);
        s.tickTo(50);
        expect(conscript.healthTrait.getHitPoints()).toBe(45);
    });
});

describe('the house-wide heal', () => {
    test('AC-1 wiring: the game-level NotifyTick dispatch picks the trait up', () => {
        // Game.update dispatches game traits through Traits.filter(NotifyTick)
        // with the game-level symbol; the object-level NotifyTick would never
        // fire, and silently.
        const traits = new Traits();
        traits.add(new HouseSelfHealTrait());
        expect(traits.filter(NotifyTick).length).toBe(1);
        expect(traits.filter(NotifyObjectTick).length).toBe(0);
    });

    test('AC-5: with no such building owned nothing heals over 500 frames', () => {
        const s = scenario();
        const house = s.addPlayer('none');
        makeObject(ObjectType.Building, 'GAPOWR', house);
        const conscript = makeObject(ObjectType.Infantry, 'E2', house, 25);
        const rhino = makeObject(ObjectType.Vehicle, 'HTNK', house, 100);
        s.tick(500);
        expect(conscript.healthTrait.getHitPoints()).toBe(25);
        expect(rhino.healthTrait.getHitPoints()).toBe(100);
    });

    test('AC-2: one Tech Hospital heals every owned infantry 20 HP every 50 frames', () => {
        const s = scenario();
        const house = s.addPlayer('allies');
        makeObject(ObjectType.Building, 'CATHOSP', house);
        const conscript = makeObject(ObjectType.Infantry, 'E2', house, 25);
        const other = makeObject(ObjectType.Infantry, 'E2', house, 100);
        const rhino = makeObject(ObjectType.Vehicle, 'HTNK', house, 100);

        s.tickTo(49);
        expect(conscript.healthTrait.getHitPoints()).toBe(25);
        s.tickTo(50);
        expect(conscript.healthTrait.getHitPoints()).toBe(45);
        expect(other.healthTrait.getHitPoints()).toBe(120);
        s.tickTo(100);
        expect(conscript.healthTrait.getHitPoints()).toBe(65);
        // The infantry cadence never touches a vehicle: 100 frames is past the
        // unit cadence at 75 as well, and the hospital feeds only the infantry
        // track.
        expect(rhino.healthTrait.getHitPoints()).toBe(100);
    });

    test('AC-2: the heal stops at full strength and never overshoots (AC-6 cap)', () => {
        const s = scenario();
        const house = s.addPlayer('allies');
        makeObject(ObjectType.Building, 'CATHOSP', house);
        // 10 HP short of full: the 20 HP step must be truncated to 10.
        const conscript = makeObject(ObjectType.Infantry, 'E2', house, 115);
        s.tickTo(50);
        expect(conscript.healthTrait.getHitPoints()).toBe(125);
        s.tick(500);
        expect(conscript.healthTrait.getHitPoints()).toBe(125);
    });

    test('AC-2 mirror: one Tech Machine Shop heals every owned vehicle 5 HP every 75 frames', () => {
        const s = scenario();
        const house = s.addPlayer('soviets');
        makeObject(ObjectType.Building, 'CAMACH', house);
        const rhino = makeObject(ObjectType.Vehicle, 'HTNK', house, 100);
        const conscript = makeObject(ObjectType.Infantry, 'E2', house, 25);

        s.tickTo(74);
        expect(rhino.healthTrait.getHitPoints()).toBe(100);
        s.tickTo(75);
        expect(rhino.healthTrait.getHitPoints()).toBe(105);
        s.tickTo(150);
        expect(rhino.healthTrait.getHitPoints()).toBe(110);
        // ...and never the infantry track, though frames 50, 100 and 150 all passed.
        expect(conscript.healthTrait.getHitPoints()).toBe(25);
    });

    test('AC-3: N buildings give N x the amount per step', () => {
        const s = scenario();
        const house = s.addPlayer('allies');
        makeObject(ObjectType.Building, 'CATHOSP', house);
        makeObject(ObjectType.Building, 'CATHOSP', house);
        makeObject(ObjectType.Building, 'CAMACH', house);
        makeObject(ObjectType.Building, 'CAMACH', house);
        makeObject(ObjectType.Building, 'CAMACH', house);
        const conscript = makeObject(ObjectType.Infantry, 'E2', house, 25);
        const rhino = makeObject(ObjectType.Vehicle, 'HTNK', house, 100);

        s.tickTo(50);
        expect(conscript.healthTrait.getHitPoints()).toBe(65);
        s.tickTo(75);
        expect(rhino.healthTrait.getHitPoints()).toBe(115);
    });

    test('AC-4: an Organic vehicle heals on the infantry track; buildings and aircraft on neither', () => {
        const s = scenario();
        const house = s.addPlayer('allies');
        makeObject(ObjectType.Building, 'CATHOSP', house);
        makeObject(ObjectType.Building, 'CAMACH', house);
        const dolphin = makeObject(ObjectType.Vehicle, 'DLPH', house, 100);
        const powerPlant = makeObject(ObjectType.Building, 'GAPOWR', house, 500);
        const kirov = makeObject(ObjectType.Aircraft, 'ZEP', house, 1000);
        expect(technoRules(ObjectType.Vehicle, 'DLPH').organic).toBe(true);

        s.tickTo(50);
        // The infantry amount, on the infantry cadence -- not 5 HP at frame 75.
        expect(dolphin.healthTrait.getHitPoints()).toBe(120);
        s.tickTo(75);
        expect(dolphin.healthTrait.getHitPoints()).toBe(120);
        s.tick(500);
        expect(powerPlant.healthTrait.getHitPoints()).toBe(500);
        expect(kirov.healthTrait.getHitPoints()).toBe(1000);
    });

    test('AC-4/AC-5: the heal is per house — a second house without a hospital gets nothing', () => {
        const s = scenario();
        const withHospital = s.addPlayer('allies');
        const without = s.addPlayer('soviets');
        makeObject(ObjectType.Building, 'CATHOSP', withHospital);
        const healed = makeObject(ObjectType.Infantry, 'E2', withHospital, 25);
        const notHealed = makeObject(ObjectType.Infantry, 'E2', without, 25);

        s.tickTo(50);
        expect(healed.healthTrait.getHitPoints()).toBe(45);
        expect(notHealed.healthTrait.getHitPoints()).toBe(25);
    });

    test('AC-5: losing the building stops the heal, and a capture starts it for the new owner', () => {
        const s = scenario();
        const allies = s.addPlayer('allies');
        const soviets = s.addPlayer('soviets');
        const hospital = makeObject(ObjectType.Building, 'CATHOSP', allies);
        const alliedInfantry = makeObject(ObjectType.Infantry, 'E2', allies, 25);
        const sovietInfantry = makeObject(ObjectType.Infantry, 'E2', soviets, 25);

        s.tickTo(50);
        expect(alliedInfantry.healthTrait.getHitPoints()).toBe(45);
        expect(sovietInfantry.healthTrait.getHitPoints()).toBe(25);

        // Captured: the counter follows the building, as retail's
        // BuildingClass::SetOwningHouse moves it.
        allies.removeOwnedObject(hospital);
        soviets.addOwnedObject(hospital);
        s.tickTo(100);
        expect(alliedInfantry.healthTrait.getHitPoints()).toBe(45);
        expect(sovietInfantry.healthTrait.getHitPoints()).toBe(45);

        // Sold or destroyed: nobody heals.
        soviets.removeOwnedObject(hospital);
        s.tickTo(200);
        expect(alliedInfantry.healthTrait.getHitPoints()).toBe(45);
        expect(sovietInfantry.healthTrait.getHitPoints()).toBe(45);
    });

    test('AC-5: a dead or unspawned object is skipped', () => {
        const s = scenario();
        const house = s.addPlayer('allies');
        makeObject(ObjectType.Building, 'CATHOSP', house);
        const dead = makeObject(ObjectType.Infantry, 'E2', house, 0);
        const unspawned = makeObject(ObjectType.Infantry, 'E2', house, 25);
        unspawned.isSpawned = false;
        const destroyed = makeObject(ObjectType.Infantry, 'E2', house, 25);
        destroyed.isDestroyed = true;

        s.tickTo(50);
        expect(dead.healthTrait.getHitPoints()).toBe(0);
        expect(unspawned.healthTrait.getHitPoints()).toBe(25);
        expect(destroyed.healthTrait.getHitPoints()).toBe(25);
    });
});

describe('SelfHealing= / the veteran ability (AC-6)', () => {
    function selfHealScenario() {
        const general = generalRules();
        const world: any = {
            rules: { general },
            currentTick: 1,
            traits: { filter: () => [] },
            events: { dispatch: () => undefined }
        };
        const tick = (n: number) => {
            for (let i = 0; i < n; i++) {
                world.currentTick++;
            }
        };
        return { world, tick };
    }

    test('every object heals on the same frames — round(RepairRate x 900) = 14 — with no per-object phase', () => {
        const general = generalRules();
        const world: any = {
            rules: { general },
            currentTick: 0,
            traits: { filter: () => [] },
            events: { dispatch: () => undefined }
        };
        const early = makeObject(ObjectType.Infantry, 'E2', undefined, 25);
        const late = makeObject(ObjectType.Infantry, 'E2', undefined, 25);
        const earlyTrait = new SelfHealingTrait();
        const lateTrait = new SelfHealingTrait();
        const healFrames = (object: any) => {
            const frames: number[] = [];
            let previous = object.healthTrait.getHitPoints();
            return {
                record: () => {
                    const now = object.healthTrait.getHitPoints();
                    if (now !== previous) {
                        frames.push(world.currentTick);
                        previous = now;
                    }
                },
                frames
            };
        };
        const earlyLog = healFrames(early);
        const lateLog = healFrames(late);

        // The late object is created five frames in, the way a reinforcement is.
        for (world.currentTick = 1; world.currentTick <= 30; world.currentTick++) {
            (earlyTrait as any)[NotifyObjectTick.onTick](early, world);
            earlyLog.record();
            if (world.currentTick >= 6) {
                (lateTrait as any)[NotifyObjectTick.onTick](late, world);
                lateLog.record();
            }
        }
        // A global modulo, not a cooldown that starts when the object does: both
        // heal on frames 14 and 28, one HP each time.
        expect(earlyLog.frames).toEqual([14, 28]);
        expect(lateLog.frames).toEqual([14, 28]);
        expect(early.healthTrait.getHitPoints()).toBe(27);
        expect(late.healthTrait.getHitPoints()).toBe(27);
    });

    test('one HP per period, up to full Strength and not to half', () => {
        const s = selfHealScenario();
        const conscript = makeObject(ObjectType.Infantry, 'E2', undefined, 60);
        const trait = new SelfHealingTrait();
        // 125 Strength: half is 62. Run well past it, up to full.
        for (s.world.currentTick = 1; s.world.currentTick <= 14 * 200; s.world.currentTick++) {
            (trait as any)[NotifyObjectTick.onTick](conscript, s.world);
        }
        expect(conscript.healthTrait.getHitPoints()).toBe(125);
    });

    test('a dead object never self-heals', () => {
        const s = selfHealScenario();
        const conscript = makeObject(ObjectType.Infantry, 'E2', undefined, 0);
        const trait = new SelfHealingTrait();
        for (s.world.currentTick = 1; s.world.currentTick <= 140; s.world.currentTick++) {
            (trait as any)[NotifyObjectTick.onTick](conscript, s.world);
        }
        expect(conscript.healthTrait.getHitPoints()).toBe(0);
    });

    test('an elite object inherits a SELF_HEAL listed only for veterans', () => {
        const veteranRules: any = {
            veteranRatio: 1, veteranCap: VeteranLevel.Elite, veteranSpeed: 1,
            veteranArmor: 1, veteranCombat: 1, veteranROF: 1, veteranSight: 1
        };
        const object: any = {
            rules: {
                cost: 100,
                veteranAbilities: new Set([VeteranAbility.SELF_HEAL]),
                eliteAbilities: new Set()
            }
        };
        const trait = new VeteranTrait(object, veteranRules);
        expect(trait.hasSelfHealAbility()).toBe(false);
        (trait as any).veteranLevel = VeteranLevel.Veteran;
        expect(trait.hasSelfHealAbility()).toBe(true);
        // Retail ShouldSelfHealOneStep @0x70BE80: at elite rank the veteran list
        // still counts, which hasVeteranAbility on its own does not model.
        (trait as any).veteranLevel = VeteranLevel.Elite;
        expect(trait.hasVeteranAbility(VeteranAbility.SELF_HEAL)).toBe(false);
        expect(trait.hasSelfHealAbility()).toBe(true);
    });
});
