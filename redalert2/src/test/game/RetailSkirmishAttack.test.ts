import '@/game/gameobject/trait/HarvesterTrait';
import { test, expect, afterEach } from 'bun:test';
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

async function setup(side?: string) {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const opts = skirmishOpts();
    const countries = new Rules(Engine.rules!).getMultiplayerCountries();
    opts.aiPlayers = (side ? [side, undefined, undefined] : ['Americans','Russians','YuriCountry']).map((name,i) =>
        name ? { difficulty: [AiDifficulty.Brutal,AiDifficulty.Normal,AiDifficulty.Easy][i],
            countryId: countries.findIndex(c => c.name === name), colorId:i+1, startPos:i+1, teamId:NO_TEAM_ID } : undefined);
    const game = await createHeadlessGame({ mapFile, gameOpts: opts,
        gameId: side === 'YuriCountry' ? 'retail-yuri' : 'retail-house', timestamp: 1765670400000, localPlayerName: 'Human' });
    active.add(game);
    game.start();
    return game;
}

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
        Team.prototype.sendTo = function (member, tile, drop) {
            const previous = lastMove.get(member.id);
            const tick = game.currentTick;
            const target = tile.rx + ',' + tile.ry;
            const count = previous?.tick === tick - 1 && previous.target === target ? previous.count + 1 : 1;
            lastMove.set(member.id, { tick, target, count });
            longest = Math.max(longest, count);
            send.call(this, member, tile, drop);
        };
        let loss = 0, defeat = 0, contact = '';
        try {
            for (let tick = 1; tick <= 24000; tick++) {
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
