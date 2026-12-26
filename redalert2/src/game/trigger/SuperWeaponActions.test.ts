import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { IqRules } from '../rules/IqRules';
import { EventType } from '../event/EventType';
import { expect, test } from 'bun:test';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerExecutorFactory } from './TriggerExecutorFactory';
import { SuperWeaponsTrait } from '../player/trait/SuperWeaponsTrait';
import { SuperWeapon, SuperWeaponStatus } from '../SuperWeapon';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';
import { SuperWeaponsTrait as Effects } from '../trait/SuperWeaponsTrait';
import { HouseAngerTrait } from '../trait/HouseAngerTrait';
import { NotifyTick } from '../trait/interface/NotifyTick';
import { NotifyPower } from '../trait/interface/NotifyPower';
import { Production } from '../player/production/Production';
import { computerCanBuild } from '../house/computerCanBuild';
import { digestParts } from '@/gui/save/CampaignData';
import { encode, restore } from '../snapshot';
import { ObjectType } from '@/engine/type/ObjectType';

function fixture(type = SW.MultiMissile) {
    const rule = { name: 'special', index: 0, type, rechargeTime: 1, isPowered: true };
    const house: any = { superWeaponsTrait: new SuperWeaponsTrait(), isAi: true, iq: 4,
        buildings: [], enemyHouse: {}, powerTrait: { isLowPower: () => false } };
    const calls: any[] = [];
    const game: any = {
        events: { dispatch() {} },
        rules: { superWeaponRules: new Map([[rule.name, rule]]), iq: { superWeapons: 4 } },
        map: { getTileAtWaypoint: (rx: number) => rx > 0 ? { rx, ry: 7 } : undefined },
        traits: { get: () => ({ activateSuperWeapon: (...args: any[]) => calls.push(args), hasActiveEffect: () => false }) },
        isCampaign: true, currentTick: 0, generateRandomInt: () => 1,
        world: { getAllObjects: () => [] }, getLimboObjects: () => [],
        getAllPlayers: () => [house], getCombatants: () => [house],
    };
    function act(line: string) {
        const { actions } = (new TriggerReader() as any).readActions({ entries: [['id', '1,' + line]] });
        const action = actions.get('id')[0];
        expect(action?.type).toBe(Number(line.split(',')[0]));
        const executor: any = new TriggerExecutorFactory().create(action, {});
        executor.execute(game, [], { house });
    }
    function grant(oneTime = false) {
        const weapon = new SuperWeapon(rule.name, rule, house, oneTime);
        house.superWeaponsTrait.add(weapon);
        return weapon;
    }
    return { house, game, grant, act, calls };
}

test('fixture AC-1..4 duration survives replacement and charge uses the new base', () => {
    const { act, grant, house } = fixture();
    const empty = house.superWeaponsTrait.getHash();
    act('129,11,0,0,0,0,0,100');
    expect(house.superWeaponsTrait.getHash()).toBe(empty);
    act('132,11,0,0,0,0,0,103');
    const w = grant();
    expect(w.chargeTicks).toBe(103);
    act('129,11,1,0,0,0,0,100');
    expect(w.chargeTicks).toBe(103);
    act('132,11,0,0,0,0,0,203');
    expect(w.chargeTicks).toBe(103);
    expect(w.getChargeProgress()).toBeCloseTo(100 / 203);
    for (const [percent, left] of [[0,203], [90,21], [101,21], [100,1]]) {
        act('129,11,0,0,0,0,0,' + percent);
        expect(w.chargeTicks).toBe(left);
    }
    w.pauseTimer();
    act('129,11,0,0,0,0,0,100');
    const events: any[] = [];
    const game = { events: { dispatch: (event: any) => events.push(event) } };
    expect(w.status).toBe(SuperWeaponStatus.Paused);
    w.pauseTimer();
    w.update(game);
    w.update(game);
    expect(w.chargeTicks).toBe(0);
    expect(events).toHaveLength(0);
    w.resumeTimer();
    expect(w.status).toBe(SuperWeaponStatus.Charging);
    w.update(game);
    expect(events.map(e => e.type)).toEqual([EventType.SuperWeaponReady]);
    expect(w.status).toBe(SuperWeaponStatus.Ready);
    w.resetTimer();
    expect(w.chargeTicks).toBe(203);
    house.superWeaponsTrait.remove(w.name);
    expect(grant().chargeTicks).toBe(203);
});

