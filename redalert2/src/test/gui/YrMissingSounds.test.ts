import { ChannelType } from '@/engine/sound/ChannelType';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { describe, expect, test } from 'bun:test';
// SoundHandler pulls in the order classes; load the harvester head first (import cycle, see AttackVoice.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { Coords } from '@/game/Coords';
import { EventType } from '@/game/event/EventType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { OrderFeedbackType } from '@/game/order/OrderFeedbackType';
import { DeployOrder } from '@/game/order/DeployOrder';
import { EnterBuildingTask } from '@/game/gameobject/task/EnterBuildingTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { InfiltrateBuildingTask } from '@/game/gameobject/task/InfiltrateBuildingTask';
import { PlantC4Task } from '@/game/gameobject/task/PlantC4Task';
import { MorphIntoTask } from '@/game/gameobject/task/morph/MorphIntoTask';
import { ObjectType } from '@/engine/type/ObjectType';
import { deployKeyFeedback } from '@/game/order/DeployOrder';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

// Task yr-missing-yr-sounds, group A: a recording sink stands in for the world sound and the UI sound channel.
const AUDIO_VISUAL = {
    psychicDominatorActivateSound: 'PsychicDominatorActivate',
    psychicRevealActivateSound: 'PsychicRevealActivate',
    geneticMutatorActivateSound: 'GeneticMutatorActivate',
    enterGrinderSound: 'GrinderGrinding',
    enterBioReactorSound: 'BioReactorEnter',
};

function setup(bridgeElevation?: number) {
    const world: { key: any; position: any }[] = [];
    const ui: string[] = [];
    const game = {
        rules: { audioVisual: AUDIO_VISUAL },
        map: { tileOccupation: { getBridgeOnTile: () => (bridgeElevation === undefined ? undefined : { tileElevation: bridgeElevation }) } },
    };
    const worldSound = { playEffect: (key: any, position: any) => { world.push({ key, position }); } };
    const player = { name: 'me' };
    const sound = { play: (name: string) => { ui.push(name); } };
    const handler: any = new SoundHandler(game, worldSound, { play: () => undefined }, sound, undefined, { addSystemMessage: () => undefined }, { get: () => '' }, player);
    return { handler, world, ui, player };
}
const tile = { rx: 6, ry: 7, z: 0, dx: 6, dy: 13, onBridgeLandType: undefined };
const launch = (handler: any, target: SuperWeaponType, noSfxWarning: boolean, superWeaponRules?: any) =>
    handler.handleGameEvent({ type: EventType.SuperWeaponActivate, target, owner: {}, atTile: tile, noSfxWarning, superWeaponRules });
const cellCentre = Coords.tile3dToWorld(6.5, 7.5, 0);

describe('super weapon launch sounds', () => {
    test('AC-4: Psychic Dominator plays at the target cell centre', () => {
        const { handler, world } = setup();
        launch(handler, SuperWeaponType.PsychicDominator, false);
        expect(world).toEqual([{ key: 'PsychicDominatorActivate', position: cellCentre }]);
    });
    test('AC-5: Psychic Reveal plays at the target cell centre', () => {
        const { handler, world } = setup();
        launch(handler, SuperWeaponType.PsychicReveal, false);
        expect(world).toEqual([{ key: 'PsychicRevealActivate', position: cellCentre }]);
    });
    test('AC-6: noSfxWarning mutes neither of them', () => {
        const { handler, world } = setup();
        launch(handler, SuperWeaponType.PsychicDominator, true);
        launch(handler, SuperWeaponType.PsychicReveal, true);
        expect(world.map((w) => w.key)).toEqual(['PsychicDominatorActivate', 'PsychicRevealActivate']);
    });
    test('AC-7: Force Shield plays its StartSound at the deck height on a bridge cell', () => {
        const { handler, world } = setup(4);
        launch(handler, SuperWeaponType.ForceShield, false, { startSound: 'ForceShieldStarting' });
        expect(world).toHaveLength(1);
        expect(world[0].key).toBe('ForceShieldStarting');
        expect(world[0].position).toEqual(Coords.tile3dToWorld(6.5, 7.5, 4));
        expect(world[0].position).not.toEqual(cellCentre);
    });
    test('the Genetic Mutator plays at the deck height on a bridge cell', () => {
        const { handler, world } = setup(4);
        launch(handler, SuperWeaponType.GeneticConverter, false);
        expect(world).toEqual([{ key: 'GeneticMutatorActivate', position: Coords.tile3dToWorld(6.5, 7.5, 4) }]);
    });
    test('SPEC-SND-4: the fade uses SpecialSound at the launch position', () => {
        const { handler, world } = setup(4);
        const superWeaponRules = { startSound: 'Start', specialSound: 'Fade' };
        launch(handler, SuperWeaponType.ForceShield, false, superWeaponRules);
        handler.handleGameEvent({ type: EventType.ForceShieldFade, atTile: tile, owner: {}, superWeaponRules });
        expect(world.map(w => w.key)).toEqual(['Start', 'Fade']);
        expect(world[1].position).toEqual(world[0].position);
    });
    test('a Force Shield type without StartSound stays silent', () => {
        const { handler, world } = setup();
        launch(handler, SuperWeaponType.ForceShield, false, {});
        expect(world).toEqual([]);
    });
});

