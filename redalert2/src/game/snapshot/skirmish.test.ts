import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { expect, test } from 'bun:test';
import { encode, restore, compress, decompress } from './index';
import { Engine } from '@/engine/Engine';
import { ActionQueue } from '@/game/action/ActionQueue';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';
// Run each save in a separate process with SKIRMISH_TICK=300, 1500, 4500 or 9000.
const tick = Number(process.env.SKIRMISH_TICK ?? 300);
const large = process.env.SKIRMISH_SIZE === '1';
const res = locateGameRes();
const MAP_NAME = large ? 'xmp27t8.map' : 'xeb5.map';
const BATTLE_MODE_ID = 1;
const SEED_GAME_ID = 'determinism-double-run';
const SEED_TIMESTAMP = 1_765_670_400_000;
const SCRIPTED_PLAYER = 'Scripted';

async function start(engine: HeadlessEngine) {
    const mapFile = loadMapFile(engine, MAP_NAME);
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
        superWeapons: false,
        buildOffAlly: false,
        mcvRepacks: true,
        cratesAppear: false,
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
            difficulty: AiDifficulty.Brutal,
            countryId: countryId(['Russians', 'YuriCountry', 'Americans'][i % 3]),
            colorId: i + 1, startPos: i + 1, teamId: NO_TEAM_ID,
        })),
    };
    const game = await createHeadlessGame({
        mapFile, gameOpts, gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP, localPlayerName: SCRIPTED_PLAYER,
    });
    const turns = new SoloPlayTurnManager(game, game.getPlayerByName(SCRIPTED_PLAYER), new ActionQueue());
    turns.init();
    game.start();
    return { game, turns, dispose() { turns.dispose(); game.dispose(); } };
}

test.skipIf(!res.dir)(large ? 'AC-68/69 largest stock Battle map' : 'AC-61/62/63 skirmish at ' + tick, async () => {
    const engine = await loadHeadlessEngine(res.dir!);
    const a = await start(engine);
    try {
        expect(a.game.botManager.bots.size).toBe(large ? 7 : 3);
        const save = large ? 9000 : tick;
        for (let i = 0; i < save; i++) a.turns.doGameTurn(0);
        expect(a.game.currentTick).toBe(save);
        const before = performance.now();
        const bytes = await compress(encode(a.game));
        const ms = performance.now() - before;
        if (large) {
            console.log({ save, ms, bytes: bytes.length });
            expect(ms).toBeLessThanOrEqual(4000);
            expect(bytes.length).toBeLessThanOrEqual(12_000_000);
            return;
        }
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
