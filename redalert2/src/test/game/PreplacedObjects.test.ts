// preplaced-objects 1.3: a campaign creates every `[Units]`, `[Infantry]`,
// `[Structures]` and `[Aircraft]` line for the house of that name, with retail's
// health and veterancy rules (SPEC-HSCN-5, -21, -23, -24, -25). A skirmish names its
// houses `<human player>`, `Computer` and `Neutral` (SPEC-HSCN-59, task
// skirmish-preplaced-parity). The fixture is xeb5.map with its houses replaced and its object
// sections cut, so every placed object is one of the lines written below.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import type { MapFile } from '@/data/MapFile';
import { Engine } from '@/engine/Engine';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { preplacedHitPoints, sessionHouseFor } from '@/game/PreplacedObjects';
import { Rules } from '@/game/rules/Rules';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';
import { CAMPAIGN_BASE_MAP as MAP_NAME, campaignGame as campaignGameOn, campaignMap as campaignMapFrom } from '@/test/support/campaignMap';

const TIMEOUT_MS = 120_000;
const SEED_GAME_ID = 'preplaced-objects';
const SEED_TIMESTAMP = 1_765_670_400_000;

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[PreplacedObjects] gameres-export not found; tests skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

describe('preplacedHitPoints (SPEC-HSCN-23, -24)', () => {
    test('AC-4 hit points table: trunc(Strength x HEALTH / 256) for a non-structure (retail chop mode)', () => {
        expect(preplacedHitPoints(300, 128, false)).toBe(150);
        expect(preplacedHitPoints(125, 64, false)).toBe(31); // 31.25
        expect(preplacedHitPoints(200, 100, false)).toBe(78); // 78.125
        expect(preplacedHitPoints(300, 130, false)).toBe(152); // 152.34
        expect(preplacedHitPoints(125, 200, false)).toBe(97); // 97.66: truncated, round would give 98
        expect(preplacedHitPoints(150, 100, false)).toBe(58); // 58.59: round would give 59
        expect(preplacedHitPoints(125, 128, false)).toBe(62); // 62.5: round would give 63
    });

    test('AC-5 snap to full: a result above Strength - 3 becomes Strength', () => {
        expect(preplacedHitPoints(300, 255, false)).toBe(300); // 298.83 -> 298 > 297
        expect(preplacedHitPoints(300, 254, false)).toBe(297); // 297.66 -> 297 is not above 297: no snap
        expect(preplacedHitPoints(300, 253, false)).toBe(296); // 296.48 -> 296 is not above 297
        expect(preplacedHitPoints(300, 252, false)).toBe(295);
    });

    test('AC-6 HEALTH 0 non-structure has 1 hit point', () => {
        expect(preplacedHitPoints(125, 0, false)).toBe(1);
        expect(preplacedHitPoints(300, 1, false)).toBe(1); // 1.17 -> 1
    });

    test('AC-6 HEALTH 0 infantryman keeps 1 hit point in a campaign', async () => {
        const { placed } = await campaignWith([infantry('Americans', 'E1', 0)]);
        expect(placed(0)[0].healthTrait.getHitPoints()).toBe(1);
    }, TIMEOUT_MS);

    test('AC-7 structure HEALTH 300 gives Strength: HEALTH is capped at 256 first', () => {
        expect(preplacedHitPoints(750, 300, true)).toBe(750);
    });

    test('AC-8 structure has no floor: HEALTH 0 gives 0', () => {
        expect(preplacedHitPoints(750, 0, true)).toBe(0);
        expect(preplacedHitPoints(750, 1, true)).toBe(2); // 2.93 -> 2, no snap
    });
});

describe('sessionHouseFor (SPEC-HSCN-59)', () => {
    const house = (id: string, f: { isNeutral?: boolean; isObserver?: boolean; isAi?: boolean }) => ({ id, isNeutral: false, isObserver: false, isAi: false, ...f });
    const players = [house('obs', { isObserver: true }), house('ai1', { isAi: true }), house('h1', {}), house('ai2', { isAi: true }), house('h2', {}), house('n', { isNeutral: true })];
    test('1.3b AC-1 session house names: Neutral, Computer and <human player> find their house, any other name none', () => {
        expect(sessionHouseFor('Neutral', players)?.id).toBe('n');
        expect(sessionHouseFor('Computer', players)?.id).toBe('ai1');
        expect(sessionHouseFor('<human player>', players)?.id).toBe('h1');
        for (const other of ['Special', 'Americans', '<Player @ A>', 'computer', '']) {
            expect(sessionHouseFor(other, players)).toBeUndefined();
        }
        expect(sessionHouseFor('Computer', [players[2]])).toBeUndefined();
    });
});

