import { expect, test } from 'bun:test';
import { Object3D, Vector3 } from 'three';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import * as bombs from '@/engine/renderable/entity/plugin/TntFxPlugin';

function house(isInPlayerControl = false): any {
    const units: any[] = [];
    return { isInPlayerControl, units, getOwnedObjects: (includeLimbo = false) =>
        units.filter(unit => includeLimbo || !unit.limboData) };
}

function engineer(owner: any, x = 0) {
    const unit = { owner, rules: { bombSight: 4 }, position: { worldPosition: new Vector3(x, 0, 0) }, limboData: undefined as unknown };
    owner.units.push(unit);
    return unit;
}

function scene(campaign?: any[]) {
    let tick = 0;
    const clock = new bombs.BombClock(() => tick, campaign);
    return (viewer: any, owner = house(), rebuilt = false) => {
        const root = new Object3D();
        let sounds = 0;
        let left = 1000;
        let charged = rebuilt;
        const trait = { hasCharge: () => charged, getChargeOwner: () => owner,
            getTicksLeft: () => left, getInitialTicks: () => 1000 };
        const plugin = new bombs.TntFxPlugin({ position: { worldPosition: new Vector3() }, tntChargeTrait: trait },
            trait, 1, { get3DObject: () => root }, { findByObjectArt: () => ({ numImages: 8 }) },
            { getObject: () => ({}) }, clock, viewer, { playEffect() { sounds++; } }, () => {
                const node = new Object3D();
                return { setRenderOrder() {}, create3DObject() {}, getAnimProps: () => ({ rate: 1 }),
                    get3DObject: () => node, update() {}, dispose() {} };
            });
        plugin.onCreate();
        if (!rebuilt) plugin.update(tick);
        charged = true;
        return (at: number, remaining = left) => {
            tick = at;
            left = remaining;
            plugin.update(at);
            expect(sounds).toBe(1);
            return root.children.length;
        };
    };
}

test('AC-1 owner and campaign-controlled charge owner see the mark', () => {
    const viewer = house(), controlled = house(true);
    const own = scene()(viewer, viewer);
    expect(own(0)).toBe(0);
    expect(own(1)).toBe(1);
    const other = scene([viewer, controlled])({ value: viewer }, controlled);
    other(0);
    expect(other(1)).toBe(1);
});

test('AC-2 alliance alone grants neither charge nor detector visibility', () => {
    const viewer = house(), ally = house(true);
    viewer.isAllied = () => true;
    engineer(ally);
    const mark = scene()(viewer, ally);
    mark(0);
    expect(mark(1)).toBe(0);
});

test('AC-3 BombSight defaults to zero and reads the engineer radius', () => {
    const rules = (text: string) => new TechnoRules(ObjectType.Infantry,
        new IniFile('[ENGINEER]\n' + text).getSection('ENGINEER'), 0, {});
    expect(rules('').bombSight).toBe(0);
    expect(rules('BombSight=4').bombSight).toBe(4);
});

test('AC-3 strict 3D radius includes campaign detectors and excludes other houses', () => {
    const viewer = house(), controlled = house(true), enemy = house();
    engineer(enemy);
    const detector = engineer(controlled, 1023.9);
    const mark = scene([viewer, controlled, enemy])(viewer);
    mark(0);
    expect(mark(1)).toBe(1);
    detector.position.worldPosition.set(1024, 0, 0);
    expect(mark(47)).toBe(0);
    detector.position.worldPosition.set(600, 600, 600);
    expect(mark(93)).toBe(0);
});

test('AC-4 shared checks follow planting and recur every 46 ticks independently of frames and sound', () => {
    const viewer = house(), plant = scene(), first = plant(viewer), second = plant(viewer);
    const detector = engineer(viewer);
    expect(first(10)).toBe(0);
    expect(first(11)).toBe(1);
    detector.position.worldPosition.x = 2000;
    expect(first(56, 600)).toBe(1);
    expect(first(57)).toBe(0);
    detector.position.worldPosition.x = 0;
    expect(second(60)).toBe(0);
    expect(first(60)).toBe(0);
    expect(first(61)).toBe(1);
    expect(second(61)).toBe(1);
    detector.position.worldPosition.x = 2000;
    expect(second(106)).toBe(1);
    expect(first(107)).toBe(0);
    expect(second(107)).toBe(0);
});

test('AC-5 observers and absent viewers always see the mark', () => {
    for (const viewer of [undefined, { value: undefined }, { isObserver: true }]) {
        expect(scene()(viewer)(0)).toBe(1);
    }
});

test('AC-6 a detector entering limbo stops counting on recheck', () => {
    const viewer = house(), detector = engineer(viewer), mark = scene()(viewer);
    mark(0);
    expect(mark(1)).toBe(1);
    detector.limboData = {};
    expect(mark(47)).toBe(0);
});

test('AC-4 a rebuilt view of a charged object is no planting', () => {
    const viewer = house(), plant = scene(), enemy = plant(viewer), detector = engineer(viewer);
    enemy(10);
    expect(enemy(11)).toBe(1);
    detector.position.worldPosition.x = 2000;
    const own = plant(viewer, viewer, true);
    expect(own(20)).toBe(1);
    expect(enemy(21)).toBe(1);
    expect(enemy(57)).toBe(0);
    const loaded = scene()(viewer, viewer, true);
    expect(loaded(5)).toBe(1);
});
