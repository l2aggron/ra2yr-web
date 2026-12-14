import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game, GameStatus } from '@/game/Game';
import { Alliances } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';

// Task yr-defeat-check-every-frame (yr-port 5.5ce), SPEC-END-1. Retail
// LogicClass::Update 0x55AFB0 calls HouseClass::Update for every house at the
// end of the frame, after the object logic (asm:614110-614129).
// HouseClass::Update 0x4F8440 runs the defeat check at 0x4F8E86 with no timer
// and skips frame 0 (asm:443026-443100). These tests drive the real
// Game.update, checkGameEndConditions and updateDefeatedPlayers; only the
// collaborators around them are stubs.

const PLAYABLE = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

let nextId = 0;
function asset(type: ObjectType, name: string, opts: { insignificant?: boolean; limboData?: any } = {}): any {
    return {
        id: `obj${nextId++}`,
        name,
        type,
        rules: { insignificant: !!opts.insignificant },
        limboData: opts.limboData,
        isDestroyed: false,
        isBuilding: () => type === ObjectType.Building,
    };
}

/** A started Game with two AI combatants, Red and Blue, and no local player. */
function makeGame(opts: { shortGame?: boolean } = {}) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const red = new Player('Red', PLAYABLE, 0);
    const blue = new Player('Blue', PLAYABLE, 1);
    red.isAi = true;
    blue.isAi = true;
    playerList.addPlayer(red);
    playerList.addPlayer(blue);
    const game: any = Object.create(Game.prototype);
    game.teams = [];
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game.botManager = { update: () => undefined };
    game.updatableObjects = new Set();
    game.traits = { filter: () => [] };
    game.localPlayer = undefined;
    game.unitSelection = { getSelectedUnits: () => [] };
    game.afterTickCallbacks = [];
    game.triggers = { update: () => undefined };
    game.countdownTimer = { update: () => undefined };
    game.currentTick = 0;
    game.currentTime = 0;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.isNetworkGame = false;
    game.gameOpts = { shortGame: !!opts.shortGame, humanPlayers: [], aiPlayers: [{}, {}] };
    game.rules = {
        general: { baseUnit: ['AMCV', 'SMCV'] },
        audioVisual: { savourDelay: 0.1 },
        ai: { buildRefineries: ['NAREFN', 'GAREFN', 'YAREFN'] },
    };
    game.events = { dispatch: () => undefined };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    // end() draws the score-screen bonus of each house that is not defeated (5.5cx).
    game.generateRandomInt = (min: number) => min;
    let ends = 0;
    let flags = 0;
    game.onEnd.subscribe(() => { ends++; });
    game.onResultFlagged.subscribe(() => { flags++; });
    return { game, red, blue, endCount: () => ends, flagCount: () => flags };
}

/** Gives both players a significant building; returns Red's. */
function arm(red: Player, blue: Player) {
    const redHq = asset(ObjectType.Building, 'GAPOWR');
    red.addOwnedObject(redHq);
    blue.addOwnedObject(asset(ObjectType.Building, 'NAPOWR'));
    return redHq;
}