// ---- the campaign fixture ------------------------------------------------------

const COUNTRIES = [
    '[Countries]', '0=Americans', '1=Russians',
].join('\n');

/** `Usurpers` is a house whose country, Russians, is also the player house's country. */
const HOUSES = [
    '[Houses]', '0=Americans', '1=Russians', '2=Usurpers', '3=Neutral',
    '[Americans]', 'Country=Americans', 'Color=Gold',
    '[Russians]', 'Country=Russians', 'Color=DarkRed',
    '[Usurpers]', 'Country=Russians', 'Color=Purple',
    '[Neutral]', 'Country=Neutral', 'Color=Grey',
].join('\n');

const OBJECT_SECTIONS = ['Units', 'Infantry', 'Structures', 'Aircraft'];

interface Row { section: 'Units' | 'Infantry' | 'Structures' | 'Aircraft'; line: (x: number, y: number) => string }

/** Field layouts of the test lines: Units 15, Infantry 15, Aircraft 14 (retail writes 12; the reader ignores the extra two), Structures 17. */
const unit = (owner: string, type: string, health: number | string, veterancy = 0, facing = 64): Row => ({
    section: 'Units', line: (x, y) => `${owner},${type},${health},${x},${y},${facing},Guard,None,${veterancy},-1,0,-1,0,1,1`,
});
const infantry = (owner: string, type: string, health: number, veterancy = 0, facing = 64): Row => ({
    section: 'Infantry', line: (x, y) => `${owner},${type},${health},${x},${y},2,Guard,${facing},None,${veterancy},-1,0,0,1,1`,
});
const aircraft = (owner: string, type: string, health: number, veterancy = 0, facing = 64): Row => ({
    section: 'Aircraft', line: (x, y) => `${owner},${type},${health},${x},${y},${facing},Guard,None,${veterancy},-1,0,-1,1,1`,
});
const structure = (owner: string, type: string, health: number | string): Row => ({
    section: 'Structures', line: (x, y) => `${owner},${type},${health},${x},${y},0,None,1,0,1,0,0,None,None,None,1,0`,
});

/** Row i sits at (x0 + 4i, y0): far enough apart that no object blocks the next. */
const CELL_STEP = 4;
const cellOf = (mapFile: MapFile, index: number) => {
    const wp = mapFile.waypoints[0];
    return { x: wp.rx + CELL_STEP * index, y: wp.ry };
};

function objectSections(mapFile: MapFile, rows: Row[]): string {
    const bySection = new Map<string, string[]>();
    rows.forEach((row, i) => {
        const { x, y } = cellOf(mapFile, i);
        const lines = bySection.get(row.section) ?? [];
        lines.push(`${lines.length}=${row.line(x, y)}`);
        bySection.set(row.section, lines);
    });
    return [...bySection].map(([name, lines]) => `[${name}]\n${lines.join('\n')}`).join('\n');
}

/** A campaign game whose placed objects are exactly `rows`; the player house is Russians. */
async function campaignWith(rows: Row[]) {
    const loaded = await getEngine();
    const base = campaignMapFrom(loaded, 'Player=Russians', COUNTRIES + '\n' + HOUSES, OBJECT_SECTIONS);
    // The cells depend on the map's first waypoint, so the sections are added in a second pass.
    const mapFile = campaignMapFrom(loaded, 'Player=Russians', COUNTRIES + '\n' + HOUSES + '\n' + objectSections(base, rows), OBJECT_SECTIONS);
    const game = await campaignGameOn(mapFile, 'Russians', SEED_GAME_ID, SEED_TIMESTAMP);
    const placed = (index: number) => {
        const { x, y } = cellOf(mapFile, index);
        return game.world.getAllObjects().filter((o: any) => o.tile?.rx === x && o.tile?.ry === y && !o.isSmudge?.());
    };
    return { game, placed, mapFile };
}