test('fixture AC-7 ordinary hold freezes a partial charge and resumes at the same tick', () => {
    const { grant, game } = fixture();
    const w = grant();
    w.update(game);
    const left = w.chargeTicks;
    w.pauseTimer();
    w.update(game);
    expect(w.chargeTicks).toBe(left);
    w.resumeTimer();
    w.update(game);
    expect(w.chargeTicks).toBe(left - 1);
});

for (const mode of ['held', 'ready', 'one-time']) {
    test('fixture AC-7 ' + mode + ' weapon launches after 129 at 70 percent', () => {
        const { grant, game, act, house } = fixture(SW.LightningStorm);
        const w = grant(mode === 'one-time');
        if (!w.oneTimeOnly) {
            w.chargeTicks = 1;
            w.update(game);
        }
        const effects = new Effects();
        game.traits = { get: () => effects, filter: () => [] };
        const events: any[] = [];
        game.events.dispatch = (e: any) => events.push(e);
        act('135,0,364,0,0,0,0,NA');
        if (mode === 'held') w.pauseTimer();
        act('129,11,0,0,0,0,0,70');
        expect(w.status).toBe(mode === 'held' ? SuperWeaponStatus.Paused : SuperWeaponStatus.Ready);
        expect(w.chargeTicks).toBeGreaterThan(0);
        new HouseAngerTrait()[NotifyTick.onTick](game);
        expect(events[0]?.atTile.rx).toBe(364);
        expect(house.superWeaponsTrait.has(w.name)).toBe(!w.oneTimeOnly);
    });
}

test('fixture AC-7 IQ SuperWeapons comes from the ini and gates the AI', () => {
    const { grant, game, act, house, calls } = fixture();
    game.rules.iq = new IqRules().readIni(new IniFile('[IQ]\nSuperWeapons=5').sections.get('IQ'));
    expect(game.rules.iq.superWeapons).toBe(5);
    grant(true);
    act('135,0,364,0,0,0,0,NA');
    const ai = new HouseAngerTrait();
    ai[NotifyTick.onTick](game);
    expect(calls).toHaveLength(0);
    house.iq = 5;
    game.currentTick += 106;
    ai[NotifyTick.onTick](game);
    expect(calls).toHaveLength(1);
});

test('fixture AC-11 hash distinguishes equal held timers by running and ready flags', () => {
    const { grant, house, game } = fixture();
    const w = grant();
    w.pauseTimer();
    const hash = () => house.superWeaponsTrait.getHash();
    const stopped = hash();
    w.setCharge(0);
    expect(hash()).not.toBe(stopped);
    const running = hash();
    w.resumeTimer();
    w.chargeTicks = 1;
    w.update(game);
    w.pauseTimer();
    w.setCharge(0);
    expect(hash()).not.toBe(running);
});

test('fixture AC-5,6,11 waypoint replacement, missing waypoint and clear', () => {
    const { act, house } = fixture();
    const state = house.superWeaponsTrait;
    const empty = state.getHash();
    act('135,0,364,0,0,0,0,NA');
    expect(state.superWeaponTarget.rx).toBe(364);
    expect(state.getHash()).not.toBe(empty);
    act('135,0,0,0,0,0,0,B');
    act('135,0,0,0,0,0,0,A');
    expect(state.superWeaponTarget.rx).toBe(1);
    act('136,0,0,0,0,0,0,A');
    expect(state.getHash()).toBe(empty);
});

