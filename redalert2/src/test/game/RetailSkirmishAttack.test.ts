import '@/game/gameobject/trait/HarvesterTrait';
import { test, expect, afterEach } from 'bun:test';
import { isRetailAiHouse } from '@/game/house/isRetailAiHouse';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import type { Building } from '@/game/gameobject/Building';
import type { Vehicle } from '@/game/gameobject/Vehicle';
import { TurnTask } from '@/game/gameobject/task/TurnTask';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { Team } from '@/game/team/Team';
import { ObjectType } from '@/engine/type/ObjectType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { encode, restore } from '@/game/snapshot';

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

const active = new Set<Awaited<ReturnType<typeof createHeadlessGame>>>();
afterEach(() => {
    for (const game of active) game.dispose();
    active.clear();
});

async function setup(side?: string, customBotId?: string) {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const opts = skirmishOpts();
    const countries = new Rules(Engine.rules!).getMultiplayerCountries();
    opts.aiPlayers = (side ? [side, undefined, undefined] : ['Americans','Russians','YuriCountry']).map((name,i) =>
        name ? { difficulty: [AiDifficulty.Brutal,AiDifficulty.Normal,AiDifficulty.Easy][i],
            countryId: countries.findIndex(c => c.name === name), colorId:i+1, startPos:i+1, teamId:NO_TEAM_ID } : undefined);
    if (customBotId) Object.assign(opts.aiPlayers[0]!, { difficulty: AiDifficulty.Custom, customBotId });
    const game = await createHeadlessGame({ mapFile, gameOpts: opts,
        gameId: side === 'YuriCountry' ? 'retail-yuri' : 'retail-house', timestamp: 1765670400000, localPlayerName: 'Human' });
    active.add(game);
    game.start();
    return game;
}

test('AC-10 Easy, Normal and Brutal have no bot objects', async () => {
    const game = await setup();
    expect(game.getCombatants().filter(p => p.isAi)).toHaveLength(3);
    expect(game.botManager.bots.size).toBe(0);
});

test('AC-11 AC-12 Supalosa builds without retail orders and repeats the same hashes', async () => {
    async function run() {
        const game = await setup('Russians', 'supalosa-normal');
        const house = game.getCombatants().find(p => p.isAi)!;
        expect(isRetailAiHouse(house, game)).toBe(false);
        expect(game.botManager.bots.get(house)?.constructor.name).toBe('BuiltInBotAdapter');
        const triggerTimer = game.aiTriggers!.state(house).left;
        const hashes = [];
        for (let tick = 1; tick <= 3000; tick++) {
            game.update();
            if (tick % 100 === 0) {
                hashes.push(game.getHash());
                expect(game.aiTriggers!.state(house).left).toBe(triggerTimer);
                expect(game.houseProduction!.nodes.has(house)).toBe(false);
                expect([...game.teams].some(team => team.owner === house)).toBe(false);
            }
        }
        expect(game.botManager.bots.get(house).lastInnerBotErrorTick).toBe(-Infinity);
        const base = [...house.buildings].map(b => b.name);
        expect(base).toContain('NACNST');
        expect(base).toContain('NAREFN');
        active.delete(game);
        game.dispose();
        return hashes;
    }
    const first = await run();
    expect(await run()).toEqual(first);
}, 60000);

test('AC-12/13 three retail houses replay and reload', async () => {
    async function run(reload = false) {
        let game = await setup();
        const hashes = [];
        expect(game.getCombatants().filter(p => p.isAi).length).toBe(3);
        for (let tick = 1; tick <= 6000; tick++) {
            game.update();
            if (tick % 100 === 0) hashes.push(game.getHash());
            if (reload && tick === 3000) {
                const data = encode(game);
                active.delete(game);
                game.dispose();
                game = await setup();
                restore(game, data);
                expect(game.getHash()).toBe(hashes[hashes.length - 1]);
            }
        }
        active.delete(game);
        game.dispose();
        return hashes;
    }
    const hashes = await run();
    expect(await run()).toEqual(hashes);
    expect(await run(true)).toEqual(hashes);
}, 300000);

