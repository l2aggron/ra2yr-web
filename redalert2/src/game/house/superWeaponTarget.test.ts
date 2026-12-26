import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';
import { GeneralRules } from '../rules/GeneralRules';
import { FactoryType } from '../rules/TechnoRules';
import { SuperWeaponRules } from '../rules/SuperWeaponRules';
import { SuperWeaponsTrait } from '../player/trait/SuperWeaponsTrait';
import { SuperWeaponsTrait as Effects } from '../trait/SuperWeaponsTrait';
import { ZoneType } from '../gameobject/unit/ZoneType';
import { recordShieldEvents } from './superWeaponTarget';
import { fireSuperWeapons } from './fireSuperWeapons';

const classes = [
    ['ConYard', 'b', { factory: FactoryType.BuildingType }],
    ['WarFactory', 'b', { factory: FactoryType.UnitType }],
    ['Power', 'b', { power: 10 }],
    ['TechCenter', 'b', { name: 'LAB' }],
    ['Engineer', 'i', { engineer: true }],
    ['Thief', 'i', { vehicleThief: true }],
    ['Harvester', 'v', { harvester: true }],
    ['MCV', 'v', { deploysInto: 'YARD' }],
    ['APC', 'v', { passengers: 1 }],
    ['BaseDefense', 'b', { isBaseDefense: true }],
    ['Plug', 'b', { isPlug: true }],
    ['Helipad', 'b', { hoverPad: true }],
    ['Temple', 'b', { isTemple: true }],
] as const;

function fixture() {
    const enemy = {}, ally = {};
    const state = new SuperWeaponsTrait();
    const house: any = { isAi: true, iq: 5, difficultyIndex: 1, enemyHouse: enemy,
        country: { isPassive: () => false }, buildings: new Set(), superWeaponsTrait: state };
    const draws: number[][] = [], objects: any[] = [], hits: any[] = [];
    const tile = (rx: number, ry = 10) => ({ rx, ry, z: 0 });
    const general = new GeneralRules();
    const ini = new IniFile('[General]\nParadropPlane=PDPLANE\nAISuperDefenseProbability=40,50,60\nAISuperDefenseFrames=9\nAISuperDefenseDistance=2\n' +
        ['Power','Factory','Barracks','Radar','Tech','Proc'].map(k => 'Prerequisite' + k + '=X\n').join('') +
        classes.map(([key], i) => 'AIIonCannon' + key + 'Value=' + [20+i,40+i,60+i]).join('\n'));
    general.readIni(ini.getSection('General') as any);
    const game: any = {
        isCampaign: true, currentTick: 12, rules: { general, ai: { buildTech: ['LAB'], buildConst: ['YARD'] }, iq: { superWeapons: 1 } },
        getAllPlayers: () => [house], getLimboObjects: () => objects.filter(o => !o.isSpawned),
        world: { getAllObjects: () => objects.filter(o => o.isSpawned).reverse() },
        alliances: { isAlliedWith: (_: any, other: any) => other === ally },
        generateRandomInt(lo: number, hi: number) { draws.push([lo, hi]); return hi; },
        traits: { get: () => ({ hasActiveEffect: () => false, activateSuperWeapon: (...args: any[]) => hits.push(args[3]) }) },
        map: { tiles: { getByMapCoords: tile, getMapSize: () => ({ width: 60, height: 60 }) },
            terrain: { getPassableSpeed: () => 1 }, isWithinBounds: (t: any) => t.rx >= 0,
            getGroundObjectsOnTile: (t: any) => objects.filter(o => o.tile.rx === t.rx && o.tile.ry === t.ry && o.isSpawned) },
        houseProduction: { base: (h: any) => ({ tile: tile(h === enemy ? 20 : 10) }) },
    };
    function add(kind: string, x: number, rules = {}, owner: any = enemy) {
        const obj: any = { id: objects.length, owner, rules, name: (rules as { name?: string }).name, tile: tile(x), isSpawned: true, isTechno: () => true,
            position: { getMapPosition: () => ({ x: obj.tile.rx * 256, y: obj.tile.ry * 256 }) },
            isBuilding: () => kind === 'b', isInfantry: () => kind === 'i', isVehicle: () => kind === 'v',
            isUnit: () => kind !== 'b', cloakableTrait: { isCloaked: () => !!obj.hidden } };
        objects.push(obj);
        return obj;
    }
    function fire(type: SW) {
        state.getAll = () => [{ rules: { type }, canFire: () => true }];
        hits.length = 0;
        fireSuperWeapons(house, game);
        return hits[0];
    }
    return { game, house, state, tile, draws, add, fire, ally };
}

