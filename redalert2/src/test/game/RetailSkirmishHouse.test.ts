import '@/game/gameobject/trait/HarvesterTrait';
import { test, expect, spyOn } from 'bun:test';
import { BotManager } from '@/game/BotManager';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ObjectType } from '@/engine/type/ObjectType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { encode, restore } from '@/game/snapshot';
import { recordShieldEvents } from '@/game/house/superWeaponTarget';
import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { HouseAngerTrait } from '@/game/trait/HouseAngerTrait';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { gatherEscort } from '@/game/house/mcv';
import { SpeedType } from '@/game/type/SpeedType';

const MAP_NAME = 'xeb5.map';
function skirmishOpts(): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: MAP_NAME, mapTitle: MAP_NAME, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

async function setup() {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const game = await createHeadlessGame({ mapFile, gameOpts: skirmishOpts(),
        gameId: 'retail-house', timestamp: 1765670400000, localPlayerName: 'Human' });
    game.start();
    const ai = game.getCombatants().find(p => p.isAi)!;
    return { game, ai };
}

test('AC-1 retail seats have no bot and the queue still drains', async () => {
    const { game, ai } = await setup();
    const queue = new ActionQueue();
    const created: number[] = [];
    const manager = new BotManager(null, queue, { create(p: any) {
        created.push(p.aiDifficulty);
        return { name: p.name, setDebugMode() {}, onGameTick() {} };
    } }, { value: 0, onChange: { subscribe() {}, unsubscribe() {} } }, null);
    let drained = false;
    queue.push({ process() { drained = true; }, print() {} } as any);
    for (const d of [AiDifficulty.Brutal, AiDifficulty.Normal, AiDifficulty.Easy]) {
        ai.aiDifficulty = d;
        manager.init(game);
        manager.update(game);
    }
    expect(drained).toBe(true);
    expect(created).toEqual([]);
    manager.dispose();
}, 120000);

test('AC-11 Brutal gets the General bonus and waits for hate', async () => {
    const { game, ai } = await setup();
    game.update();
    expect(ai.credits).toBe(50000);
    expect(ai.hateUntil).toBe(30);
    expect(ai.enemyHouse).toBeUndefined();
}, 120000);

test('AC-9 Guard deploy starts the yard at the NW corner and activates triggers', async () => {
    const { game, ai } = await setup();
    const mcv = ai.getOwnedObjectsByType(ObjectType.Vehicle)[0] as any;
    const { rx, ry } = mcv.tile;
    expect(ai.aiTriggersActive).toBe(false);
    while (!ai.buildings.size && game.currentTick < 106) game.update();
    expect(ai.enemyHouse === undefined).toBe(true);
    expect(ai.aiTriggersActive).toBe(true);
    expect(ai.productionBegun).toBe(true);
    expect(game.houseProduction!.nodes.get(ai)![0]).toMatchObject({ rx: rx - 1, ry: ry - 1 });
    expect(game.houseProduction!.baseSpawnCells.get(ai)).toBe(mcv.replacedBy.tile);
    expect(game.houseProduction!.base(ai).tile).toBe(mcv.replacedBy.tile);
    // Retail first selects the enemy on the AI step at frame 110.
    while (!ai.enemyHouse && game.currentTick < 113) game.update();
    expect(game.currentTick).toBeGreaterThanOrEqual(106);
    expect(game.currentTick).toBeLessThanOrEqual(113);
    expect(ai.enemyHouse === game.getCombatants()[0]).toBe(true);
}, 120000);

test('AC-9 escort searches on foot and skips a yard deployer absent from BuildConst', async () => {
    const { game, ai } = await setup();
    const mcv = ai.getOwnedObjectsByType(ObjectType.Vehicle)[0] as any;
    const passable = spyOn(game.map.terrain, 'getPassableSpeed');
    const orders = spyOn(mcv.unitOrderTrait, 'addTask');
    const original = game.rules.ai.buildConst;
    try {
        game.rules.ai.buildConst = [];
        gatherEscort(game, ai, mcv.tile);
        expect(passable.mock.calls[0][1]).toBe(SpeedType.Foot);
        expect(orders).not.toHaveBeenCalled();
    } finally {
        game.rules.ai.buildConst = original;
        passable.mockRestore();
        orders.mockRestore();
    }
}, 120000);

test('AC-10 skirmish flag and difficulty both gate selection', async () => {
    const { game, ai } = await setup();
    const selection = game.aiTriggers!;
    // Observed: 2175 for a Brutal and 3675 for an Easy house 1, 2350 for a Brutal house 2, 2500 for the human house 0.
    expect(selection.state(ai)).toMatchObject({ start: 0, left: 2175, ratio: 100 });
    const line = selection.lines.find(l => l.team1)!;
    selection.lines.splice(0, selection.lines.length, line);
    ai.aiTriggersActive = true;
    Object.assign(line.team1!, { isBaseDefense: true, taskForce: { entries: [] }, max: -1 });
    Object.assign(line, { team2: undefined, owner: '<all>', side: 0, techLevel: 0, condition: -1,
        isEnabled: true, weight: 100, enabled: [false, false, true], isForSkirmish: false });
    expect(selection.select(ai)).toHaveLength(0);
    line.isForSkirmish = true;
    expect(selection.select(ai)).toHaveLength(1);
    ai.difficultyIndex = 2;
    expect(selection.select(ai)).toHaveLength(0);
}, 120000);