describe('infantry entering a building', () => {
    const enter = (handler: any, entrant: any, building: any) => handler.handleGameEvent({ type: EventType.EnterObject, target: building, source: entrant, playsEnterSound: true });
    const infantry = { isInfantry: () => true, position: { worldPosition: { x: 1, y: 2, z: 3 } }, owner: {} };
    const vehicle = { isInfantry: () => false, position: { worldPosition: { x: 4, y: 5, z: 6 } }, owner: {} };
    const building = (rules: any) => ({ isBuilding: () => true, rules });
    test('AC-8: an infantryman entering a Grinding building plays GrinderGrinding at the entrant', () => {
        const { handler, world } = setup();
        enter(handler, infantry, building({ grinding: true }));
        expect(world).toEqual([{ key: 'GrinderGrinding', position: infantry.position.worldPosition }]);
    });
    test('AC-9: a vehicle entering a Grinding building plays nothing', () => {
        const { handler, world } = setup();
        enter(handler, vehicle, building({ grinding: true }));
        expect(world).toEqual([]);
    });
    test('AC-10: an infantryman entering an InfantryAbsorb building plays BioReactorEnter at the entrant', () => {
        const { handler, world } = setup();
        enter(handler, infantry, building({ infantryAbsorb: true }));
        expect(world).toEqual([{ key: 'BioReactorEnter', position: infantry.position.worldPosition }]);
    });
    test('entering a transport or a plain building plays nothing', () => {
        const { handler, world } = setup();
        enter(handler, infantry, building({}));
        enter(handler, infantry, { isBuilding: () => false, rules: { grinding: true } });
        expect(world).toEqual([]);
    });
});

describe('deploy voice and offline select voice', () => {
    const unit = (rules: any, extra: any = {}) => ({ rules, owner: undefined, isDestroyed: false, ...extra });
    test('AC-11: a deploy order speaks the unit VoiceDeploy', () => {
        const { handler, ui } = setup();
        handler.handleOrderPushed(unit({ voiceDeploy: 'SlaveMinerDeployVoice' }), 1, OrderFeedbackType.Deploy);
        expect(ui).toEqual(['SlaveMinerDeployVoice']);
    });
    test('AC-12: no VoiceDeploy means silence, with no fallback to the move voice', () => {
        const { handler, ui } = setup();
        handler.handleOrderPushed(unit({ voiceMove: 'Move', voiceSelect: 'Select' }), 1, OrderFeedbackType.Deploy);
        expect(ui).toEqual([]);
    });
    test('an order pushed with nothing selected plays nothing and does not throw', () => {
        const { handler, ui } = setup();
        expect(() => handler.handleOrderPushed(undefined, 1, OrderFeedbackType.None)).not.toThrow();
        expect(ui).toEqual([]);
    });
    test('AC-11: DeployOrder carries the Deploy feedback type', () => {
        expect(new DeployOrder({}, true).feedbackType).toBe(OrderFeedbackType.Deploy);
        expect(new DeployOrder({}, false).feedbackType).toBe(OrderFeedbackType.Deploy);
    });
    const select = (handler: any, u: any, player: any) => handler.handleSelectionChangeEvent({ selection: [{ ...u, owner: player }] });
    test('AC-13: selecting an offline robot plays VoiceSelectDeactivated', () => {
        const { handler, ui, player } = setup();
        select(handler, unit({ voiceSelect: 'RobotTankSelect', voiceSelectDeactivated: 'RobotTankSelectDeactivated' }, { robotControlTrait: { isOffline: () => true } }), player);
        expect(ui).toEqual(['RobotTankSelectDeactivated']);
    });
    test('AC-13: an online robot plays its normal VoiceSelect', () => {
        const { handler, ui, player } = setup();
        select(handler, unit({ voiceSelect: 'RobotTankSelect', voiceSelectDeactivated: 'RobotTankSelectDeactivated' }, { robotControlTrait: { isOffline: () => false } }), player);
        expect(ui).toEqual(['RobotTankSelect']);
    });
    test('AC-14: an offline unit without the key plays nothing on select', () => {
        const { handler, ui, player } = setup();
        select(handler, unit({ voiceSelect: 'RobotTankSelect' }, { robotControlTrait: { isOffline: () => true } }), player);
        expect(ui).toEqual([]);
    });
    test('the enslaved voice outranks the offline one', () => {
        const { handler, ui, player } = setup();
        const slave = unit({ voiceSelect: 'S', voiceSelectEnslaved: 'SE', voiceSelectDeactivated: 'SD' }, {
            slaveOwnerMiner: { isDestroyed: false, isSpawned: true }, robotControlTrait: { isOffline: () => true },
        });
        select(handler, slave, player);
        expect(ui).toEqual(['SE']);
    });
});