describe.skipIf(!gameRes.dir)('campaign: the map objects of every house (real rules, xeb5.map as a campaign)', () => {
    test('AC-1 a non-neutral house\'s unit spawns with its owner', async () => {
        const { game, placed } = await campaignWith([unit('Americans', 'HTNK', 256), unit('Usurpers', 'HTNK', 256)]);
        expect(placed(0).map((o: any) => o.owner.name)).toEqual(['Americans']);
        expect(placed(1).map((o: any) => o.owner.name)).toEqual(['Usurpers']);
        expect(game.getPlayerByName('Americans').getOwnedObjects(true).length).toBe(1);
    }, TIMEOUT_MS);

    test('AC-2 owner by house name, not country: Usurpers shares Russians\' country and gets its own object', async () => {
        const { game, placed } = await campaignWith([unit('Usurpers', 'HTNK', 256), unit('usurpers', 'HTNK', 256)]);
        expect(placed(0).map((o: any) => o.owner.name)).toEqual(['Usurpers']);
        expect(game.getPlayerByName('Russians').getOwnedObjects(true).length).toBe(0);
        // The compare is case-sensitive: no house is named `usurpers`, so the line places nothing.
        expect(placed(1)).toEqual([]);
    }, TIMEOUT_MS);

    test('AC-3 player structure placed in a campaign', async () => {
        const { placed } = await campaignWith([structure('Russians', 'GAPOWR', 256)]);
        const objects = placed(0).filter((o: any) => o.name === 'GAPOWR');
        expect(objects.length).toBe(1);
        expect(objects[0].owner.name).toBe('Russians');
    }, TIMEOUT_MS);

    test('AC-4 hit points table, AC-5 snap to full, AC-6 floor of 1: unit, infantryman and aircraft', async () => {
        const { placed } = await campaignWith([
            unit('Americans', 'HTNK', 128), infantry('Americans', 'E1', 64), aircraft('Americans', 'ORCA', 100),
            infantry('Americans', 'E1', 200), unit('Americans', 'HTNK', 255),
        ]);
        const hp = (i: number) => {
            const o = placed(i)[0];
            return { max: o.healthTrait.getMaxHitPoints(), hp: o.healthTrait.getHitPoints() };
        };
        expect(hp(0)).toEqual({ max: 400, hp: 200 });
        expect(hp(1)).toEqual({ max: 125, hp: 31 });
        expect(hp(2)).toEqual({ max: 150, hp: 58 }); // 58.59 truncates
        expect(hp(3)).toEqual({ max: 125, hp: 97 }); // 97.66 truncates
        expect(hp(4)).toEqual({ max: 400, hp: 400 }); // 398.4 -> 398 is above 397
    }, TIMEOUT_MS);

    test('AC-7 structure HEALTH 300 gives Strength, and AC-8 a structure at HEALTH 0 gets no floor', async () => {
        const { placed } = await campaignWith([structure('Americans', 'GAPOWR', 300), structure('Americans', 'GAPOWR', 128), structure('Americans', 'GAPOWR', 0)]);
        const power = (i: number) => placed(i).filter((o: any) => o.name === 'GAPOWR');
        expect(power(0).map((o: any) => o.healthTrait.getHitPoints())).toEqual([power(0)[0].healthTrait.getMaxHitPoints()]);
        expect(power(1).map((o: any) => o.healthTrait.getHitPoints())).toEqual([375]); // GAPOWR Strength 750 x 128 / 256
        // Zero hit points is not lifted to 1: no living building stands on that cell.
        expect(power(2).filter((o: any) => o.healthTrait.getHitPoints() > 0)).toEqual([]);
    }, TIMEOUT_MS);

    test('1.3b AC-14 campaign: a non-numeric HEALTH reads as 0 (atoi), so the unit has 1 hit point and the structure falls', async () => {
        const { placed } = await campaignWith([unit('Americans', 'HTNK', 'abc'), structure('Americans', 'GAPOWR', 'abc'), unit('Americans', 'HTNK', '128x')]);
        expect(placed(0).map((o: any) => o.healthTrait.getHitPoints())).toEqual([1]);
        expect(placed(1).filter((o: any) => o.name === 'GAPOWR' && o.healthTrait.getHitPoints() > 0)).toEqual([]);
        expect(placed(2).map((o: any) => o.healthTrait.getHitPoints())).toEqual([200]); // HTNK Strength 400 x 128 / 256
    }, TIMEOUT_MS);

    test('AC-9 veterancy x 0.01: 100 is veteran; AC-10: 200 is elite', async () => {
        const { placed } = await campaignWith([
            unit('Americans', 'HTNK', 256, 0), unit('Americans', 'HTNK', 256, 100), unit('Americans', 'HTNK', 256, 200),
            infantry('Americans', 'E1', 256, 100), aircraft('Americans', 'ORCA', 256, 200),
        ]);
        const rank = (i: number) => placed(i)[0].veteranLevel;
        expect(rank(0)).toBe(VeteranLevel.None);
        expect(rank(1)).toBe(VeteranLevel.Veteran);
        expect(rank(2)).toBe(VeteranLevel.Elite);
        expect(rank(3)).toBe(VeteranLevel.Veteran);
        expect(rank(4)).toBe(VeteranLevel.Elite);
    }, TIMEOUT_MS);
});

