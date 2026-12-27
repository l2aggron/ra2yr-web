/**
 * bun scripts/cliff-land-census.ts [gameres-dir] [--out directory] [--force]
 * Compare the same occupied cells twice. Only the ground land changes.
 */
import { TerrainType } from '../redalert2/src/engine/type/TerrainType';
import { LandType, getLandType } from '../redalert2/src/game/type/LandType';
import type { Tile, TileCollection } from '../redalert2/src/game/map/TileCollection';
import type { TileOccupation } from '../redalert2/src/game/map/TileOccupation';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { VirtualFileSystem } from '../redalert2/src/data/vfs/VirtualFileSystem';
import { IniFile } from '../redalert2/src/data/IniFile';
import { MapFile } from '../redalert2/src/data/MapFile';
import { SpeedType } from '../redalert2/src/game/type/SpeedType';
import { Terrain } from '../redalert2/src/game/map/Terrain';
import { NO_TEAM_ID } from '../redalert2/src/game/gameopts/constants';
import { AiDifficulty } from '../redalert2/src/game/gameopts/GameOpts';

interface Images {
    getTileImage(num: number, sub: number, select: () => number): unknown;
    isCliffTile(num: number): boolean;
}
function oldLand(tile: Tile, marked: boolean, objects: any[]) {
    const base = getLandType(tile.terrainType);
    if (marked || base === LandType.Rock) return LandType.Rock;
    for (const obj of objects) {
        if ((obj.isOverlay() || obj.isBuilding()) && obj.rules.wall) return LandType.Wall;
        if (!obj.isOverlay()) continue;
        if (obj.isTiberium()) return LandType.Tiberium;
        if (obj.rules.noUseTileLandType !== false && obj.rules.land !== LandType.Clear) return obj.rules.land;
    }
    return base;
}

export function compareLand(tiles: TileCollection, sets: Images, occupation: TileOccupation, key: number,
    islands: () => (number | undefined)[]) {
    const marked = new Set<Tile>();
    const fullDrop = new Set<Tile>();
    if (key >= 2) tiles.forEach(high => {
        if (high.terrainType !== TerrainType.Cliff && !sets.isCliffTile(high.tileNum)) return;
        // ceiling: use the first TMP variant for image height, as bridge-deck-census
        // does. Capture variant indices at load if cliff heights ever vary.
        const image = sets.getTileImage(high.tileNum, high.subTile, () => 0) as { height: number };
        if (image.height !== 4) return;
        for (const [dx, dy] of [[-2, -2], [-1, -1], [-1, 1], [1, -1], [0, 1], [1, 0]]) {
            const low = tiles.getByMapCoords(high.rx + dx, high.ry + dy);
            if (!low || low.z >= high.z) continue;
            if (low.z + 4 <= high.z) fullDrop.add(low);
            if (!low.rampType && low.terrainType !== TerrainType.Cliff && low.terrainType !== TerrainType.Rough)
                marked.add(low);
        }
    });
    const toRock: Record<string, number> = {};
    const fromRock: Record<string, number> = {};
    const changed = new Map<Tile, LandType>();
    const after = islands();
    let before: ReturnType<typeof islands>;
    try {
        tiles.forEach(tile => {
            const objects = occupation.getObjectsOnTile(tile);
            const old = oldLand(tile, marked.has(tile), objects);
            if (old === tile.landType) return;
            changed.set(tile, tile.landType);
            const nowRock = tile.landType === LandType.Rock;
            if (nowRock || old === LandType.Rock) {
                const counts = nowRock ? toRock : fromRock;
                // One primary reason per cell, even with several higher neighbours.
                const reason = objects.some(o => o.isOverlay() && o.isTiberium()) ? 'ore'
                    : objects.some(o => (o.isOverlay() && o.rules.noUseTileLandType !== false) ||
                        (o.isBuilding() && o.rules.wall)) ? 'overlay'
                    : key !== 2 ? 'key'
                    : nowRock ? (tile.rampType ? 'ramp' : 'nonCliff')
                    : !fullDrop.has(tile) && !tile.belowCliff ? 'gap' : 'otherLand';
                counts[reason] = (counts[reason] ?? 0) + 1;
            }
            tile.landType = old;
        });
        before = islands();
    } finally {
        for (const [tile, land] of changed) tile.landType = land;
    }
    const pairs = [];
    for (let a = 0; a < after.length; a++) {
        for (let b = a + 1; b < after.length; b++) {
            const connected = (ids: typeof after) => ids[a] !== undefined && ids[a] === ids[b];
            pairs.push({ a, b, before: connected(before), after: connected(after) });
        }
    }
    return { toRock, fromRock, pairs };
}