for (const [index, [key, kind, rules]] of classes.entries()) {
    test('fixture AC-1,11 ' + key, () => {
        for (const d of [0, 1, 2]) {
            const { house, add, draws, fire } = fixture();
            house.difficultyIndex = d;
            const best = add(kind, 3, rules);
            add('i', 4, {}, house).hidden = true;
            expect(fire(SW.MultiMissile)).toEqual(best.tile);
            expect(draws).toEqual([[0, 30 + 20*d + index], [0, 0]]);
        }
    });
}

test('fixture AC-2,3 all owners in order, discard lower ties and keep equal maxima', () => {
    const { game, add, house, draws, fire } = fixture();
    const air = add('i', 2);
    air.hidden = true;
    air.zone = ZoneType.Air;
    add('v', 4);
    add('i', 5);
    add('v', 6, {}, house).hidden = true;
    add('b', 7, { wall: true }).wallTrait = { wallType: 15 };
    add('b', 8, { power: 10 });
    const reserve = add('i', 9);
    reserve.isSpawned = false;
    reserve.hidden = true;
    const last = add('b', 10, { power: 10 });
    add('b', -1, { power: 10 });
    expect(fire(SW.LightningStorm)).toEqual(last.tile);
    expect(draws).toEqual([[0,10],[0,12],[0,52],[0,1]]);
    game.traits.get = () => ({ hasActiveEffect: () => true });
    fire(SW.LightningStorm);
    expect(draws).toHaveLength(4);
});

test('fixture AC-4,5 enemy gate and base fallback', () => {
    const { house, add, fire, tile } = fixture();
    add('v', 2);
    add('i', 2);
    for (const type of [SW.ParaDrop, SW.AmerParaDrop, SW.SpyPlane, SW.PsychicReveal])
        expect(fire(type)).toEqual(tile(22,12));
    house.enemyHouse = undefined;
    for (const type of [SW.MultiMissile, SW.LightningStorm, SW.PsychicDominator])
        expect(fire(type)).toBeUndefined();
    expect(fire(SW.ParaDrop)).toEqual(tile(12,12));
});

for (const [type, kind, dx] of [[SW.GeneticConverter,'i',1],[SW.PsychicDominator,'v',3]] as const) {
    test('fixture AC-6..8 reverse tie and final offset ' + SW[type], () => {
        const { house, add, fire, ally } = fixture();
        const a = add(kind, 6, {}, house);
        const b = add(kind, 20, {}, ally);
        b.id = 100; // Newest centre, including immune infantry in the FootClass list.
        const airborne = add('i', 20);
        airborne.id = -4;
        airborne.zone = ZoneType.Air;
        if (kind === 'v') {
            add('i', 20, { immuneToPsionics: true });
            add('i', 20).onBridge = true;
            add('v', 20, { balloonHover: true }).id = -5;
            add('i', 20).invulnerableTrait = { isActive: () => true };
        }
        expect(fire(type)).toBeUndefined();
        const target = add('i', 5);
        // The last offset is (-1,-2) or (-1,-4) in signed 16-bit halves.
        target.tile = { rx: 5, ry: 9-dx };
        target.id = -1;
        target.onBridge = a.onBridge = kind === 'i';
        if (kind === 'i') house.enemyHouse = undefined;
        expect(fire(type)).toBe(a.tile);
        add('i', 20).id = -2;
        expect(fire(type)).toBe(b.tile);
        if (kind === 'i') {
            // The hostile on the deck cannot contribute to the newer ground centre.
            b.onBridge = true;
            expect(fire(type)).toBe(a.tile);
        }
    });
}