// ---- skirmish: neutral only, pinned ---------------------------------------------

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

async function skirmishGame(mapFile: MapFile) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP, localPlayerName: 'Human',
    });
}

/**
 * `Game.getHash()` after `Game.init` of xeb5.map as a skirmish. Re-measured under 8.2c-1's
 * wider hash (task hash-coverage: twelve more traits fold their state); it was 3018863858
 * on master before that task, and 1129504769 before HealthTrait folded projectedHitPoints
 * as a double (review 1 of that task). Re-measured again under 8.2c-2 (task
 * hash-coverage-rest: the rest of the stateful traits and the weapon name fold in); it was
 * 3894382514 before that task, and 239352855 before its second pass folded every field of
 * the seven traits 8.2c-1 had listed to extend (the player's PowerTrait among them), and
 * 3856572519 before its review-1 fix pass (ProductionTrait's speedCheat out of the hash,
 * ParasiteableTrait's beingBoarded in). Re-measured under 8.2c-3 (task hash-coverage-objects:
 * the owner, the class fields, credits as a double and the production fold in); it was
 * 4229875630 before that task. The map-object count is unchanged. Task
 * skirmish-preplaced-parity left it at 2208053465: xeb5 carries only Neutral lines at full
 * health, which the new reader places the same way. Re-measured under 8.2c-4 (task
 * hash-coverage-game: the countdown, the afterTick queue, the triggers and the objects in limbo
 * fold in); it was 2208053465 before that task. Re-measured under 5.9h (task yr-crates-retail: a
 * building folds in its crate bonuses); it was 597318738 before that task. Re-measured under 5.5di
 * (task yr-rad-site-level-decay: the radiation trait has no map-wide timers any more); it was
 * 1149586032, and folding the two absent timers (-1, -1) back in gives that number again.
 * Re-measured under 5.4i-2 (task yr-cloak-sensors-per-house: each house folds in its cloak sensor
 * counts); it was 3663021014, and leaving that one entry out gives it again. Re-measured under
 * 5.5ai (task yr-submerge-stages: the order trait folds in the tick a parasite's paralysis ends);
 * it was 3818731605, and leaving that one entry out gives it again.
 * Re-measured after the oil derrick fix (tech-income SPEC-INCOME-1: the timer of the five CAOILD runs
 * from their placement); it was 2870777917, and the old OilDerrickTrait gives it again.
 * Re-measured after the house edge (SPEC-HSCN-157: each house folds in its baseEdge); it was 55012520,
 * and leaving that one entry out gives it again.
 * SPEC-CREW-2 adds hasChangedOwner to each building. Omitting that entry restores 932259578.
 * Re-measured after SPEC-ROBO-1: the drain and Magnetron traits drop their disabled flags. Folding the zeros
 * back in restores 515755834.
 * Re-measured when retail's house AI took the skirmish seats: the hash folds in aiTriggers and houseProduction,
 * and an AI seat gets its start money and hate timer. Leaving these out gives 475410562 again.
 * Re-measured after the oracle runs (SPEC-SKAI-146: the first trigger timer is TeamDelays + 175 per house; the
 * alliance flag of the house state is gone); the old timer and a zero for the flag give 672600375 again.
 */
const SKIRMISH_XEB5_HASH = 1055480287;
const SKIRMISH_XEB5_MAP_OBJECTS = 32;
/** Neutral objects of xeb5 as `name@cell:hit points`, sorted; measured on the pre-1.3b reader. */
const XEB5_NEUTRAL_ROWS = 'CAMSC06@66,46:10|CAMSC07@45,57:600|CAMSC07@59,107:600|CAMSC07@63,43:600|CAMSC07@90,81:600|CAMSC08@34,79:200|CAMSC08@36,76:200|CAMSC08@51,103:200|CAMSC08@64,46:200|CAMSC08@89,79:200|CAMSC09@37,80:200|CAMSC09@44,55:200|CAMSC09@59,110:200|CAMSC09@66,44:200|CAOILD@49,96:1000|CAOILD@57,71:1000|CAOILD@65,62:1000|CAOILD@77,63:1000|CAOILD@90,38:1000|INYELWLAMP@45,43:6000|INYELWLAMP@50,98:6000|INYELWLAMP@59,70:6000|INYELWLAMP@64,64:6000|INYELWLAMP@79,63:6000|INYELWLAMP@91,37:6000|INYELWLAMP@94,93:6000|NANRCT@41,40:1000|NANRCT@90,90:1000|NEGLAMP@100,53:1000|NEGLAMP@32,82:1000|NEGLAMP@61,109:1000|NEGLAMP@76,29:1000';