for (const type of [SW.MultiMissile, SW.LightningStorm, SW.ParaDrop, SW.AmerParaDrop, SW.SpyPlane, SW.PsychicReveal]) {
    test('fixture AC-7,8,13 due AI step ' + SW[type], () => {
        const { house, game, grant, calls } = fixture(type);
        const w = grant();
        w.chargeTicks = 1;
        w.update(game);
        const ai = new HouseAngerTrait();
        const tick = () => ai[NotifyTick.onTick](game);
        tick();
        const tile = { rx: 5, ry: 9 };
        house.superWeaponsTrait.superWeaponTarget = tile;
        game.currentTick = 105;
        tick();
        expect(calls.length).toBe(0);
        game.currentTick++;
        tick();
        expect(calls[0]?.[0]).toBe(type);
        expect(calls[0]?.[3]).toBe(tile);
        for (const [object, key, value] of [
            [game,'isCampaign',false], [house,'isAi',false], [house,'customBotId','external'],
            [house,'iq',3], [house,'isInPlayerControl',true], [w,'status',SuperWeaponStatus.Paused],
        ] as const) {
            const old = object[key];
            object[key] = value;
            game.currentTick += 106;
            tick();
            expect(calls.length).toBe(1);
            object[key] = old;
        }
        house.enemyHouse = undefined;
        game.currentTick += 106;
        tick();
        expect(calls.length).toBe(type === SW.MultiMissile || type === SW.LightningStorm ? 1 : 2);
    });
}

for (const type of [SW.PsychicDominator, SW.GeneticConverter, SW.ForceShield]) {
    test('fixture AC-7 supplied cell skips ' + SW[type], () => {
        const { act, grant, game, calls } = fixture(type);
        const weapon = grant();
        weapon.chargeTicks = 1;
        weapon.update(game);
        act('135,0,364,0,0,0,0,NA');
        new HouseAngerTrait()[NotifyTick.onTick](game);
        expect(calls).toHaveLength(0);
        expect(weapon.status).toBe(SuperWeaponStatus.Ready);
    });
}

test('fixture AC-7 power loss stops a ready nuke until power returns', () => {
    const { act, grant, house, game, calls } = fixture();
    const weapon = grant();
    weapon.chargeTicks = 1;
    weapon.update(game);
    house.buildings.push({ superWeaponTrait: { getSuperWeapon: () => weapon },
        warpedOutTrait: { isActive: () => false } });
    const effects = new Effects();
    const ai = new HouseAngerTrait();
    act('135,0,364,0,0,0,0,NA');
    effects[NotifyPower.onPowerLow](house, game);
    ai[NotifyTick.onTick](game);
    expect(calls).toHaveLength(0);
    effects[NotifyPower.onPowerRestore](house, game);
    game.currentTick += 106;
    ai[NotifyTick.onTick](game);
    expect(calls).toHaveLength(1);
});

test('fixture AC-7 storm blocks a repeat and activation starts the next charge', () => {
    const { act, grant, game } = fixture(SW.LightningStorm);
    const effects = new Effects();
    const events: any[] = [];
    game.traits = { get: () => effects, filter: () => [] };
    game.events = { dispatch: (event: any) => events.push(event) };
    const w = grant();
    act('132,11,0,0,0,0,0,4500');
    act('135,0,364,0,0,0,0,NA');
    const ai = new HouseAngerTrait();
    act('129,11,0,0,0,0,0,100');
    w.update({ events: { dispatch() {} } });
    ai[NotifyTick.onTick](game);
    expect(events[0].atTile.rx).toBe(364);
    expect(w.chargeTicks).toBe(4500);
    act('129,11,0,0,0,0,0,100');
    w.update({ events: { dispatch() {} } });
    game.currentTick += 106;
    ai[NotifyTick.onTick](game);
    expect(events).toHaveLength(1);
    expect(w.status).toBe(SuperWeaponStatus.Ready);
});

