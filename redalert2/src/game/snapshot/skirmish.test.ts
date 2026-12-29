import { ObjectType } from '@/engine/type/ObjectType';
import { createTeam } from '@/game/team/Team';
import '@/game/GameFactory';
import { listSlots, loadSlot } from '@/gui/save/SaveActions';
import { SaveStorage } from '@/gui/save/SaveStorage';
import { writeSave, readHeader } from '@/gui/save/SaveFile';
import { STATE_VERSION } from './stateVersion';
import { Replay, skirmishTimestamp } from '@/network/gamestate/Replay';
import { ReplayTurnManager } from '@/network/gamestate/ReplayTurnManager';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { ActionFactory } from '../action/ActionFactory';
import { ActionFactoryReg } from '../action/ActionFactoryReg';
import { ActionType } from '../action/ActionType';
import { OrderType } from '../order/OrderType';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { expect, test } from 'bun:test';
import { encode, restore, compress, decompress } from './index';
import { Engine } from '@/engine/Engine';
import { ActionQueue } from '@/game/action/ActionQueue';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { MapDigest } from '@/engine/MapDigest';
import { RANDOM_COLOR_ID, RANDOM_COUNTRY_ID, RANDOM_START_POS, NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CrateGeneratorTrait } from '../trait/CrateGeneratorTrait';
import { ParadropEffect } from '../superweapon/ParadropEffect';
import { StanceType } from '../gameobject/infantry/StanceType';
import { SpeedType } from '../type/SpeedType';
import { EventType } from '../event/EventType';

// One save per process. Set SKIRMISH_TICK=300, 1500, 4500 or 9000,
// SKIRMISH_CASE=dummy, effects or replay, or SKIRMISH_SIZE=1.
// Run SKIRMISH_PHASE=write then read in separate processes at the same SKIRMISH_TICK.
const phase = process.env.SKIRMISH_PHASE;
const dummy = process.env.SKIRMISH_CASE === 'dummy';
const effects = process.env.SKIRMISH_CASE === 'effects';
const tick = Number(process.env.SKIRMISH_TICK ?? 300);
const large = process.env.SKIRMISH_SIZE === '1';
const res = locateGameRes();
const MAP_NAME = large ? 'xmp27t8.map' : 'xeb5.map';
const BATTLE_MODE_ID = 1;
const SEED_GAME_ID = process.env.SKIRMISH_CASE === 'replay' ? '0' : 'determinism-double-run';
const SEED_TIMESTAMP = 1_765_670_400_000;
const SCRIPTED_PLAYER = 'Scripted';

