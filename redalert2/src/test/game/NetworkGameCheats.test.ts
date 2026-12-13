import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle; this order matches the app's entry point.
import '@/game/gameobject/trait/HarvesterTrait';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { GameApi } from '@/game/api/GameApi';
import { cheatCommandsAllowed } from '@/gui/screen/game/cheatCommands';

// Task net-determinism-gate: a shared cheat flag must not change the simulation of one peer only.

const GENERAL = `[General]
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR
PrerequisiteFactory=GAWEAP
PrerequisiteBarracks=GAPILE
PrerequisiteRadar=GAAIRC
PrerequisiteTech=GATECH
PrerequisiteProc=GAREFN
BuildSpeed=.7
MultipleFactory=0.8
MinLowPowerProductionSpeed=.5
MaxLowPowerProductionSpeed=.8
LowPowerPenaltyModifier=1
WallBuildSpeedCoefficient=3.0
`;

function ticksToReady(speedCheat: boolean, isNetworkGame: boolean): number {
    const general = new GeneralRules();
    general.readIni(new IniFile(GENERAL).getSection('General') as any);
    const rules = { general, buildingRules: new Map(), infantryRules: new Map(), vehicleRules: new Map(), aircraftRules: new Map() };
    const trait = new ProductionTrait(rules as any, { value: speedCheat });
    const item = new TechnoRules(ObjectType.Vehicle, new IniFile('[MTNK]\nCost=700\n').getSection('MTNK'), 0, {});
    const queue = new ProductionQueue(QueueType.Vehicle, 10, 10);
    queue.push(item, 1, item.cost);
    const player: any = {
        credits: 1000000,
        production: { getFactoryTypeForQueueType: () => FactoryType.UnitType, getFactoryCount: () => 1, buildSpeedModifier: 1 },
    };
    const gameState = { isNetworkGame, events: { dispatch: () => undefined } };
    let ticks = 0;
    while (queue.status !== QueueStatus.Ready && ticks < 100000) {
        (trait as any).tickQueue(queue, player, gameState);
        ticks++;
    }
    return ticks;
}

describe('speed cheat', () => {
    test('AC-9: in a single-player game the speed cheat builds in 54 frames', () => {
        const ticks = ticksToReady(true, false);
        expect(ticks).toBeGreaterThanOrEqual(54);
        expect(ticks).toBeLessThanOrEqual(55);
    });

    test('AC-8: in a network game the speed cheat is ignored and the build takes its normal frames', () => {
        const normal = ticksToReady(false, true);
        expect(normal).toBeGreaterThan(100);
        expect(ticksToReady(true, true)).toBe(normal);
    });
});

describe('cheat key commands', () => {
    test('AC-10: only a single-player game with cheats enabled registers them', () => {
        expect(cheatCommandsAllowed(true, true)).toBe(true);
        expect(cheatCommandsAllowed(true, false)).toBe(false);
        expect(cheatCommandsAllowed(false, true)).toBe(false);
        expect(cheatCommandsAllowed(false, false)).toBe(false);
    });
});

describe('GameApi randomness', () => {
    const stubGame = (isNetworkGame: boolean) => ({ isNetworkGame, rules: {}, generateRandom: () => 0.25, generateRandomInt: () => 7 });

    test('AC-11: Math.random in a network game throws, for both generateRandom and generateRandomInt', () => {
        const api = new GameApi(stubGame(true), false);
        expect(() => api.generateRandom()).toThrow('would desync');
        expect(() => api.generateRandomInt(0, 9)).toThrow('would desync');
    });

    test('AC-11: a network game with the game random still works', () => {
        const api = new GameApi(stubGame(true), true);
        expect(api.generateRandom()).toBe(0.25);
        expect(api.generateRandomInt(0, 9)).toBe(7);
    });

    test('AC-12: a single-player game with useGameRandom = false keeps Math.random', () => {
        const api = new GameApi(stubGame(false), false);
        const values = new Set(Array.from({ length: 20 }, () => api.generateRandom()));
        expect(values.has(0.25)).toBe(false);
        expect(values.size).toBeGreaterThan(1);
    });
});