test('fixture AC-9 shield event, inclusive probability and strict expiry', () => {
    const { game, house, state, tile, fire, draws, add } = fixture();
    const rules = new SuperWeaponRules(0).readIni(new IniFile('[Strike]\nAIDefendAgainst=yes').getSection('Strike'));
    const effects = new Effects();
    (effects as any).activateEffect = () => {};
    const attacker = { superWeaponsTrait: { getAll: () => [{ rules, canFire: () => true, resetTimer() {} }] } };
    const hash = state.getHash();
    game.isCampaign = false;
    effects.activateSuperWeapon(rules.type!, attacker, game, tile(10), undefined);
    expect(state.getHash()).toBe(hash);
    game.isCampaign = true;
    game.generateRandomInt = (lo: number, hi: number) => { draws.push([lo,hi]); return 50; };
    const launch = (x: number) => effects.activateSuperWeapon(rules.type!, attacker, game, tile(x), undefined);
    launch(13);
    expect(draws).toEqual([]);
    launch(12);
    expect(draws).toEqual([[0,99]]);
    expect(state.getHash()).not.toBe(hash);
    game.currentTick = 20;
    expect(fire(SW.ForceShield)).toEqual(tile(10));
    game.currentTick++;
    expect(fire(SW.ForceShield)).toBeUndefined();
    house.buildings.add(add('b', 9, { power: 10 }, house));
    house.buildings.add(add('b', 11, { name: 'YARD' }, house));
    house.buildings.add(add('b', 12, { name: 'YARD' }, house));
    launch(10);
    expect(fire(SW.ForceShield)).toEqual(tile(11));
    state.shieldTarget = tile(8);
    expect(fire(SW.ForceShield)).toEqual(tile(8));
});

test('fixture AC-1,3 ground, alive, zero ties and cloak override after bounds', () => {
    const { add, draws, fire } = fixture();
    add('v', 2, { harvester: true }).isDestroyed = true;
    const zero = add('i', -1);
    expect(fire(SW.MultiMissile)).toEqual(zero.tile);
    const hidden = add('v', -2);
    hidden.hidden = true;
    expect(fire(SW.MultiMissile)).toEqual(hidden.tile);
    expect(draws).toEqual([[0,0],[0,10],[0,0]]);
});

test('fixture AC-1 walls do not outrank plain tanks', () => {
    const { add, fire } = fixture();
    add('b', 7, { wall: true });
    const tank = add('v', 8);
    expect(fire(SW.MultiMissile)).toEqual(tank.tile);
});

test('fixture AC-3 only the cloaked building draws before selection', () => {
    const { add, fire, draws } = fixture();
    add('b', 7, { wall: true }).wallTrait = { wallType: 15 };
    add('b', 8).hidden = true;
    fire(SW.MultiMissile);
    expect(draws).toEqual([[0,10],[0,0]]);
});

test('fixture AC-1 power precedes IsPlug', () => {
    const { add, fire } = fixture();
    add('b', 7, { power: 10, isPlug: true });
    const defense = add('b', 8, { isBaseDefense: true });
    expect(fire(SW.MultiMissile)).toEqual(defense.tile);
});

test('fixture AC-1 naval factory gets the ordinary building score', () => {
    const { add, fire } = fixture();
    add('b', 7, { factory: FactoryType.UnitType, naval: true });
    const yard = add('b', 8, { factory: FactoryType.BuildingType });
    expect(fire(SW.MultiMissile)).toEqual(yard.tile);
});

test('fixture AC-7 Dominator targets infantry alone', () => {
    const { add, fire } = fixture();
    const infantry = add('i', 7);
    expect(fire(SW.PsychicDominator)).toEqual(infantry.tile);
});

test('fixture AC-7 ten infantry beat an isolated tank', () => {
    const { add, fire, tile } = fixture();
    for (let i = 0; i < 10; i++) add('i', 7 + i % 2);
    add('v', 20);
    expect(fire(SW.PsychicDominator)).toEqual(tile(8));
});

test('fixture AC-9 buildings without a yard use the base centre', () => {
    const { game, house, add, tile, fire } = fixture();
    house.buildings.add(add('b', 9, { power: 10 }, house));
    game.generateRandomInt = () => 0;
    recordShieldEvents(game, tile(11));
    expect(fire(SW.ForceShield)).toEqual(tile(10));
});

test('fixture AC-9 shield events follow reverse house order', () => {
    const { game, house, tile } = fixture();
    const second = { ...house, superWeaponsTrait: new SuperWeaponsTrait() };
    game.getAllPlayers = () => [house, second];
    const recorded: unknown[] = [];
    game.generateRandomInt = () => {
        recorded.push(second.superWeaponsTrait.shieldEvent?.tile);
        return 0;
    };
    recordShieldEvents(game, tile(11));
    expect(recorded).toEqual([undefined, tile(10)]);
    expect(house.superWeaponsTrait.shieldEvent.tile).toEqual(tile(10));
});

test('fixture AC-9 neutral houses skip the shield draw', () => {
    const { game, house, tile, draws } = fixture();
    house.isNeutral = true;
    recordShieldEvents(game, tile(10));
    expect(draws).toEqual([]);
});