async function start(engine: HeadlessEngine, recording?: Replay, playback?: Replay, lobby = false) {
    const mapFile = loadMapFile(engine, lobby ? 'xmp27t8.map' : MAP_NAME);
    // Engine.rules, not Engine.getRules(): the getter prints the whole IniFile.
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    const countryId = (name: string) => {
        const id = countries.indexOf(name);
        if (id < 0) throw new Error(`Country ${name} is not a multiplayer country: ${countries.join(', ')}`);
        return id;
    };
    const gameOpts: GameOpts = {
        gameMode: BATTLE_MODE_ID,
        gameSpeed: 6,
        credits: 10000,
        unitCount: 0,
        shortGame: true,
        superWeapons: effects,
        buildOffAlly: false,
        mcvRepacks: true,
        cratesAppear: effects,
        destroyableBridges: true,
        multiEngineer: false,
        noDogEngiKills: false,
        mapName: MAP_NAME,
        mapTitle: mapFile.getOrCreateSection('Basic').getString('Name'),
        mapDigest: '',
        mapSizeBytes: 0,
        maxSlots: large ? 8 : 4,
        mapOfficial: true,
        humanPlayers: [
            { name: SCRIPTED_PLAYER, countryId: countryId('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID },
        ],
        aiPlayers: Array.from({ length: large ? 7 : 3 }, (_, i) => ({
            difficulty: dummy && !i ? AiDifficulty.Medium : AiDifficulty.Brutal,
            countryId: countryId(['Russians', 'YuriCountry', 'Americans'][i % 3]),
            colorId: i + 1, startPos: i + 1, teamId: NO_TEAM_ID,
        })),
    };
    if (lobby) {
        const file = engine.vfs.openFile('xmp27t8.map');
        const seat = { countryId: RANDOM_COUNTRY_ID, colorId: RANDOM_COLOR_ID, startPos: RANDOM_START_POS, teamId: NO_TEAM_ID };
        const slots = [AiDifficulty.Easy, AiDifficulty.Normal, AiDifficulty.Brutal, AiDifficulty.Medium];
        Object.assign(gameOpts, {
            hostTeams: false, maxSlots: 8, mapName: 'xmp27t8.map',
            mapDigest: MapDigest.compute(file), mapSizeBytes: file.getSize(),
            humanPlayers: [{ ...seat, name: SCRIPTED_PLAYER }],
            aiPlayers: Array.from({ length: 8 }, (_, i) => i && i <= slots.length
                ? { ...seat, difficulty: slots[i - 1], customBotId: undefined } : undefined),
        });
    }
    const game = await createHeadlessGame({
        mapFile, gameOpts: playback?.gameOpts ?? gameOpts, gameId: playback?.gameId ?? SEED_GAME_ID,
        timestamp: playback ? skirmishTimestamp(playback) : SEED_TIMESTAMP, localPlayerName: SCRIPTED_PLAYER,
    });
    const queue = new ActionQueue(), actionFactory = new ActionFactory();
    new ActionFactoryReg().register(actionFactory, game, SCRIPTED_PLAYER);
    const player = game.getPlayerByName(SCRIPTED_PLAYER);
    const turns = new SoloPlayTurnManager(game, player, queue, undefined,
        recording && new ReplayRecorder(game, recording));
    turns.init();
    game.start();
    return { game, turns, queue, player, actionFactory, dispose() { turns.dispose(); game.dispose(); } };
}

function saveFile(game: Awaited<ReturnType<typeof start>>['game'], replay: Replay) {
    const save = game.currentTick;
    const snapshot = encode(game);
    Object.assign(replay, { gameId: SEED_GAME_ID, gameTimestamp: SEED_TIMESTAMP / 1000, gameOpts: game.gameOpts });
    replay.finish(save);
    return writeSave({
        kind: 'skirmish', gameOpts: game.gameOpts, gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP,
        name: 'Seven bots', savedAt: SEED_TIMESTAMP, tick: save,
        engineVersion: 'test', stateVersion: STATE_VERSION, dataDigest: '00000000',
    }, { snapshot, replay: replay.serialize(), ui: { speed: 4, timerMs: 0, camera: { x: 0, y: 0 }, zoom: 1, tab: 0, inputLocked: false } });
}

test.skipIf(!res.dir || process.env.SKIRMISH_CASE !== 'replay')('AC-71 replay from tick zero', async () => {
    const engine = await loadHeadlessEngine(res.dir!);
    const prefix = new Replay();
    const a = await start(engine, prefix);
    const continued = new Replay();
    const b = await start(engine, continued);
    try {
        Object.assign(prefix, { gameId: SEED_GAME_ID, gameTimestamp: SEED_TIMESTAMP / 1000, gameOpts: a.game.gameOpts });
        const select = a.actionFactory.create(ActionType.SelectUnits);
        select.unitIds = a.player.getOwnedObjects().map((obj: any) => obj.id);
        a.queue.push(select);
        const deploy = a.actionFactory.create(ActionType.OrderUnits);
        deploy.orderType = OrderType.DeploySelected;
        a.queue.push(deploy);
        for (let i = 0; i < 320; i++) a.turns.doGameTurn(0);
        prefix.finish(a.game.currentTick);
        const store = new SaveStorage();
        await store.write(SaveStorage.newName(), await saveFile(a.game, prefix));
        const [row] = await listSlots(store);
        const loaded = await loadSlot(store, row, undefined!);
        if (!loaded.snapshot || !loaded.replay) throw Error('Missing skirmish data');
        restore(b.game, loaded.snapshot.snapshot);
        continued.copyHistory(loaded.replay);
        expect(b.turns.isResuming()).toBeFalse();
        b.game.onEnd.subscribe(() => continued.finish(b.game.currentTick));
        for (let i = 0; i < 300; i++) b.turns.doGameTurn(0);
        b.queue.push(b.actionFactory.create(ActionType.ObserveGame));
        for (let i = 0; !continued.finishedTick && i < 500; i++) b.turns.doGameTurn(0);
        expect(continued.finishedTick).toBeGreaterThan(620);
        const final = new Replay();
        final.unserialize(continued.serialize());
        expect(final.actionRecords.map(action => action.tick)).toEqual([0, 0, 620]);
        expect(final.hashCheckpoints.map(cp => cp.tick)).toEqual([300, 600]);
        const c = await start(engine, undefined, final);
        try {
            const playback = new ReplayTurnManager(c.game, final, c.actionFactory);
            playback.init();
            try {
                for (let i = 0; i <= final.finishedTick; i++) playback.doGameTurn(0);
                expect(playback.isFinished()).toBeTrue();
            } finally { playback.dispose(); }
            expect(c.game.currentTick).toBe(b.game.currentTick);
            expect(c.game.getHash()).toBe(b.game.getHash());
            console.log(JSON.stringify({ tick: c.game.currentTick, hash: c.game.getHash() }));
        } finally { c.dispose(); }
    } finally { b.dispose(); a.dispose(); }
}, 600_000);

test.skipIf(!res.dir || process.env.SKIRMISH_CASE === 'replay')(large ? 'AC-68/69 largest stock Battle map' : 'AC-61/62/63 skirmish at ' + (effects ? 9000 : tick), async () => {
    const engine = await loadHeadlessEngine(res.dir!);
    if (phase) {
        if (large || effects || !['write', 'read'].includes(phase)) throw Error('Invalid split run');
        const dir = join(import.meta.dir, 'skirmish-snapshot-test-' + tick);
        const snapshot = join(dir, 'snapshot.gz'), expected = join(dir, 'hashes.json');
        const match = await start(engine);
        try {
            if (phase === 'write') {
                for (let i = 0; i < tick; i++) match.turns.doGameTurn(0);
                expect(match.game.currentTick).toBe(tick);
                const data = await compress(encode(match.game));
                const hashes = Array.from({ length: 1500 }, () => {
                    match.turns.doGameTurn(0);
                    return match.game.getHash();
                });
                mkdirSync(dir);
                writeFileSync(snapshot, data);
                writeFileSync(expected, JSON.stringify(hashes));
            } else {
                const hashes: number[] = JSON.parse(readFileSync(expected, 'utf8'));
                restore(match.game, await decompress(readFileSync(snapshot)));
                expect(match.game.currentTick).toBe(tick);
                expect(hashes).toHaveLength(1500);
                for (const hash of hashes) {
                    match.turns.doGameTurn(0);
                    expect(match.game.getHash(), 'tick ' + match.game.currentTick).toBe(hash);
                }
                console.log(JSON.stringify({ tick, hashes: hashes.length, final: match.game.getHash() }));
                unlinkSync(snapshot);
                unlinkSync(expected);
                rmdirSync(dir);
            }
        } finally { match.dispose(); }
        return;
    }
    const replay = new Replay();
    const a = await start(engine, large ? replay : undefined);
    try {
        expect(a.game.getCombatants().filter((p: any) => p.isAi).length).toBe(large ? 7 : 3);
        expect(a.game.botManager.bots.size).toBe(dummy ? 1 : 0);
        const save = large || effects ? 9000 : tick;
        const launches: number[] = [], pickups: number[] = [];
        if (effects) a.game.events.subscribe((event: any) => {
            if (event.type === EventType.SuperWeaponActivate) launches.push(a.game.currentTick);
            if (event.type === EventType.CratePickup) pickups.push(a.game.currentTick);
        });
        for (let i = 0; i < save; i++) {
            a.turns.doGameTurn(0);
            if (effects && !pickups.length && i >= 1999 && i % 60 === 19) {
                // Reissue through the normal queue when a mission redirects the scout.
                const { game } = a;
                const crates = game.traits.get(CrateGeneratorTrait).debugGetState().crates;
                const candidates = [];
                for (const { obj } of crates) {
                    const tile = game.getObjectById(obj).tile;
                    for (const bot of game.getCombatants()) {
                        if (!bot.isAi) continue;
                        for (const unit of game.getPlayerByName(bot.name).getOwnedObjects()) {
                            if (unit.name === 'SLAV' || !unit.isInfantry() || !unit.tile) continue;
                            const distance = (unit.tile.rx - tile.rx) ** 2 + (unit.tile.ry - tile.ry) ** 2;
                            candidates.push({ distance, bot, unit, tile, obj });
                        }
                    }
                }
                candidates.sort((a, b) => a.distance - b.distance || a.unit.id - b.unit.id || a.obj - b.obj);
                if (!candidates.length) continue;
                const { bot, unit, tile } = candidates[0];
                game.botManager.actionsFor(game, bot).orderUnits([unit.id], OrderType.Move, tile.rx, tile.ry);
            }
        }
        expect(a.game.currentTick).toBe(save);
        if (effects) {
            console.log(JSON.stringify({ save, launches, pickups }));
            expect(pickups.length).toBeGreaterThan(0);
            expect(launches.length).toBeGreaterThan(0);
        }
        const before = performance.now();
        if (large) {
            const bytes = await saveFile(a.game, replay);
            const ms = performance.now() - before;
            console.log(JSON.stringify({ save, ms, bytes: bytes.length }));
            expect((await readHeader(new Blob([bytes]))).status).toBe('ok');
            expect(ms).toBeLessThanOrEqual(4000);
            expect(bytes.length).toBeLessThanOrEqual(12_000_000);
            return;
        }
        const bytes = await compress(encode(a.game));
        const b = await start(engine);
        try {
            const file = await decompress(bytes);
            restore(b.game, file);
            expect(JSON.stringify(encode(b.game)) === JSON.stringify(file)).toBe(true);
            for (let i = 1; i <= 1500; i++) {
                a.turns.doGameTurn(0);
                b.turns.doGameTurn(0);
                expect(a.game.currentTick).toBe(save + i);
                expect(b.game.getHash()).toBe(a.game.getHash());
            }
            expect(JSON.stringify(encode(b.game)) === JSON.stringify(encode(a.game))).toBe(true);
        } finally {
            b.dispose();
        }
    } finally {
        a.dispose();
    }
}, 600_000);

test.skipIf(!res.dir || !!process.env.SKIRMISH_CASE || !!phase || large)('AC-70 lobby snapshot through GameScreen', async () => {
    (globalThis as any).window ??= globalThis;
    (globalThis as any).THREE ??= await import('three');
    const { GameScreen } = await import('@/gui/screen/game/GameScreen');
    const replay = new Replay();
    const match = await start(await loadHeadlessEngine(res.dir!), replay, undefined, true);
    try {
        const { game, queue } = match;
        match.turns.doGameTurn(0);
        expect(game.getCombatants().filter((p: any) => p.isAi).length).toBe(4);
        expect(game.botManager.bots.size).toBe(1);
        Object.assign(replay, { gameId: game.id, gameTimestamp: SEED_TIMESTAMP / 1000, gameOpts: game.gameOpts });
        const pausedAtSpeed = game.speed.value;
        game.speed.value = Number.EPSILON;
        const screen = Object.assign(Object.create(GameScreen.prototype), {
            replay, gameAnimationLoop: {}, engineVersion: 'test', pausedAtSpeed, saveDigest: '00000000',
            missionTimer: { elapsed: () => 100 }, saveCamera: () => ({ x: 0, y: 0 }),
            activeWorldScene: { cameraZoom: { getRequestedZoom: () => 1 } }, sidebarModel: { activeTabId: 0 },
            inputLock: { isInputLocked: () => false },
        });
        const bytes = await screen.snapshotFile(game, queue, 'Lobby');
        const result = await readHeader(new Blob([bytes]));
        if (result.status !== 'ok' || result.header.kind !== 'skirmish') throw Error('Expected skirmish');
        expect(result.header.gameOpts).toEqual(JSON.parse(JSON.stringify(game.gameOpts)));
        expect((await result.readBody())?.snapshot.tick).toBe(game.currentTick);
    } finally {
        match.dispose();
    }
}, 120000);

test.skipIf(!res.dir)('Retail AC-11 building crate bonuses survive a save', async () => {
    const engine = await loadHeadlessEngine(res.dir!);
    const a = await start(engine);
    const b = await start(engine);
    try {
        const select = a.actionFactory.create(ActionType.SelectUnits);
        select.unitIds = a.player.getOwnedObjects().map((obj: any) => obj.id);
        a.queue.push(select);
        const deploy = a.actionFactory.create(ActionType.OrderUnits);
        deploy.orderType = OrderType.DeploySelected;
        a.queue.push(deploy);
        for (let i = 0; i < 320; i++) a.turns.doGameTurn(0);
        const [yard] = a.player.buildings as Set<any>;
        expect(yard.crateBonuses.armor).toBe(1);
        const before = a.game.getHash();
        yard.crateBonuses.firepower = 1.5;
        yard.crateBonuses.armor = 2;
        expect(a.game.getHash()).not.toBe(before);
        restore(b.game, JSON.parse(JSON.stringify(encode(a.game))));
        const [loaded] = b.game.getPlayerByName(SCRIPTED_PLAYER).buildings as Set<any>;
        expect(loaded.crateBonuses).toEqual(yard.crateBonuses);
        expect(b.game.getHash()).toBe(a.game.getHash());
    } finally {
        a.dispose();
        b.dispose();
    }
}, 120000);

test.skipIf(!res.dir)('house edge AC-9 snapshot restores the computed side and its hash', async () => {
    const match = await start(await loadHeadlessEngine(res.dir!));
    try {
        const { game, player } = match;
        player.baseEdge = 3;
        const hash = player.getHash();
        const snapshot = encode(game);
        player.baseEdge = 0;
        expect(player.getHash()).not.toBe(hash);
        restore(game, snapshot);
        const restored = game.getPlayerByName(SCRIPTED_PLAYER);
        expect(restored.baseEdge).toBe(3);
        expect(restored.getHash()).toBe(hash);
    } finally {
        match.dispose();
    }
});

test.skipIf(!res.dir)('house edge AC-6 every passenger lands within ParadropRadius plus two cells on open ground', async () => {
    const match = await start(await loadHeadlessEngine(res.dir!));
    try {
        const { game, player } = match;
        const { map } = game;
        const radius = game.rules.general.paradrop.paradropRadius / 256 + 2;
        const target = map.tiles.getAll().find(tile => {
            if (!map.isWithinBounds(tile)) return false;
            for (let x = -Math.ceil(radius); x <= radius; x++) {
                for (let y = -Math.ceil(radius); y <= radius; y++) {
                    if (x * x + y * y > radius * radius) continue;
                    const t = map.tiles.getByMapCoords(tile.rx + x, tile.ry + y);
                    if (!t || !map.isWithinBounds(t) || !map.terrain.getPassableSpeed(t, SpeedType.Foot, false, false) || map.getGroundObjectsOnTile(t).length) return false;
                }
            }
            return true;
        });
        expect(target).toBeDefined();
        const squads = [{ inf: 'E1', num: 4 }, { inf: 'ENGINEER', num: 2 }];
        const before = new Set(player.getOwnedObjects(true));
        for (const squad of squads) new ParadropEffect(1, player, target, squad).onStart(game);
        const men = player.getOwnedObjects(true).filter((o: any) => !before.has(o) && o.isInfantry());
        expect(men).toHaveLength(6);
        const landed = new Set();
        for (let tick = 0; tick < 4000 && landed.size < men.length; tick++) {
            game.update();
            for (const man of men as any[]) {
                if (landed.has(man) || !man.isSpawned || man.stance === StanceType.Paradrop) continue;
                expect((man.tile.rx - target!.rx) ** 2 + (man.tile.ry - target!.ry) ** 2).toBeLessThanOrEqual(radius ** 2);
                landed.add(man);
            }
        }
        expect(landed.size).toBe(6);
    } finally {
        match.dispose();
    }
});

test.skipIf(!res.dir)('AC-21 Guard pass and gather timers survive restore', async () => {
    const match = await start(await loadHeadlessEngine(res.dir!));
    try {
        const { game } = match;
        const ai = game.getCombatants().find(p => p.isAi)!;
        const hp = game.houseProduction!;
        const tiles = game.map.tiles.getAll().filter(t => game.map.isWithinBounds(t) &&
            game.map.terrain.getPassableSpeed(t,SpeedType.Foot,false,false) && !game.map.getGroundObjectsOnTile(t).length);
        const guard = game.createUnitForPlayer(game.rules.getObject('E1',ObjectType.Infantry),ai);
        game.spawnObject(guard,tiles[0]);
        hp.deployGuards(ai);
        const type = game.teamData!.teamTypes.find(t => t.taskForce?.entries.some(e => e.typeName === 'E1'))!;
        const team = createTeam(game,type,ai,true)!;
        const walker = game.createUnitForPlayer(game.rules.getObject('E1',ObjectType.Infantry),ai);
        game.spawnObject(walker,tiles[1]);
        expect(team.addMember(walker)).toBe(true);
        team.sendTo(walker,tiles[10],false);
        const wait = hp.state(ai).guards.get(guard.id)!;
        const hash = game.getHash();
        const snapshot = encode(game);
        wait.next++;
        expect(game.getHash()).not.toBe(hash);
        wait.next--;
        team.sentAt.delete(walker.id);
        expect(game.getHash()).not.toBe(hash);
        restore(game,snapshot);
        expect(game.getHash()).toBe(hash);
    } finally {
        match.dispose();
    }
});
