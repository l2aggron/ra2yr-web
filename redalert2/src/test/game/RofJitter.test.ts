import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { calculateGlobalThreat } from '@/game/ai/thirdpartbot/builtIn/bot/logic/threat/threatCalculator';

// Stop at the map boundary after arming the timer, as in BerserkFireGates.
function setup(draw: number, burst = 1) {
    const draws: number[][] = [];
    const game: any = {
        generateRandomInt(min: number, max: number) {
            draws.push([min, max]);
            return min === 3 ? 4 : draw;
        },
        map: { isWithinHardBounds: () => false },
        createProjectile: () => ({ isAircraft: () => false }),
    };
    const unit: any = {
        owner: { rofMultiplier: 0.75, firepowerMultiplier: 1 },
        rules: {}, position: { getMapPosition: () => ({}) },
        isAircraft: () => false, isUnit: () => false, isBuilding: () => false,
    };
    const rules: any = { burst, rof: 14, damage: 9, range: 3 };
    const weapon = new Weapon(WeaponType.Primary, unit, rules, {} as any, {} as any, {} as any, {} as any);
    function shot() {
        weapon.expireCooldown();
        weapon.fire({}, game);
        return weapon.getCooldownTicks();
    }
    return { draws, game, unit, rules, weapon, shot };
}

test('AC-1: add one draw to the untruncated house product', () => {
    for (const draw of [0, 1, 2]) {
        const s = setup(draw);
        expect(s.shot()).toBe(10 + draw);
        expect(s.draws).toEqual([[0, 2]]);
    }
    // Crossing zero distinguishes trunc(-1.5 + 2) from trunc(-1.5) + 2.
    const s = setup(2);
    s.rules.rof = -2;
    expect(s.shot()).toBe(0);
});

test('AC-2: veteran, occupy and bunker each scale the delay including the draw', () => {
    const veteran = setup(2), occupy = setup(2), bunker = setup(2);
    veteran.unit.veteranTrait = { getVeteranRofMultiplier: () => 0.5 };
    occupy.unit.garrisonTrait = {
        advanceFiringOccupant() {}, canOccupyFire: () => true,
        applyOccupyRof: (ticks: number) => Math.trunc(ticks / 2),
    };
    bunker.weapon.bunkerRofMultiplier = 2;
    expect([veteran.shot(), occupy.shot(), bunker.shot()]).toEqual([6, 6, 6]);
});

test('AC-3: only missing BurstDelay draws inside a burst and sonic skips jitter', () => {
    const s = setup(1, 3);
    s.unit.rules.burstDelay = [7];
    expect([s.shot(), s.shot()]).toEqual([7, 4]);
    expect(s.draws).toEqual([[3, 5]]);
    const sonic = setup(2);
    sonic.rules.isSonic = true;
    expect(sonic.shot()).toBe(14);
    expect(sonic.draws).toEqual([]);
    expect(s.shot()).toBe(11);
    expect(s.draws).toEqual([[3, 5], [0, 2]]);
});

test('AC-4: bot threat reads the base rate without consuming the next shot draw', () => {
    const { game, draws, weapon, shot } = setup(2);
    const rules = { type: ObjectType.Vehicle, primary: 'Gun' };
    game.getVisibleUnits = (_name: string, side: string) => side === 'enemy' ? [1] : [];
    game.getGameObjectData = () => ({ id: 1, name: 'Tank', rules, hitPoints: 1, maxHitPoints: 1 });
    game.rulesApi = {
        aircraftRules: new Map(), buildingRules: new Map(), infantryRules: new Map(),
        vehicleRules: new Map([['Tank', rules]]),
        getWeapon: () => weapon, getProjectile: () => null,
    };
    const threat = () => calculateGlobalThreat(game, { name: 'Bot' } as any, 1).totalOffensiveLandThreat;
    expect(threat()).toBe(2);
    expect(draws).toEqual([]);
    expect(shot()).toBe(12);
    expect(threat()).toBe(2);
    expect(draws).toEqual([[0, 2]]);
});

test('a spark weapon reloads in its raw ROF and a spawner shot takes no draw', () => {
    const spark = setup(2);
    spark.rules.useSparkParticles = true;
    expect(spark.shot()).toBe(14);
    const spawner = setup(2);
    spawner.rules.spawner = true;
    expect(spawner.shot()).toBe(10);
    expect([...spark.draws, ...spawner.draws]).toEqual([]);
});

test('the damage period of a riding drone is the raw ROF, whatever its jump drew', () => {
    const { weapon, shot, rules } = setup(2);
    expect(shot()).toBe(12);
    const hits: number[] = [];
    let tick = 0;
    const target: any = { isCrashing: false, isDestroyed: true, moveTrait: { setDisabled() {} } };
    const trait = new ParasiteableTrait(target);
    trait.infest({ rules: { organic: false }, isDestroyed: false, owner: {} }, {
        rules, getCooldownTicks: () => weapon.getCooldownTicks(),
        warhead: { rules: {}, computeDamage: (damage: number) => damage, inflictDamage: () => hits.push(tick) },
    });
    for (; tick < 31; tick++) trait[NotifyTick.onTick](target, {});
    expect(hits).toEqual([0, 15, 30]);
});