test('fixture AC-9..11 production level is local to the game and leaves the digest intact', () => {
    const { house, game, act } = fixture();
    const types = [ObjectType.Building, ObjectType.Infantry, ObjectType.Aircraft].map((type, i) =>
        ({ type, name: ['NAIRON','TERROR','ORCA'][i], techLevel: -1, buildLimit: 1, isAvailableTo: () => true }));
    game.rules.hasObject = (name: string, kind: number) => types.some(t => t.name === name && t.type === kind);
    game.rules.getObject = (name: string) => types.find(t => t.name === name);
    const digest = () => digestParts([JSON.stringify(types)]);
    const before = digest();
    function fresh(owner = house, rules = game.rules) {
        return Object.assign(new Production(owner, 5, {}, rules, types), {
            hasFactoryFor: () => true, meetsPrerequisites: () => true, meetsStolenTech: () => true,
        });
    }
    const prod = house.production = fresh();
    const other = fresh();
    game.getAllPlayers = () => [house, { production: other }];
    const events: EventType[] = [];
    game.events.dispatch = (e: any) => events.push(e.type);
    const hash = prod.getHash();
    for (const type of types) {
        act('106,9,' + type.name.toLowerCase() + ',0,0,0,0,3');
        expect(computerCanBuild(house, type as any)).toBe(false);
        act('106,9,' + type.name + ',0,0,0,0,3');
        expect(computerCanBuild(house, type as any)).toBe(true);
        expect(prod.isAvailableForProduction(type)).toBe(true);
        expect(other.isAvailableForProduction(type)).toBe(true);
    }
    expect(events).toHaveLength(types.length);
    expect(events).toEqual(types.map(() => EventType.TechLevelChanged));
    const next = fixture();
    next.game.rules = game.rules;
    next.house.production = fresh(next.house, next.game.rules);
    expect(next.house.production.getAvailableObjects()).toEqual([]);
    expect(next.house.production.getHash()).toBe(hash);
    expect(prod.getHash()).not.toBe(hash);
    expect(digest()).toBe(before);
});

test('fixture AC-11 snapshot restores pending time, target and tech overrides', () => {
    const { act, house, game } = fixture();
    const sw = house.superWeaponsTrait;
    const empty = sw.getHash();
    act('132,11,0,0,0,0,0,4500');
    expect(sw.getHash()).not.toBe(empty);
    act('135,0,364,0,0,0,0,NA');
    const type = { name: 'ORCA', type: ObjectType.Aircraft, techLevel: -1 };
    game.rules.type = type;
    game.rules.hasObject = (_: string, kind: number) => kind === type.type;
    game.rules.getObject = () => type;
    house.production = new Production(house, 5, {}, game.rules, []);
    act('106,9,ORCA,0,0,0,0,3');
    delete house.powerTrait;
    const root: any = { gameOpts: {}, currentTick: 0, rules: game.rules, house, techLevels: game.techLevels,
        getHash() { return this.house.superWeaponsTrait.getHash() ^ this.house.production.getHash(); } };
    const beforeShield = sw.getHash();
    sw.shieldEvent = { tile: { rx: 4, ry: 5 }, tick: 17 };
    expect(sw.getHash()).not.toBe(beforeShield);
    const snapshot = encode(root);
    root.house = undefined;
    root.techLevels = undefined;
    restore(root, snapshot);
    expect(root.house.superWeaponsTrait.shieldEvent).toEqual({ tile: { rx: 4, ry: 5 }, tick: 17 });
    expect(root.house.superWeaponsTrait.superWeaponTarget.rx).toBe(364);
    expect(new SuperWeapon('special', {}, root.house).chargeTicks).toBe(4500);
    expect(root.house.production.techLevels.get(type)).toBe(3);
    expect(root.techLevels).toBe(root.house.production.techLevels);
});
