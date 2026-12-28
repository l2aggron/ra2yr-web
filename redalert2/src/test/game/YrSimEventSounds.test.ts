import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventType } from '@/game/event/EventType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { RobotControlTrait } from '@/game/gameobject/trait/RobotControlTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { LandType } from '@/game/type/LandType';

const ini = new IniFile(`
[AudioVisual]
LeaveBioReactorSound= BioReactorEnter	; default sound to play when a unit leaves the bio reactor building
[ROBO]
ActivateSound= RobotTankOnline
DeactivateSound= RobotTankOffline
[YAREFN]
ResourceGatherer=yes;gs for the AI to handle the slave miner, it has to understand what makes money
ResourceDestination=yes
VoiceHarvest=SlaveMinerHarvest
DeploySound=SlaveMinerUndeploy
VoiceDeploy=SlaveMinerUnDeployVoice
`);
const tile = { rx: 4, ry: 5, z: 0 };
const fx = (soundId: string) => ({ type: EventType.TriggerSoundFx, soundId, tile });

function reactor(end: 'order' | 'sale' | 'death', mute = false) {
    const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
    if (mute) audioVisual.leaveBioReactorSound = '';
    const building = { tile, owner: {}, art: { foundation: { width: 2, height: 2 } } };
    const trait = new AbsorbTrait(building);
    const log: unknown[] = [];
    const game = {
        rules: { audioVisual },
        events: { dispatch: (e: unknown) => log.push(e) },
        map: { tiles: { getByMapCoords: () => undefined } },
        unlimboObject: (unit: any) => log.push(unit.id),
    };
    for (const id of [1, 2]) trait.store({ id, unitOrderTrait: { addTask() {} } });
    if (end === 'sale') trait[NotifyUnspawn.onUnspawn](building, game);
    else if (end === 'death') trait[NotifyDestroy.onDestroy](building, game);
    else trait.release(game);
    return log;
}

test('AC-1 unload plays once after each exit at the reactor', () => {
    expect(reactor('order')).toEqual([1, fx('BioReactorEnter'), 2, fx('BioReactorEnter')]);
});
test('AC-2 sale, death and an empty unload key release silently', () => {
    expect(reactor('sale')).toEqual([1, 2]);
    expect(reactor('death')).toEqual([1, 2]);
    expect(reactor('order', true)).toEqual([1, 2]);
});

function robot(mute = false) {
    const rules = new TechnoRules(ObjectType.Vehicle, ini.getSection('ROBO') as any, 0, {} as any);
    if (mute) rules.activateSound = rules.deactivateSound = '';
    const buildings: any[] = [];
    const obj = { name: 'ROBO', rules, tile, traits: { find: () => undefined }, owner: { buildings }, unitOrderTrait: { getTasks: () => [] } };
    const trait = new RobotControlTrait(obj);
    const log: unknown[] = [];
    const game = { map: { getObjectsOnTile: () => [] }, events: { dispatch: (e: unknown) => log.push(e) } };
    const tick = () => {
        for (let i = 0; i < 32; ++i) trait[NotifyTick.onTick](obj, game);
        return log.splice(0);
    };
    const offline = tick();
    buildings.push({ rules: { powersUnit: 'ROBO' }, buildStatus: BuildStatus.Ready, warpedOutTrait: { isActive: () => false } });
    return { offline, online: tick() };
}
test('AC-3 deactivation only on the edge', () => expect(robot().offline).toEqual([fx('RobotTankOffline')]));
test('AC-4 activation only on the edge', () => expect(robot().online).toEqual([fx('RobotTankOnline')]));
test('AC-3/4 empty keys stay silent', () => expect(robot(true)).toEqual({ offline: [], online: [] }));

function pack(overrides = {}, ...targets: LandType[]) {
    return packWith(overrides, false, targets);
}
function packWith(overrides: object, toOre: boolean, targets: LandType[]) {
    const rules = new TechnoRules(ObjectType.Building, ini.getSection('YAREFN') as any, 0, {} as any);
    const events: any[] = [];
    const game: any = { rules: { getObject: () => ({ type: ObjectType.Vehicle }) }, events: { dispatch: (e: any) => events.push(e) } };
    const task = new UndeployIntoTask(game, toOre);
    const tasks = [task, ...targets.map(landType => new MoveTask(game, { landType } as any, false))];
    const building = {
        rules: { ...rules, undeploysInto: 'SMIN', ...overrides },
        isBuilding: () => true, isVehicle: () => false, unitOrderTrait: { getTasks: () => tasks },
    };
    task.onStart(building);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe(EventType.BuildingPack);
    expect(events[0].building).toBe(building);
    return events[0].voice;
}
test('AC-5/6 pack starts with the building and its deploy voice', () => {
    expect(pack()).toBe('SlaveMinerUnDeployVoice');
    expect(pack({ voiceDeploy: undefined, voiceMove: 'Move' })).toBeUndefined();
});
test('AC-6 only a dual-role gatherer moving next to ore uses VoiceHarvest', () => {
    expect(pack({}, LandType.Tiberium)).toBe('SlaveMinerHarvest');
    expect(pack({}, LandType.Clear, LandType.Tiberium)).toBe('SlaveMinerUnDeployVoice');
    // An ore click parks beside the ore: the order says so, the move does not (GatherOrder).
    expect(packWith({}, true, [LandType.Clear])).toBe('SlaveMinerHarvest');
    expect(packWith({ voiceHarvest: undefined }, true, [LandType.Clear])).toBe('SlaveMinerUnDeployVoice');
    for (const key of ['resourceGatherer', 'resourceDestination']) {
        expect(pack({ [key]: false }, LandType.Tiberium)).toBe('SlaveMinerUnDeployVoice');
    }
});
