import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { findSite } from '@/game/house/baseSite';
import { generatePlan } from '@/game/house/basePlan';
import { resolveDefence } from '@/game/house/baseDefencePlan';
import { ObjectType } from '@/engine/type/ObjectType';
import oracle from './retailBaseOracle.json';

const MAP = 'xmp29u2.map';

/** The words of retail's generator: RNG_SeedInit 0x65C6D0, tables 0x839644 and 0x839694. Its shifts are signed. */
function retailWords(seed: number, count: number): number[] {
    const a = [0xbaa96887, 0x1e17d32c, 0x3bcdc3c, 0xf33d1b2];
    const b = [0x4b0f3b58, 0xe874f0c3, 0x6955c5a6, 0x55a7ca46];
    const table: number[] = [];
    for (let k = 0; k < 250; k++) {
        let left = seed;
        let right = k;
        for (let j = 0; j < 4; j++) {
            const mixed = right ^ a[j];
            const lo = mixed & 0xffff;
            const hi = mixed >> 16;
            const q = (Math.imul(lo, lo) + ~Math.imul(hi, hi)) | 0;
            const next = left ^ ((Math.imul(lo, hi) + (b[j] ^ ((q << 16) | (q >> 16)))) | 0);
            left = right;
            right = next;
        }
        table.push(right >>> 0);
    }
    const out: number[] = [];
    for (let n = 0, i = 0, j = 103; n < count; n++) {
        table[i] = (table[i] ^ table[j]) >>> 0;
        out.push(table[i]);
        i = (i + 1) % 250;
        j = (j + 1) % 250;
    }
    return out;
}

/** Range 0x65C7E0: masks a word to the width of the range and draws again above it. */
function retailRange(words: number[], at: number) {
    return (lo: number, hi: number) => {
        if (hi === lo) return lo;
        const mask = 2 ** (32 - Math.clz32(hi - lo)) - 1;
        for (;;) {
            const value = words[at++] & mask;
            if (value <= hi - lo) return lo + value;
        }
    };
}

