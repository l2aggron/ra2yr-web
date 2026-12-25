import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Aircraft } from '@/engine/renderable/entity/Aircraft';
import { Vector3 } from 'three';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { computeObjectTint, isNeutralTint } from '@/engine/renderable/entity/unit/ObjectTint';
import { ExtraLightHelper } from '@/engine/renderable/entity/unit/ExtraLightHelper';
import { Techno } from '@/game/gameobject/Techno';
import { TeamData } from '@/game/team/TeamData';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

function fire(id: string) {
    const section = new IniFile(`[Actions]\nT=1,104,5,${id},0,0,0,0,40\n`).getSection('Actions');
    const [action] = (new TriggerReader() as any).readActions(section).actions.get('T');
    const teamData = new TeamData({} as any);
    const type = teamData.findOrAllocateTeamType('ABC');
    const other = teamData.findOrAllocateTeamType('DEF');
    const members = [90, 0, 1, 7].map(flashTicks => ({ flashTicks }));
    const teams = [
        { type, members: members.slice(0, 2) },
        { type: other, members: [members[3]] },
        { type, members: [members[2]] },
    ];
    new TriggerExecutorFactory().create(action, { name: 'test' }).execute({ teamData, teams } as any);
    return members.map(m => m.flashTicks);
}

test('AC-1 replaces the timer on every matching team', () => {
    expect(fire('ABC')).toEqual([40, 40, 40, 7]);
});
test('AC-2 unknown TeamType leaves every member alone', () => {
    expect(fire('missing')).toEqual([90, 0, 1, 7]);
});

function techno(flashTicks: number): Techno {
    return Object.assign(Object.create(Techno.prototype), {
        flashTicks, warpedOutTrait: { isActive: () => false }, cachedTraits: { tick: [] },
    });
}

test('AC-3 one decrement per update, stopping at zero', () => {
    const obj = techno(2);
    for (const expected of [1, 0, 0]) {
        obj.update(5);
        expect(obj.flashTicks).toBe(expected);
    }
});

function tint(kind: string, flashTicks: number, stage = 0) {
    const obj = {
        flashTicks,
        isBuilding: () => kind === 'building', isAircraft: () => kind === 'aircraft',
        isVehicle: () => kind === 'vehicle', isInfantry: () => kind === 'infantry',
        invulnerableTrait: { isActive: () => !!stage, tintStage: stage, tintTicks: 1, forceShielded: false },
    };
    return computeObjectTint(obj, { audioVisual: { ironCurtainColor: 0, berserkColor: 0, forceShieldColor: 0 }, colorAdd: [[0, 0, 0]] });
}

for (const kind of ['vehicle', 'aircraft', 'infantry']) {
    test(`AC-4 ${kind} switches above 1500`, () => {
        const light = new Vector3(1, 1.5, 1.501);
        const flash = tint(kind, 6);
        expect(isNeutralTint(flash)).toBe(false);
        ExtraLightHelper.applyObjectTintVxl(light, flash);
        expect(light.toArray()).toEqual([2, 2, 0.5]);
    });
}
test('AC-5 building shifts sprite light before the curtain curve', () => {
    const light = new Vector3(-0.25, 0.5, 0.75);
    ExtraLightHelper.applyObjectTintShp(light, tint('building', 3));
    expect(light.toArray()).toEqual([0.25, 1, 0.25]);
    light.setScalar(-0.75);
    ExtraLightHelper.applyObjectTintShp(light, tint('building', 2, 2));
    expect(light.x).toBe(0.5);
});
test('AC-6 idle and off phases share the unchanged tint', () => {
    const idle = tint('vehicle', 0);
    expect(isNeutralTint(idle)).toBe(true);
    for (const ticks of [0, 1, 4, 5]) expect(tint('vehicle', ticks)).toBe(idle);
});
test('AC-7 the timer is absent from the field hash', () => {
    expect(techno(2).getFieldsHash()).toBe(techno(0).getFieldsHash());
});

test('AC-4 aircraft draw restores base light after the flash', () => {
    const aircraft = Object.assign(Object.create(Aircraft.prototype), {
        plugins: [], vxlBuilders: [], updateVxlRotation() {},
        gameObject: { ...techno(2), owner: {} },
        highlightAnimRunner: { shouldUpdate: () => false },
        baseExtraLight: new Vector3(1, 1, 1), extraLight: new Vector3(1, 1, 1),
    });
    for (const ticks of [2, 2, 1]) {
        aircraft.gameObject.flashTicks = ticks;
        aircraft.update(1);
        expect(aircraft.extraLight.x).toBe(ticks === 2 ? 2 : 1);
    }
});

const res = locateGameRes();
test.skipIf(!res.dir)('AC-8 sov06lmd retains Flash Team actions', async () => {
    const map: any = loadMapFile(await loadHeadlessEngine(res.dir!), 'sov06lmd.map');
    expect(map.triggers.flatMap((t: any) => t.actions).filter((a: any) => a.type === 104)).toHaveLength(3);
}, 30000);