// bridge-deck-census exports no helpers. Read the headless engine's mounted
// archives in census order for both PKTs and maps, ignoring loose files.
function catalog(vfs: VirtualFileSystem) {
    const mounted = vfs.listArchives();
    const names = [
        'langmd.mix', 'language.mix', 'ra2md.mix', 'ra2.mix', 'cachemd.mix', 'cache.mix', 'loadmd.mix', 'load.mix',
        'localmd.mix', 'local.mix', 'ntrlmd.mix', 'neutral.mix', 'audiomd.mix', 'audio.mix', 'conquer.mix',
        'conqmd.mix', 'genermd.mix', 'generic.mix', 'isogenmd.mix', 'isogen.mix', 'cameomd.mix', 'cameo.mix',
        'cameocd.mix', 'multimd.mix', 'multi.mix',
        ...mounted.filter(name => /^(ecache|expand|elocal)(md)?\d\d\.mix$/.test(name)),
        ...mounted.filter(name => name.endsWith('.mmx')).sort(),
        ...mounted.filter(name => name.endsWith('.yro')).sort(),
    ].filter(name => vfs.hasArchive(name));
    const owner = (file: string) => names.find(name => vfs.getArchive(name)!.containsFile(file));
    const maps = new Map<string, string>();
    const problems: string[] = [];
    for (const pkt of ['missionsmd.pkt', ...names.map(name => name.replace(/\.[^.]+$/, '.pkt'))]) {
        const archive = owner(pkt);
        if (!archive) {
            if (pkt === 'missionsmd.pkt') problems.push('Missing ' + pkt);
            continue;
        }
        const ini = new IniFile(vfs.getArchive(archive)!.openFile(pkt));
        const multi = ini.getSection('MultiMaps');
        if (!multi) {
            problems.push(pkt + ' missing MultiMaps');
            continue;
        }
        for (const raw of multi.entries.values()) {
            const key = Array.isArray(raw) ? raw[0] : raw;
            const section = ini.getSection(key);
            if (!section) {
                problems.push(pkt + ' missing ' + key);
                continue;
            }
            const file = (section.getString('File') || section.name + '.map').toLowerCase();
            if (!maps.has(file)) maps.set(file, pkt);
        }
    }
    return { names, maps, problems, owner };
}

export async function census(dir: string) {
    const { loadHeadlessEngine, createHeadlessGame } = await import('../redalert2/src/test/support/headlessGame');
    const { vfs } = await loadHeadlessEngine(dir);
    const { names, maps, problems, owner } = catalog(vfs);
    const rows = [];
    for (const name of [...maps.keys()].sort()) {
        try {
            const archive = owner(name);
            if (!archive) throw Error('No archive holds this map');
            const mapFile = new MapFile(vfs.getArchive(archive)!.openFile(name));
            const starts = mapFile.startingLocations;
            if (starts.length < 2) throw Error('Fewer than two starts');
            const game = await createHeadlessGame({
                mapFile, gameId: 'cliff-land', timestamp: 1765670400000, localPlayerName: 'Human',
                gameOpts: {
                    gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
                    buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
                    multiEngineer: false, noDogEngiKills: false, mapName: name, mapTitle: name, mapDigest: '',
                    mapSizeBytes: 0, maxSlots: starts.length, mapOfficial: true,
                    humanPlayers: [{ name: 'Human', countryId: 0, colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
                    aiPlayers: [{ difficulty: AiDifficulty.Normal, countryId: 1, colorId: 1, startPos: 1, teamId: NO_TEAM_ID },
                        ...Array(starts.length - 2).fill(undefined)],
                },
            });
            try {
                const { tiles, tileOccupation, mapBounds } = game.map;
                const result = compareLand(tiles, tiles.tileSets, tileOccupation, game.rules.general.cliffBackImpassability, () => {
                    const terrain = new Terrain(tiles, mapFile.theaterType, mapBounds, tileOccupation, game.rules);
                    try {
                        const ids = terrain.getIslandIdMap(SpeedType.Track, false, false);
                        return starts.map(({ x, y }) => {
                            const tile = tiles.getByMapCoords(x, y);
                            if (!tile) throw Error('Missing start at ' + x + ',' + y);
                            return ids.get(tile, false);
                        });
                    } finally {
                        terrain.dispose();
                    }
                });
                rows.push({ name, archive, listedBy: maps.get(name), starts, ...result });
                console.log(name, JSON.stringify(result));
                for (const pair of result.pairs) {
                    if (pair.before && !pair.after) problems.push(name + ' lost ' + pair.a + '-' + pair.b);
                }
            } finally {
                game.dispose();
            }
        } catch (error) {
            console.error('[cliff-land-census]', name, error);
            problems.push(name + ': ' + String(error));
        }
    }
    if (!maps.size) problems.push('Empty map list');
    return { archives: names, listed: maps.size, rows, problems };
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const out = args.indexOf('--out');
    const root = resolve(import.meta.dir, '..');
    const dest = out < 0 ? join(root, '.cache', 'cliff-land-census') : args[out + 1];
    const dir = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--out');
    const result = await census(dir ?? join(root, 'gameres-export'));
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'census.json'), JSON.stringify(result, null, 2), { flag: args.includes('--force') ? 'w' : 'wx' });
    console.log('Maps', result.rows.length, 'of', result.listed, 'problems', result.problems);
    if (result.problems.length) process.exitCode = 1;
}
