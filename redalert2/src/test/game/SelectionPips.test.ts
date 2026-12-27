import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { PipColor } from '@/game/type/PipColor';
import * as pips from '@/engine/renderable/entity/occupantPips';

// Selection keys from rulesmd.ini plus a non-stock wrap value.
const ini = new IniFile(`[MIND]
PipScale=MindControl
[YAPSYT]
PipScale=MindControl
PipsDrawForAll=yes
[HARV]
Storage=40
PipScale=Tiberium
[FV]
Passengers=1
Gunner=yes
PipScale=Passengers
[ORCA]
PipScale=Ammo
[MOD]
PipWrap=4
`);
function actor(name: string, type = ObjectType.Vehicle) {
    return {
        rules: new TechnoRules(type, ini.getSection(name), 0, {}),
        isVehicle: () => type === ObjectType.Vehicle,
        isBuilding: () => type === ObjectType.Building,
        isInfantry: () => type === ObjectType.Infantry,
    };
}
const frames = (object: Parameters<typeof pips.selectionPips>[0], opaque = false) =>
    pips.selectionPips(object, opaque).map(pip => pip.frame);
function controller(tower = false) {
    const mindControlOverload = { count: [3, 6], damage: [0, 50], frames: [30, 60] };
    const object = {
        ...(tower ? actor('YAPSYT', ObjectType.Building) : actor('MIND')),
        applyRockingSpeed() {},
        armedTrait: { rules: { combatDamage: { mindControlOverload } } },
    };
    return { ...object, mindControllerTrait: new MindControllerTrait(object as any, 3, !tower) };
}

test('AC-1 reads selection keys and defaults', () => {
    expect(actor('YAPSYT', ObjectType.Building).rules.pipsDrawForAll).toBe(true);
    expect(actor('MIND').rules.pipsDrawForAll).toBe(false);
    expect(actor('MIND').rules.pipScale).toBe('MindControl');
    expect(actor('FV').rules.pipScale).toBe('Passengers');
    expect(actor('ORCA').rules.pipWrap).toBe(0);
    expect(actor('MOD').rules.pipWrap).toBe(4);
});
test('AC-2 both controllers show held and free slots', () => {
    for (const object of [controller(), controller(true)]) {
        expect(frames(object)).toEqual([0, 0, 0]);
        object.mindControllerTrait.getTargets().push({} as any);
        expect(frames(object)).toEqual([1, 0, 0]);
    }
});
test('AC-3 overload flashes on the hit through tick nine only', () => {
    const object = controller();
    const trait = object.mindControllerTrait;
    trait.getTargets().push(...Array(4).fill({}));
    const game = { generateRandom: () => 0, rules: object.armedTrait.rules, events: { dispatch() {} } };
    const tick = () => trait[NotifyTick.onTick](object as any, game);
    for (let i = 0; i < 30; i++) tick();
    expect(frames(object)).toEqual([1, 1, 1, 4]);
    for (let i = 0; i < 10; i++) {
        tick();
        expect(frames(object)).toEqual([1, 1, 1, 3]);
    }
    tick();
    expect(frames(object)).toEqual([1, 1, 1, 4]);
});
test('AC-4 only a building can opt into public pips', () => {
    const tower = controller(true);
    const tank = controller();
    expect(frames(tower, true)).toEqual([0, 0, 0]);
    tower.rules.pipsDrawForAll = false;
    tank.rules.pipsDrawForAll = true;
    expect(frames(tower, true)).toEqual([]);
    expect(frames(tank, true)).toEqual([]);
});
test('AC-4 a building that can be garrisoned shows its occupants to everyone', () => {
    const house = { ...actor('YAPSYT', ObjectType.Building), garrisonTrait: { units: [{ rules: { occupyPip: 11 } }] } };
    house.rules.pipsDrawForAll = false;
    house.rules.maxNumberOccupants = 2;
    expect(frames(house, true)).toEqual([]);
    house.rules.canBeOccupied = true;
    expect(frames(house, true)).toEqual([11, 6]);
});
test('AC-5 gems then ore round independently at 9%, 10% and 90%', () => {
    const object = actor('HARV');
    object.rules.storage = 100;
    const row = (gems: number, ore: number) => frames({ ...object, harvesterTrait: { gems, ore } });
    expect(row(9, 9)).toEqual([0, 0, 0, 0, 0]);
    expect(row(10, 10)).toEqual([5, 2, 0, 0, 0]);
    expect(row(90, 10)).toEqual([5, 5, 5, 5, 5]);
    expect(row(0, 90)).toEqual([2, 2, 2, 2, 2]);
    expect(frames({ ...actor('HARV', ObjectType.Infantry), harvesterTrait: { gems: 20, ore: 0 } })).toEqual([5, 5, 0]);
});
const passenger = (vehicle: boolean, size: number, pip = PipColor.Green) =>
    ({ isVehicle: () => vehicle, rules: { size, pip } });
test('AC-6 spawns precede passengers at the same origin, passengers override scale', () => {
    const object = actor('ORCA');
    object.rules.spawnsNumber = 2;
    object.rules.passengers = 6;
    const units = [passenger(true, 3), passenger(false, 2), passenger(false, 1, PipColor.Red)];
    const row = pips.selectionPips({ ...object, ammo: 1, airSpawnTrait: { availableSpawns: 1 }, transportTrait: { units } }, false);
    expect(row.map(p => p.frame)).toEqual([1, 0, 5, 3, 3, 1, 3, 4]);
    expect(row.map(p => p.slot)).toEqual([0, 1, 0, 1, 2, 3, 4, 5]);
});
test('AC-7 two empty seats follow the gunner', () => {
    const object = actor('FV');
    object.rules.passengers = 3;
    expect(pips.selectionPips({ ...object, transportTrait: { units: [passenger(false, 1)] } }, false)
        .map(p => p.slot)).toEqual([0, 3, 4]);
});
test('AC-8 ammo follows the scale even on a vehicle', () => {
    expect(frames({ ...actor('ORCA'), ammo: 2 })).toEqual([13, 13]);
    expect(frames({ ...actor('ORCA'), ammo: 0 })).toEqual([]);
    expect(frames({ ...actor('MOD', ObjectType.Aircraft), ammo: 2 })).toEqual([]);
});