test('Guard MCV tries the north offsets in retail order before driving', async () => {
    const { game, ai } = await setup();
    const mcv = ai.getOwnedObjectsByType(ObjectType.Vehicle)[0] as any;
    const { rx, ry } = mcv.tile;
    // The start gives the order before the first tick; the pass under test needs an idle MCV.
    mcv.unitOrderTrait.cancelAllTasks();
    const worker = game.getConstructionWorker(ai);
    const checks: number[][] = [];
    const placement = spyOn(worker, 'canPlaceAt').mockImplementation((_name, cell) => {
        checks.push([cell.rx - rx, cell.ry - ry]);
        return checks.length >= 4;
    });
    try {
        for (let i = 0; i < 20 && !checks.length; i++) game.update();
        expect(checks.slice(0, 4)).toEqual([[0, 0], [0, -1], [0, -2], [1, -2]]);
    } finally {
        placement.mockRestore();
    }
}, 120000);

test('AC-9 all houses have state, neutral owns the oil and defeated houses skip selection', async () => {
    const { game, ai } = await setup();
    for (const player of game.getAllPlayers()) expect(!!game.aiTriggers!.state(player)).toBeTrue();
    const oil = game.getAllPlayers().flatMap(p => p.getOwnedObjects()).filter(o => o.name === 'CAOILD');
    expect(oil.length).toBeGreaterThan(0);
    expect(oil.every(o => o.owner === game.getCivilianPlayer())).toBeTrue();
    const select = spyOn(game.aiTriggers!, 'select');
    Object.assign(ai, { defeated: true });
    game.update();
    game.update();
    expect(select.mock.calls.some(([p]) => p === ai)).toBeFalse();
    select.mockRestore();
    game.dispose();
});

test('quiet retail house is hashed and stays idle through deployment', async () => {
    const { game, ai } = await setup();
    const hash = game.getHash();
    ai.quietAi = true;
    expect(game.getHash()).not.toBe(hash);
    const saved = encode(game);
    const fresh = await setup();
    restore(fresh.game, saved);
    expect(fresh.ai.quietAi).toBeTrue();
    fresh.game.dispose();
    // The start gave its order before the house became quiet.
    for (const unit of ai.getOwnedObjectsByType(ObjectType.Vehicle) as any[]) unit.unitOrderTrait.cancelAllTasks();
    game.aiTriggers!.state(ai).left = 1;
    for (let i = 0; i < 400; i++) game.update();
    expect(ai.buildings.size).toBe(0);
    expect(game.aiTriggers!.state(ai).left).toBe(1);
    game.dispose();
});

test('skirmish Force Shield event and fire use the house timer even at zero IQ', async () => {
    const { game, ai } = await setup();
    for (let i = 0; i < 400 && !ai.buildings.size; i++) game.update();
    const tile = game.houseProduction!.base(ai).tile!;
    const effects = game.traits.get(SuperWeaponsTrait);
    const activate = spyOn(effects, 'activateSuperWeapon').mockImplementation(() => {});
    Object.assign(ai, { iq: 0 });
    const state = ai.superWeaponsTrait;
    state.getAll = () => [{ rules: { index: 0, type: SuperWeaponType.ForceShield }, canFire: () => true }];
    game.generateRandomInt = l => l;
    ai.quietAi = true;
    recordShieldEvents(game, tile);
    expect(!!state.shieldEvent).toBeFalse();
    ai.quietAi = false;
    recordShieldEvents(game, tile);
    expect(!!state.shieldEvent).toBeTrue();
    new HouseAngerTrait().updateHouse(ai, game);
    expect(activate.mock.calls.length).toBe(1);
    game.dispose();
});

test('AC-9 inactive skirmish pass still draws at ratio 100 and both AI systems affect the hash', async () => {
    const { game, ai } = await setup();
    const selection = game.aiTriggers!;
    const random = spyOn(game, 'generateRandomInt');
    expect(selection.select(ai).length).toBe(0);
    expect(random.mock.calls).toEqual([[1, 100]]);
    random.mockRestore();
    const hash = game.getHash();
    selection.state(ai).left++;
    expect(game.getHash()).not.toBe(hash);
    selection.state(ai).left--;
    game.houseProduction!.state(ai).mode++;
    expect(game.getHash()).not.toBe(hash);
    game.dispose();
});