async function setup(country: string, map = MAP) {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), map);
    const names = new Rules(Engine.rules!).getMultiplayerCountries().map(c => c.name);
    const game = await createHeadlessGame({ mapFile, gameId: country, timestamp: 1765670400000, localPlayerName: 'Human', gameOpts: {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: true,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true, multiEngineer: false,
        noDogEngiKills: false, mapName: map, mapTitle: map, mapDigest: '', mapSizeBytes: 0, maxSlots: 2, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: names.indexOf('Germans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: names.indexOf(country), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    } });
    game.start();
    return { game, ai: game.getCombatants().find(p => p.isAi)! };
}

// `offset`: the word of the scenario stream (seed 12345) at which retail drew the plan.
const cases = [
    { country: 'Russians', seen: oracle['ai-ru'], offset: 574, planned: 14 },
    { country: 'Americans', seen: oracle['ai-us'], offset: 575, planned: 12 },
    { country: 'YuriCountry', seen: oracle['ai-yu'], offset: 571, planned: 12 },
] as const;

for (const { country, seen, offset } of cases) test(`AC-2 ${country}: the plan of the retail run`, async () => {
    const { game, ai } = await setup(country);
    const plan = generatePlan(game, ai, retailRange(retailWords(12345, 1000), offset));
    expect(plan.map(n => n.name)).toEqual(seen.plan);
    game.dispose();
}, 120000);

type Cells = readonly (readonly [number, number])[];
/** What the retail run had on the map: ore cells by the frame its miners emptied them, units in the way by the frame of a building. */
type Scene = { mined?: Record<number, Cells>; units?: Record<number, Cells> };

const sites: { name: string; country: string; map?: string; events: unknown; planned: number; scene?: Scene }[] = [
    ...cases.map(({ country, seen, planned }) => ({ name: country, country, events: seen.events, planned })),
    { name: 'Russians on River Ram', country: 'Russians', map: 'riverram.map', events: oracle['ai-riverram'].events, planned: 25, scene: {
        mined: {
            9160: [[54, 98]], 9440: [[53, 97]], 10860: [[54, 96]], 11120: [[54, 97]], 11420: [[53, 96]], 11640: [[52, 96]],
            11860: [[53, 95]], 13000: [[54, 95]], 13280: [[55, 96]], 13560: [[55, 97]], 13840: [[56, 97]],
        },
        units: { 13560: [[67, 84], [66, 83], [67, 82], [68, 84], [66, 82], [67, 83], [65, 82], [68, 83]] },
    } },
];

for (const { name, country, map, events, planned, scene } of sites) test(`AC-3 ${name}: the cell of every planned building`, async () => {
    const { game, ai } = await setup(country, map);
    for (const unit of [...ai.getOwnedObjects()]) game.unspawnObject(unit);
    ai.enemyHouse = game.getCombatants().find(p => !p.isAi);
    const hp = game.houseProduction!;
    const at = (x: number, y: number) => game.map.tiles.getByMapCoords(x, y)!;
    const defences = game.rules.ai.baseDefenses.flat();
    let checked = 0;
    for (const [frame, sign, type, x, y] of events as [number, string, string, number, number][]) {
        if (sign === '-') {
            const lost = [...ai.buildings].find(b => b.name === type && b.tile.rx === x && b.tile.ry === y);
            if (lost) game.unspawnObject(lost);
            continue;
        }
        const mined = Object.entries(scene?.mined ?? {}).filter(([since]) => Number(since) <= frame).flatMap(([, cells]) => cells);
        for (const [rx, ry] of mined) {
            for (const o of [...game.map.getGroundObjectsOnTile(at(rx, ry))]) if (o.isOverlay()) game.unspawnObject(o);
        }
        const squad = (scene?.units?.[frame] ?? []).map(([rx, ry]) => {
            const unit = game.createUnitForPlayer(game.rules.getObject('E2', ObjectType.Infantry), ai);
            game.spawnObject(unit, at(rx, ry));
            return unit;
        });
        const rules = game.rules.getBuilding(type);
        const label = (name: string, rx?: number, ry?: number) => `${frame} ${name} ${rx},${ry}`;
        // A captured tech building was never planned. It changes hands and gets no spacer marks of the new house.
        const captured = /^CA/.test(type);
        // A Slave Miner deploys where the ore is. Only the first YAREFN comes from the plan.
        const slaveMiner = type === 'YAREFN' && frame > 1920;
        if (defences.includes(type)) {
            // The draws of the run are not known: the cell must be one that some draw reaches with this type.
            const found = new Set<string>();
            const saved = game.generateRandomInt;
            for (let category = 0; category < 3; category++) for (let roll = 0; roll < 8; roll++) {
                let n = 0;
                game.generateRandomInt = (lo: number, hi: number) => {
                    n++;
                    if (n === 1) return 99;
                    if (lo < 0) return n - 2 === category ? hi : lo;
                    return Math.round(lo + (hi - lo) * roll / 7);
                };
                const node: any = { name: '-1', pseudo: -1, rx: 0, ry: 0, placed: false, attempts: 0 };
                if (resolveDefence(game, ai, [node], node)) found.add(label(node.name, node.rx, node.ry));
            }
            game.generateRandomInt = saved;
            expect([...found]).toContain(label(type, x, y));
            checked++;
        }
        else if (!rules.constructionYard && !captured && !slaveMiner) {
            const tile = findSite(game, ai, rules);
            expect(label(type, tile?.rx, tile?.ry)).toBe(label(type, x, y));
            checked++;
        }
        for (const unit of squad) game.unspawnObject(unit);
        const owner = captured ? game.getAllPlayers().find(p => p.isNeutral)! : ai;
        const building = game.getConstructionWorker(owner).placeAt(type, at(x, y), true)[0];
        if (captured) game.changeObjectOwner(building, ai);
        if (rules.constructionYard) hp.baseSpawnCells.set(ai, at(x, y));
    }
    expect(checked).toBe(planned);
    game.dispose();
}, 120000);