describe.skipIf(!gameRes.dir)('skirmish: map objects by the session house names (SPEC-HSCN-5, -21, -23..-26)', () => {
    test('1.3b AC-10 skirmish pin: the state hash after Game.init on xeb5', async () => {
        const loaded = await getEngine();
        const game = await skirmishGame(loadMapFile(loaded, MAP_NAME));
        const mapObjects = game.world.getAllObjects().filter((o: any) => o.owner?.isNeutral && !o.isSmudge?.() && !o.isOverlay?.() && !o.isTerrain?.());
        expect({ hash: game.getHash(), mapObjects: mapObjects.length }).toEqual({ hash: SKIRMISH_XEB5_HASH, mapObjects: SKIRMISH_XEB5_MAP_OBJECTS });
    }, TIMEOUT_MS);

    test('characterisation: the neutral objects of xeb5 (name, cell, hit points) before and after 1.3b', async () => {
        const loaded = await getEngine();
        const game = await skirmishGame(loadMapFile(loaded, MAP_NAME));
        const rows = game.world.getAllObjects()
            .filter((o: any) => o.owner?.isNeutral && !o.isSmudge?.() && !o.isOverlay?.() && !o.isTerrain?.())
            .map((o: any) => `${o.name}@${o.tile.rx},${o.tile.ry}:${o.healthTrait.getHitPoints()}`)
            .sort();
        expect(rows.join('|')).toBe(XEB5_NEUTRAL_ROWS);
    }, TIMEOUT_MS);

    /** xeb5.map as a skirmish, with `lines` added to `section` (a new section, or after the header of an existing one). */
    async function skirmishWithSection(section: 'Units' | 'Infantry' | 'Structures', lines: string[]) {
        const loaded = await getEngine();
        const { MapFile: MapFileClass } = await import('@/data/MapFile');
        const text = loaded.vfs.openFile(MAP_NAME).readAsString();
        const added = lines.map((l, n) => `${9000 + n}=${l}`).join('\n');
        const header = new RegExp(`^\\[${section}\\][ \\t]*\\r?\\n`, 'm');
        const edited = header.test(text) ? text.replace(header, (h) => `${h}${added}\n`) : `${text}\n[${section}]\n${added}\n`;
        return skirmishGame(new MapFileClass(edited));
    }
    const wp = (loaded: HeadlessEngine) => loadMapFile(loaded, MAP_NAME).waypoints[0];
    const at = (game: any, name: string, x: number, y: number) =>
        game.world.getAllObjects().filter((o: any) => o.name === name && o.tile?.rx === x && o.tile?.ry === y);
    const UNIT_TAIL = '64,Guard,None,0,-1,0,-1,0,1,1';
    const infantryLine = (owner: string, health: number, veterancy: number, x: number, y: number) =>
        `${owner},E1,${health},${x},${y},2,Guard,64,None,${veterancy},-1,0,0,1,1`;
    const structureLine = (owner: string, x: number, y: number) => `${owner},GAPOWR,256,${x},${y},0,None,1,0,1,0,0,None,None,None,1,0`;

    test('1.3b AC-2 a Units line of Computer goes to the first AI', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Units', [`Computer,HTNK,256,${rx + 2},${ry + 2},${UNIT_TAIL}`]);
        const [tank] = at(game, 'HTNK', rx + 2, ry + 2);
        expect(tank.owner.isAi).toBe(true);
        expect(tank.owner).toBe(game.playerList.getAll().find((p: any) => p.isAi));
    }, TIMEOUT_MS);

    test('1.3b AC-3 a Structures line of Computer is placed for the first AI', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Structures', [structureLine('Computer', rx + 2, ry + 2)]);
        const [power] = at(game, 'GAPOWR', rx + 2, ry + 2);
        expect(power.owner.isAi).toBe(true);
    }, TIMEOUT_MS);

    test('1.3b AC-4 an Infantry line of <human player> goes to the human', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Infantry', [infantryLine('<human player>', 256, 0, rx + 2, ry + 2)]);
        const [e1] = at(game, 'E1', rx + 2, ry + 2);
        expect(e1.owner.name).toBe('Human');
    }, TIMEOUT_MS);

    test('1.3b AC-5 a Structures line of <human player> is skipped (c:67738)', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Structures', [structureLine('<human player>', rx + 2, ry + 2), structureLine('Computer', rx + 6, ry + 2)]);
        expect(at(game, 'GAPOWR', rx + 2, ry + 2)).toEqual([]);
        expect(at(game, 'GAPOWR', rx + 6, ry + 2).length).toBe(1);
    }, TIMEOUT_MS);

    test('1.3b AC-6 a country name or <Player @ A> finds no house and places nothing', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Units', [
            `Russians,HTNK,256,${rx + 2},${ry + 2},${UNIT_TAIL}`, `Americans,HTNK,256,${rx + 3},${ry + 2},${UNIT_TAIL}`,
            `<Player @ A>,HTNK,256,${rx + 4},${ry + 2},${UNIT_TAIL}`, `Special,HTNK,256,${rx + 5},${ry + 2},${UNIT_TAIL}`,
        ]);
        for (const dx of [2, 3, 4, 5]) {
            expect(at(game, 'HTNK', rx + dx, ry + 2)).toEqual([]);
        }
    }, TIMEOUT_MS);

    test('1.3b AC-7 neutral E1 with HEALTH 128 has 62 and with HEALTH 255 has 125 (snap to full)', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Infantry', [infantryLine('Neutral', 128, 0, rx + 2, ry + 2), infantryLine('Neutral', 255, 0, rx + 3, ry + 2)]);
        expect(at(game, 'E1', rx + 2, ry + 2)[0].healthTrait.getHitPoints()).toBe(62);
        expect(at(game, 'E1', rx + 3, ry + 2)[0].healthTrait.getHitPoints()).toBe(125);
    }, TIMEOUT_MS);

    test('1.3b AC-8 neutral E1 with HEALTH 0 has 1 hit point', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Infantry', [infantryLine('Neutral', 0, 0, rx + 2, ry + 2)]);
        expect(at(game, 'E1', rx + 2, ry + 2)[0].healthTrait.getHitPoints()).toBe(1);
    }, TIMEOUT_MS);

    test('1.3b AC-14 skirmish: a non-numeric HEALTH does not abort Game.init; it reads as 0 (atoi)', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Infantry', [`Neutral,E1,abc,${rx + 2},${ry + 2},2,Guard,64,None,0,-1,0,0,1,1`, `Neutral,E1,128x,${rx + 3},${ry + 2},2,Guard,64,None,0,-1,0,0,1,1`]);
        expect(at(game, 'E1', rx + 2, ry + 2)[0].healthTrait.getHitPoints()).toBe(1);
        expect(at(game, 'E1', rx + 3, ry + 2)[0].healthTrait.getHitPoints()).toBe(62);
    }, TIMEOUT_MS);

    test('1.3b AC-14 skirmish: a Structures line with a non-numeric HEALTH has 0 hit points and stands nowhere', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Structures', [`Computer,GAPOWR,abc,${rx + 2},${ry + 2},0,None,1,0,1,0,0,None,None,None,1,0`]);
        expect(at(game, 'GAPOWR', rx + 2, ry + 2).filter((o: any) => o.healthTrait.getHitPoints() > 0)).toEqual([]);
    }, TIMEOUT_MS);

    test('1.3b AC-9 Veterancy=100 gives Veteran, 200 gives Elite', async () => {
        const { rx, ry } = wp(await getEngine());
        const game = await skirmishWithSection('Infantry', [infantryLine('Neutral', 256, 100, rx + 2, ry + 2), infantryLine('Neutral', 256, 200, rx + 3, ry + 2), infantryLine('Neutral', 256, 0, rx + 4, ry + 2)]);
        expect(at(game, 'E1', rx + 2, ry + 2)[0].veteranLevel).toBe(VeteranLevel.Veteran);
        expect(at(game, 'E1', rx + 3, ry + 2)[0].veteranLevel).toBe(VeteranLevel.Elite);
        expect(at(game, 'E1', rx + 4, ry + 2)[0].veteranLevel).toBe(VeteranLevel.None);
    }, TIMEOUT_MS);
});