describe('SPEC-END-1: the defeat check runs every tick after tick 0, after the objects', () => {
    for (const ticksBefore of [3, 9]) {
        test(`AC-1: a combatant with no asset left is defeated on the next update (tick ${ticksBefore}, ${ticksBefore % 15} mod 15)`, () => {
            const { game, red, blue } = makeGame();
            const redHq = arm(red, blue);
            for (let i = 0; i < ticksBefore; i++) {
                game.update();
            }
            expect(game.currentTick).toBe(ticksBefore);
            expect(red.defeated).toBe(false);
            red.removeOwnedObject(redHq);
            game.update();
            expect(red.defeated).toBe(true);
            expect(blue.defeated).toBe(false);
        });
    }

    /** An updatable object that removes Red's last asset inside its own update, once armed. */
    function killerSetup() {
        const env = makeGame();
        const redHq = arm(env.red, env.blue);
        let armed = false;
        env.game.updatableObjects.add({
            isSpawned: true,
            update: () => {
                if (armed) {
                    env.red.removeOwnedObject(redHq);
                    armed = false;
                }
            },
        });
        for (let i = 0; i < 4; i++) {
            env.game.update();
        }
        return { ...env, arm: () => { armed = true; } };
    }

    test('AC-2: an object update that destroys the last asset defeats the owner within the same tick', () => {
        const { game, red, arm: fire } = killerSetup();
        expect(red.defeated).toBe(false);
        const tick = game.currentTick;
        fire();
        game.update();
        expect(game.currentTick).toBe(tick + 1);
        expect(red.defeated).toBe(true);
    });

    // 5.5ck SPEC-END-22: the defeat flags the result within the same tick;
    // the match ends SavourDelay x 900 = 90 ticks later.
    test('AC-3: that defeat flags the result within the same tick, once, and ends the match 90 ticks later', () => {
        const { game, endCount, flagCount, arm: fire } = killerSetup();
        expect(flagCount()).toBe(0);
        const deathTick = game.currentTick;
        fire();
        game.update();
        expect(flagCount()).toBe(1);
        expect(game.resultFlagTick).toBe(deathTick);
        expect(game.status).toBe(GameStatus.Started);
        expect(endCount()).toBe(0);
        while (game.currentTick < deathTick + 90) {
            game.update();
        }
        expect(endCount()).toBe(0);
        game.update();
        expect(game.status).toBe(GameStatus.Ended);
        expect(endCount()).toBe(1);
        expect(flagCount()).toBe(1);
        game.update();
        expect(endCount()).toBe(1);
    });

    test('AC-4: tick 0 runs no defeat check, tick 1 does', () => {
        const { game, red, blue } = makeGame();
        blue.addOwnedObject(asset(ObjectType.Building, 'NAPOWR'));
        expect(game.currentTick).toBe(0);
        game.update();
        expect(red.defeated).toBe(false);
        expect(game.status).toBe(GameStatus.Started);
        game.update();
        expect(red.defeated).toBe(true);
    });

    test('AC-5: an ended match runs no defeat check', () => {
        const { game, red, blue } = makeGame();
        arm(red, blue);
        game.update();
        game.update();
        let calls = 0;
        const original = game.checkGameEndConditions;
        game.checkGameEndConditions = function (this: any) {
            calls++;
            return original.call(this);
        };
        game.update();
        expect(calls).toBe(1);
        game.end();
        calls = 0;
        for (let i = 0; i < 20; i++) {
            game.update();
        }
        expect(calls).toBe(0);
    });

    test('AC-5: a trigger that ends the match mid-tick stops the check in that tick', () => {
        const { game, red, blue } = makeGame();
        arm(red, blue);
        game.update();
        let calls = 0;
        const original = game.checkGameEndConditions;
        game.checkGameEndConditions = function (this: any) {
            calls++;
            return original.call(this);
        };
        game.triggers = { update: (g: any) => g.end() };
        game.update();
        expect(game.status).toBe(GameStatus.Ended);
        expect(calls).toBe(0);
    });
});