describe('building placement sounds', () => {
    const place = (handler: any, deployedFrom?: any) =>
        handler.handleGameEvent({ type: EventType.BuildingPlace, target: { owner: {}, name: 'YAREFN' }, deployedFrom });
    test('AC-15: a morph plays the deploying vehicle DeploySound instead of BuildingSlam', () => {
        const { handler, world } = setup();
        place(handler, { rules: { deploySound: 'SlaveMinerDeploy' } });
        expect(world.map((w) => w.key)).toEqual(['SlaveMinerDeploy']);
    });
    test('a morphing vehicle without a DeploySound is silent', () => {
        const { handler, world } = setup();
        place(handler, { rules: {} });
        expect(world).toEqual([]);
    });
    test('AC-16: sidebar placement plays BuildingSlam', () => {
        const { handler, world } = setup();
        place(handler);
        expect(world.map((w) => w.key)).toEqual([SoundKey.BuildingSlam]);
    });
});

describe('which entry tasks flag the enter sound', () => {
    // Drive the real task's tick with the entrant already on the building's cell and read the dispatched event.
    const enterWith = (make: (game: any, target: any) => EnterBuildingTask) => {
        const events: any[] = [];
        const target: any = { isDestroyed: false, invulnerableTrait: { isActive: () => false }, c4ChargeTrait: { setCharge: () => undefined }, rules: {}, owner: {}, absorbTrait: { store: () => undefined } };
        const known: any = {
            events: { dispatch: (e: any) => events.push(e) },
            map: { tileOccupation: { isTileOccupiedBy: () => true } },
            rules: { combatDamage: { c4Delay: 1 } },
            areFriendly: () => true,
            limboObject: () => undefined,
            getUnitSelection: () => ({ getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }) }),
            sellTrait: { sell: () => undefined, computeRefundValue: () => 1 },
            unspawnObject: () => undefined,
            gameOpts: {},
            traits: { get: () => ({ addEventForPlayer: () => undefined }) },
        };
        // Any other game call a task's onEnter makes is a no-op: only the dispatched events matter here.
        const game: any = new Proxy(known, { get: (o, k) => (k in o ? o[k] : () => undefined) });
        const task: any = make(game, target);
        task.isAllowed = () => true;
        const entrant: any = { moveTrait: { isDisabled: () => false }, tile: {}, owner: {} };
        task.onTick(entrant);
        return events.filter((e) => e.type === EventType.EnterObject);
    };
    test('grinder and bio-reactor absorb entries flag the sound, once', () => {
        expect(enterWith((g, t) => new EnterRecyclerTask(g, t)).map((e) => e.playsEnterSound)).toEqual([true]);
        expect(enterWith((g, t) => new AbsorbIntoBuildingTask(g, t)).map((e) => e.playsEnterSound)).toEqual([true]);
    });
    test('capture, infiltrate and C4 entries never flag the sound', () => {
        for (const make of [
            (g: any, t: any) => new CaptureBuildingTask(g, t),
            (g: any, t: any) => new InfiltrateBuildingTask(g, t),
            (g: any, t: any) => new PlantC4Task(g, t),
        ]) {
            const events = enterWith(make);
            expect(events.length).toBeGreaterThan(0);
            expect(events.every((e) => e.playsEnterSound === false)).toBe(true);
        }
    });
    test('the handler stays silent on an unflagged entry', () => {
        const { handler, world } = setup();
        handler.handleGameEvent({ type: EventType.EnterObject, target: { isBuilding: () => true, rules: { grinding: true } }, source: { isInfantry: () => true, position: { worldPosition: {} }, owner: {} } });
        expect(world).toEqual([]);
    });
});