for (const side of ['Americans','Russians','YuriCountry']) {
    test.skipIf(process.env.RETAIL_AI_LONG !== '1')('AC-15 Brutal ' + side, async () => {
        const game = await setup(side);
        const human = game.getCombatants().find(p => !p.isAi)!;
        const start = human.getOwnedObjects()[0].tile;
        for (const [dx, dy] of [[3,0],[-5,0],[0,4],[0,-5],[4,4]]) {
            const yard = game.getConstructionWorker(human).placeAt('GACNST',
                game.map.tiles.getByMapCoords(start.rx + dx, start.ry + dy)!, true)[0];
            Object.assign(yard.healthTrait, { maxHitPoints: 200000, health: 100 });
        }
        const targets = human.getOwnedObjects();
        const seen = new WeakSet<object>();
        const lastMove = new Map<number, { tick: number; target: string; count: number }>();
        let longest = 0;
        const send = Team.prototype.sendTo;
        Team.prototype.sendTo = function (member, tile, drop, regroup) {
            const previous = lastMove.get(member.id);
            const tick = game.currentTick;
            const target = tile.rx + ',' + tile.ry;
            const count = previous?.tick === tick - 1 && previous.target === target ? previous.count + 1 : 1;
            lastMove.set(member.id, { tick, target, count });
            longest = Math.max(longest, count);
            send.call(this, member, tile, drop, regroup);
        };
        let loss = 0, defeat = 0, contact = '';
        try {
            // Eight Yuri seeds reached the yard between ticks 10270 and 35473 (2026-12-29), so 24000 tested one lucky draw.
            for (let tick = 1; tick <= 24000 || (!contact && tick <= 40000); tick++) {
                game.update();
                for (const team of game.teams) {
                    if (!seen.has(team)) {
                        seen.add(team);
                        console.info('TEAM', side, tick, team.type.name);
                    }
                    if (!contact) for (const unit of team.members) {
                        if (unit.type !== ObjectType.Vehicle || !unit.isSpawned || unit.isDestroyed) continue;
                        const tile = (unit as unknown as typeof targets[number]).tile;
                        // To the nearest cell of the yard, as in e2e/lib/retailAttack.mjs.
                        if (targets.some(o => {
                            const size = (o as { getFoundation?(): { width: number; height: number } }).getFoundation?.();
                            const gap = (v: number, from: number, cells = 1) => v - Math.max(from, Math.min(v, from + cells - 1));
                            return o.owner === human && !o.isDestroyed
                                && Math.hypot(gap(tile.rx, o.tile.rx, size?.width), gap(tile.ry, o.tile.ry, size?.height)) <= 6;
                        })) {
                            contact = [tick, team.type.name, unit.name].join(' ');
                            break;
                        }
                    }
                }
                if (!loss && targets.some(o => o.isDestroyed || o.owner !== human)) loss = tick;
                if (!defeat && human.defeated) defeat = tick;
            }
        } finally {
            Team.prototype.sendTo = send;
        }
        console.info('REISSUE', side, longest);
        console.info('RESULT', side, contact, loss, defeat);
        expect(contact.length).toBeGreaterThan(0);
    }, 600000);
}

for (const computer of [true, false]) {
    test(`yard timing for the ${computer ? 'starting AI' : 'player'} MCV`, async () => {
        const game = await setup('Americans');
        const house = game.getCombatants().find(p => p.isAi === computer)!;
        const mcv = [...house.getOwnedObjectsByType(ObjectType.Vehicle)].find(u => u.name === 'AMCV') as Vehicle;
        if (computer) {
            expect(mcv.unitOrderTrait.getTasks()[0]).toBeInstanceOf(DeployIntoTask);
        } else {
            while (game.currentTick < 100) game.update();
            mcv.direction = 0;
            mcv.unitOrderTrait.addTask(new DeployIntoTask(game));
        }
        const start = game.currentTick;
        while (game.currentTick < start + 55) {
            game.update();
            const yard = [...house.buildings].find(b => b.name === 'GACNST') as Building | undefined;
            const elapsed = game.currentTick - start;
            if (elapsed < 26) expect(yard).toBeUndefined();
            else {
                expect(yard?.buildStatus).toBe(elapsed === 55 ? BuildStatus.Ready : BuildStatus.BuildUp);
                expect(yard!.getBuildupElapsed(game.rules.general.buildupTime)).toBeGreaterThanOrEqual(0);
            }
        }
    });
}

test('restoring a turn preserves the hash through deployment', async () => {
    const game = await setup('Americans');
    while (game.currentTick < 12) game.update();
    const house = game.getCombatants().find(p => p.isAi)!;
    const mcv = house.getOwnedObjectsByType(ObjectType.Vehicle)[0] as Vehicle;
    const deploy = mcv.unitOrderTrait.getTasks()[0];
    const turn = deploy.children![0];
    expect(turn).toBeInstanceOf(TurnTask);
    const hash = game.getHash();
    deploy.children![0] = new TurnTask(180);
    expect(game.getHash()).not.toBe(hash);
    deploy.children![0] = turn;
    const snapshot = encode(game);
    function finish() {
        const hashes = [game.getHash()];
        while (game.currentTick < 55) {
            game.update();
            hashes.push(game.getHash());
        }
        return hashes;
    }
    const expected = finish();
    restore(game, snapshot);
    expect(finish()).toEqual(expected);

});