describe('AC-6: Player.hasOwnedObject walks the owned sets without a copy', () => {
    test('true and false, limbo on and off, type restriction', () => {
        const player = new Player('Red', PLAYABLE, 0);
        expect(player.hasOwnedObject(() => true)).toBe(false);
        expect(player.hasOwnedObject(() => true, true)).toBe(false);
        const limboUnit = asset(ObjectType.Vehicle, 'AMCV', { limboData: { inTransport: true } });
        player.addOwnedObject(limboUnit);
        const isMcv = (obj: any) => obj.name === 'AMCV';
        expect(player.hasOwnedObject(isMcv)).toBe(false);
        expect(player.hasOwnedObject(isMcv, true)).toBe(true);
        expect(player.hasOwnedObject(isMcv, true, ObjectType.Vehicle)).toBe(true);
        expect(player.hasOwnedObject(isMcv, true, ObjectType.Building)).toBe(false);
        player.addOwnedObject(asset(ObjectType.Building, 'GAPOWR'));
        expect(player.hasOwnedObject(() => true)).toBe(true);
        expect(player.hasOwnedObject(() => true, false, ObjectType.Vehicle)).toBe(false);
        expect(player.hasOwnedObject((obj: any) => obj.name === 'GAPOWR', false, ObjectType.Building)).toBe(true);
        expect(player.hasOwnedObject((obj: any) => obj.name === 'NOPE', true)).toBe(false);
    });

    test('updateDefeatedPlayers calls neither copying accessor', () => {
        for (const shortGame of [false, true]) {
            const { game, red, blue } = makeGame({ shortGame });
            arm(red, blue);
            for (const player of [red, blue] as any[]) {
                player.getOwnedObjects = () => { throw new Error('getOwnedObjects copies'); };
                player.getOwnedObjectsByType = () => { throw new Error('getOwnedObjectsByType copies'); };
            }
            expect(() => game.updateDefeatedPlayers([red, blue])).not.toThrow();
            expect(red.defeated).toBe(false);
            expect(blue.defeated).toBe(false);
        }
    });
});

describe('updateDefeatedPlayers keeps its asset rules (SPEC-END-2, SPEC-END-3)', () => {
    /** Red owns `objects` only; returns whether one check defeats Red. */
    function defeatedWith(shortGame: boolean, objects: any[]): boolean {
        const { game, red, blue } = makeGame({ shortGame });
        blue.addOwnedObject(asset(ObjectType.Building, 'NAPOWR'));
        // removeAllPlayerAssets is not under test; the stub keeps the assets in place.
        game.removeAllPlayerAssets = () => undefined;
        objects.forEach(obj => red.addOwnedObject(obj));
        game.updateDefeatedPlayers([red]);
        return red.defeated;
    }

    // Task yr-short-game-off-active-counters (5.5cg) replaced the old rule
    // ("any significant object outside a transport, limbo included") with the
    // retail Active counters. ShortGameOffCounters.test.ts covers the rest.
    test('Short Game off: a unit on the map counts, a unit in limbo does not, Insignificant does not exclude a unit', () => {
        expect(defeatedWith(false, [asset(ObjectType.Infantry, 'E1')])).toBe(false);
        expect(defeatedWith(false, [asset(ObjectType.Infantry, 'E1', { limboData: {} })])).toBe(true);
        expect(defeatedWith(false, [asset(ObjectType.Infantry, 'E1', { limboData: { inTransport: true } })])).toBe(true);
        expect(defeatedWith(false, [asset(ObjectType.Infantry, 'CIV1', { insignificant: true })])).toBe(false);
        expect(defeatedWith(false, [asset(ObjectType.Building, 'GAWALL', { insignificant: true })])).toBe(true);
        expect(defeatedWith(false, [])).toBe(true);
    });

    test('Short Game on: a significant building or a BaseUnit counts, limbo included', () => {
        expect(defeatedWith(true, [asset(ObjectType.Infantry, 'E1')])).toBe(true);
        expect(defeatedWith(true, [asset(ObjectType.Building, 'GAPOWR')])).toBe(false);
        expect(defeatedWith(true, [asset(ObjectType.Building, 'GAPOWR', { limboData: {} })])).toBe(false);
        expect(defeatedWith(true, [asset(ObjectType.Building, 'GAWALL', { insignificant: true })])).toBe(true);
        expect(defeatedWith(true, [asset(ObjectType.Vehicle, 'AMCV', { limboData: { inTransport: true } })])).toBe(false);
        expect(defeatedWith(true, [asset(ObjectType.Vehicle, 'AMCV', { insignificant: true })])).toBe(false);
    });
});