describe('deploy key feedback', () => {
    const building = { isInfantry: () => false, isVehicle: () => false, isBuilding: () => true, rules: { undeploysInto: 'SMIN' }, owner: {} };
    const smin = (canPlace: boolean) => ({
        isInfantry: () => false, isVehicle: () => true, isBuilding: () => false, rules: { deploysInto: 'YAREFN' }, owner: {},
        moveTrait: {}, tile: {},
    });
    const game = (canPlace: boolean): any => ({ getConstructionWorker: () => ({ canPlaceAt: () => canPlace }) });
    test('a refinery with UndeploysInto is silent on D', () => {
        expect(deployKeyFeedback(game(true), building)).toBe(OrderFeedbackType.None);
    });
    test('a slave miner on a cell it cannot deploy on is silent', () => {
        expect(deployKeyFeedback(game(false), smin(false))).toBe(OrderFeedbackType.None);
    });
    test('a slave miner that can deploy speaks', () => {
        expect(deployKeyFeedback(game(true), smin(true))).toBe(OrderFeedbackType.Deploy);
    });
    test('no selection is silent', () => {
        expect(deployKeyFeedback(game(true), undefined)).toBe(OrderFeedbackType.None);
    });
    test("an enemy's slave miner is silent on D, the owner's speaks", () => {
        const unit = smin(true);
        expect(deployKeyFeedback(game(true), unit, {})).toBe(OrderFeedbackType.None);
        expect(deployKeyFeedback(game(true), unit, unit.owner)).toBe(OrderFeedbackType.Deploy);
    });
});

describe('MorphIntoTask deploy event', () => {
    test('AC-15: a vehicle morphing into a building dispatches BuildingPlaceEvent carrying deployedFrom', () => {
        const events: any[] = [];
        const placed: any = { healthTrait: {}, startBuildup: () => undefined };
        const unit: any = {
            isBuilding: () => false, isVehicle: () => true, tile: {}, owner: {}, rules: {}, purchaseValue: 1,
            healthTrait: { health: 5 }, dispose: () => undefined, parasiteableTrait: undefined,
        };
        const game: any = {
            getUnitSelection: () => ({ isSelected: () => false, getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }) }),
            getConstructionWorker: () => ({ canPlaceAt: () => true, placeAt: () => [placed] }),
            unspawnObject: () => undefined,
            events: { dispatch: (e: any) => events.push(e) },
        };
        const task: any = new MorphIntoTask(game);
        task.morphInto = { type: ObjectType.Building, name: 'YAREFN' };
        expect(task.onTick(unit)).toBe(true);
        const place = events.find((e) => e.type === EventType.BuildingPlace);
        expect(place.target).toBe(placed);
        expect(place.deployedFrom).toBe(unit);
    });
});

describe('yr-voice-feedback: a hit below half strength makes the local player\'s unit cry out', () => {
    // Retail 0x701900 case 2 (gamemd.exe.c:635635-635648); the states come from 0x5F5390 (c:418891-418907).
    const cries = (hit: { prev: number; now: number; max?: number; mine?: boolean; feedback?: string[] }, roll = 0) => {
        const { handler, world, player } = setup();
        handler.game.rules = { audioVisual: { conditionRed: 0.25, conditionYellow: 0.5 } };
        const max = hit.max ?? 125;
        const target = {
            isBuilding: () => false,
            rules: { voiceFeedback: hit.feedback ?? ['GIFear'] },
            owner: hit.mine === false ? {} : player,
        };
        const random = Math.random;
        Math.random = () => roll;
        try {
            handler.handleGameEvent({
                type: EventType.InflictDamage, target, damageHitPoints: hit.prev - hit.now,
                prevHitPoints: hit.prev, hitPoints: hit.now, maxHitPoints: max,
            });
        }
        finally {
            Math.random = random;
        }
        return world.map((w) => (w.position === target ? w.key : 'elsewhere'));
    };
    test('AC-1: from half (125 >> 1 = 62) to below it, at the unit', () => {
        expect(cries({ prev: 125, now: 61 })).toEqual(['GIFear']);
        expect(cries({ prev: 62, now: 61 })).toEqual(['GIFear']);
    });
    test('AC-1: 30 rolls of 100', () => {
        expect(cries({ prev: 125, now: 61 }, 0.299)).toEqual(['GIFear']);
        expect(cries({ prev: 125, now: 61 }, 0.3)).toEqual([]);
    });
    test('AC-2: no crossing, no cry', () => {
        expect(cries({ prev: 125, now: 62 })).toEqual([]);
        expect(cries({ prev: 61, now: 50 })).toEqual([]);
    });
    test('AC-2: a hit that kills or crosses ConditionRed is silent', () => {
        expect(cries({ prev: 125, now: 0 })).toEqual([]);
        expect(cries({ prev: 125, now: 31 })).toEqual([]);
        expect(cries({ prev: 125, now: 32 })).toEqual(['GIFear']);
    });
    test('AC-2: another house\'s unit, or a type without the key', () => {
        expect(cries({ prev: 125, now: 61, mine: false })).toEqual([]);
        expect(cries({ prev: 125, now: 61, feedback: [] })).toEqual([]);
    });
});

describe('building pack sounds', () => {
    const ini = new IniFile(`
[YAREFN]
UndeploysInto=SMIN
DeploySound=SlaveMinerUndeploy
VoiceDeploy=SlaveMinerUnDeployVoice
`);
    const rules = new TechnoRules(ObjectType.Building, ini.getSection('YAREFN') as any, 0, {} as any);
    const pack = (building: any, voice?: string) => ({ type: EventType.BuildingPack, building, voice });

    test('AC-5 even another house hears the building DeploySound without a voice', () => {
        const { handler, world, ui } = setup();
        const building = { rules, owner: {} };
        handler.handleGameEvent(pack(building, rules.voiceDeploy));
        expect(world).toEqual([{ key: 'SlaveMinerUndeploy', position: building }]);
        expect(ui).toEqual([]);
    });
    test('AC-6 the owner hears the chosen voice only when present', () => {
        const { handler, player, ui } = setup();
        const building = { rules, owner: player };
        handler.handleGameEvent(pack(building, rules.voiceDeploy));
        handler.handleGameEvent(pack(building, 'Harvest'));
        handler.handleGameEvent(pack(building));
        expect(ui).toEqual(['SlaveMinerUnDeployVoice', 'Harvest']);
    });
    test('AC-7 only the same building waits, with one pending voice', () => {
        const { handler, player, world } = setup();
        const building = { rules: { ...rules, voiceMove: 'Move' }, owner: player, isSpawned: true };
        const calls: string[] = [];
        let playing = true;
        handler.sound.play = (name: string, channel: ChannelType) => {
            expect(channel).toBe(ChannelType.Effect);
            calls.push(name);
            return { isPlaying: () => playing };
        };
        handler.handleOrderPushed(building, undefined, OrderFeedbackType.Move);
        handler.handleGameEvent(pack(building, 'Harvest'));
        handler.handleGameEvent(pack(building, rules.voiceDeploy));
        handler.handleGameEvent(pack({ ...building }, 'Other'));
        expect(calls).toEqual(['Move', 'Other']);
        expect(world).toHaveLength(3);
        handler.updateSounds();
        expect(calls).toEqual(['Move', 'Other']);
        playing = false;
        handler.updateSounds();
        handler.updateSounds();
        expect(calls).toEqual(['Move', 'Other', 'SlaveMinerUnDeployVoice']);
        // A building lost while its order voice plays says nothing more.
        for (const lost of [{ isSpawned: false }, { owner: {} }]) {
            const gone = { ...building };
            calls.length = 0;
            playing = true;
            handler.lastFeedbackTime = undefined;
            handler.handleOrderPushed(gone, undefined, OrderFeedbackType.Move);
            handler.handleGameEvent(pack(gone, 'Harvest'));
            Object.assign(gone, lost);
            playing = false;
            handler.updateSounds();
            expect(calls).toEqual(['Move']);
        }
    });
});

import { AudioVisualRules } from '@/game/rules/AudioVisualRules';

test('9.13 AC-1 and 9.13 AC-2 wall sounds play at the bunker', () => {
    const { handler, world } = setup();
    const ini = new IniFile('[AudioVisual]\nBunkerWallsUpSound=Raise\nBunkerWallsDownSound=Lower');
    handler.game.rules.audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
    const building = { position: { worldPosition: cellCentre } };
    for (const up of [true, false]) handler.handleGameEvent({ type: EventType.BunkerWalls, building, up });
    expect(world).toEqual([{ key: 'Raise', position: cellCentre }, { key: 'Lower', position: cellCentre }]);
});
