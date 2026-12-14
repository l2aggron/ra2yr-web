// Every house's map objects appear in a campaign (task preplaced-objects, row
// 1.3; spec houses-scenario SPEC-HSCN-5, -21, -23..-25).
//
// The page opens `/?mission=sov06lmd.map&speed=6`. sov06lmd (read from retail
// mapsmd03.mix, 2026-12-14): `Player=Russians`, which owns no object; 23 [Units]
// lines of `YuriCountry`, 35 [Infantry] lines (34 `YuriCountry`, 1 `Americans`),
// 80 [Structures] lines across Americans, Alliance, British, YuriCountry and
// Neutral. One non-player, non-neutral line has HEALTH below 256: the
// YuriCountry MIND at 115,119 with HEALTH 192.
//
// Phases, captioned:
//   A  the map loaded as a campaign at speed 6
//   B  for each (house, type) the game holds as many objects as the map has
//      valid lines                                                     AC-16
//   C  the framed cast, every YuriCountry object within CAST_RADIUS tiles
//      of that MIND: owned by YuriCountry (not by the player, not by a
//      Neutral fallback), hit points = the retail formula, direction =
//      the Facing field                                                AC-17, AC-18, AC-19
//
// The mission has run about 550 ticks when the scenario starts, and a unit
// heals in that time (the MIND went from 375 to 451 hit points), so the
// loaded object's hit points no longer show the load. Phase C therefore also
// feeds copies of the MIND line, with HEALTH 100, 192, 255, 0 and 51, through the
// real `Game.createInitialMapTechnos` on free cells beside it and reads their
// hit points in the same synchronous call, before a tick passes.
//
// The cast is revealed (`revealCast.clear`) and framed (`frameCast.visible`)
// before `markAction`, so the recording opens on the framed scene. The reveal
// lifts the shroud for the local player; no asserted number depends on it.
// No sov06lmd line carries a Veterancy, so the veteran ranks are decided by
// the unit test (PreplacedObjects.test.ts AC-9, AC-10), not here.
//
// Env: none of its own. Speed comes from the harness (E2E_GAME_SPEED, 6).
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'sov06lmd.map as a campaign: every house\'s map objects spawn with their own house, retail hit points and the Facing field';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

const PLAYER = 'Russians';
const CAST_HOUSE = 'YuriCountry';
// The one non-full line of a non-player, non-neutral house, 0-based map coordinates as the file has them.
const ANCHOR = { name: 'MIND', rx: 115, ry: 119, health: 192 };
const CAST_RADIUS = 6;
// HEALTH values of the copies: a plain fraction, the line's own 192, a snap to full, a floor of 1, and 51
// (500 x 51 / 256 = 99.6: retail truncates to 99, rounding to nearest would give 100).
const COPY_HEALTH = [100, 192, 255, 0, 51];

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission loaded');
    const loaded = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        return {
            mapName: game.gameOpts?.mapName ?? null,
            gameSpeed: game.gameOpts?.gameSpeed ?? null,
            isCampaign: game.isCampaign,
            local: window.__ra2debug.localPlayer?.name ?? null,
            tick: game.currentTick,
        };
    });
    table('mission', [loaded]);
    expect(loaded.mapName === mission && loaded.isCampaign === true, `the campaign ${mission} loaded`,
        `mapName ${loaded.mapName}, isCampaign ${loaded.isCampaign}`);
    expect(loaded.gameSpeed === config.gameSpeed && config.gameSpeed === 6, 'the mission runs at game speed 6 (gameOpts.gameSpeed)',
        `gameOpts.gameSpeed ${loaded.gameSpeed}, config.gameSpeed ${config.gameSpeed}`);
    expect(loaded.local === PLAYER, `the local player is ${PLAYER}`, `local ${loaded.local}`);

    section('B: one object per valid map line, for every (house, type)');
    const census = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        const mapFile = game.map.mapFile;
        const lines = [...mapFile.vehicles, ...mapFile.infantries, ...mapFile.aircrafts, ...mapFile.structures];
        const key = (owner, name) => `${owner}/${name}`;
        const wanted = new Map();
        for (const line of lines) {
            // A line counts when the game has rules and art for the type, as createInitialMapTechnos checks.
            if (!game.rules.hasObject(line.name, line.type) || !game.art.hasObject(line.name, line.type)) continue;
            wanted.set(key(line.owner, line.name), (wanted.get(key(line.owner, line.name)) ?? 0) + 1);
        }
        const got = new Map();
        for (const object of game.world.getAllObjects()) {
            if (!object.owner || !(object.isInfantry() || object.isVehicle() || object.isAircraft() || object.isBuilding())) continue;
            got.set(key(object.owner.name, object.name), (got.get(key(object.owner.name, object.name)) ?? 0) + 1);
        }
        const rows = [...new Set([...wanted.keys(), ...got.keys()])].sort().map((k) => ({
            house_type: k, mapLines: wanted.get(k) ?? 0, spawned: got.get(k) ?? 0,
        }));
        return {
            rows,
            lines: lines.length,
            valid: [...wanted.values()].reduce((a, b) => a + b, 0),
            spawned: [...got.values()].reduce((a, b) => a + b, 0),
            tick: game.currentTick,
        };
    });
    const mismatched = census.rows.filter((row) => row.mapLines !== row.spawned);
    table('census (mismatches only)', mismatched.length ? mismatched : [{ house_type: '(none)', mapLines: 0, spawned: 0 }]);
    log(`  map lines ${census.lines}, valid ${census.valid}, spawned ${census.spawned}, at tick ${census.tick}`);
    expect(census.valid > 100, 'AC-16 the census reads the map\'s lines (a vacuous zero would pass)', `valid ${census.valid}`);
    expect(mismatched.length === 0, 'AC-16 every (house, type) holds as many objects as the map has valid lines',
        mismatched.slice(0, 5).map((row) => `${row.house_type}: ${row.mapLines} vs ${row.spawned}`).join('; '));

    section('C: the framed cast');
    const copies = await page.evaluate(([anchor, healths]) => {
        const game = window.__ra2debug.game;
        const line = game.map.mapFile.vehicles.find((entry) => entry.name === anchor.name && entry.rx === anchor.rx && entry.ry === anchor.ry);
        if (!line) throw new Error(`no ${anchor.name} line at ${anchor.rx},${anchor.ry}`);
        const lines = healths.map((health, i) => Object.assign(Object.create(Object.getPrototypeOf(line)), line,
            { rx: anchor.rx + 1 + i, ry: anchor.ry + 1, health }));
        const before = game.world.getAllObjects().length;
        game.createInitialMapTechnos(lines);
        // Read in the same call: no tick runs between the spawn and this read. A later
        // call is not enough: the copies heal about 17 hit points in the 0.5 s of the reveal.
        window.__e2eCopies = lines.map((entry) => {
            const object = game.world.getAllObjects().find((o) => o.name === entry.name && o.tile?.rx === entry.rx && o.tile?.ry === entry.ry);
            return { rx: entry.rx, ry: entry.ry, health: entry.health, hpAtSpawn: object?.healthTrait.getHitPoints() ?? null };
        });
        return { spawned: game.world.getAllObjects().length - before, tick: game.currentTick };
    }, [ANCHOR, COPY_HEALTH]);
    log(`  ${copies.spawned} copies of the ${ANCHOR.name} line spawned at tick ${copies.tick}`);
    expect(copies.spawned === COPY_HEALTH.length, 'the copies of the line spawned through createInitialMapTechnos',
        `${copies.spawned} of ${COPY_HEALTH.length}`);
    const scene = await page.evaluate(([house, anchor, radius]) => {
        const game = window.__ra2debug.game;
        const near = game.world.getAllObjects().filter((object) => object.owner?.name === house && object.isSpawned && object.tile
            && Math.max(Math.abs(object.tile.rx - anchor.rx), Math.abs(object.tile.ry - anchor.ry)) <= radius);
        window.__e2eCast = { scene: near };
        return near.map((object) => `${object.name}@${object.tile.rx},${object.tile.ry}`);
    }, [CAST_HOUSE, ANCHOR, CAST_RADIUS]);
    log(`  cast (${scene.length}): ${scene.join(' ')}`);
    expect(scene.some((entry) => entry.startsWith(`${ANCHOR.name}@${ANCHOR.rx},${ANCHOR.ry}`)),
        `AC-17 the ${CAST_HOUSE} ${ANCHOR.name} line at ${ANCHOR.rx},${ANCHOR.ry} has an object owned by ${CAST_HOUSE}`, scene.join(' '));
    const reveal = await revealCast(page, ['scene']);
    const framed = await frameCast(page, ['scene']);
    expect(reveal.clear, 'the cast is out of the shroud', `shrouded ${reveal.shrouded.join(',')}`);
    expect(framed.visible, 'the cast is on screen', `zoom ${framed.zoom.got}, box ${JSON.stringify(framed.box)}`);
    await markAction(page, {
        caption: `preplaced-objects: ${mission}, campaign, speed ${config.gameSpeed}\n${CAST_HOUSE} map objects: owner, hit points, facing  AC-17 AC-18 AC-19`,
    });

    const cast = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        const mapFile = game.map.mapFile;
        const lineFor = (object) => [...mapFile.vehicles, ...mapFile.infantries, ...mapFile.aircrafts, ...mapFile.structures]
            .find((line) => line.name === object.name && line.rx === object.tile.rx && line.ry === object.tile.ry);
        const copyFor = (object) => window.__e2eCopies.find((copy) => copy.rx === object.tile.rx && copy.ry === object.tile.ry);
        // Retail 0x44F820 / units / infantry / aircraft readers (SPEC-HSCN-23, -24).
        const expectedHp = (strength, field, isStructure) => {
            const health = isStructure ? Math.min(field, 256) : field;
            const hp = Math.trunc((strength * health) / 256); // chop mode, SPEC-RULES-6
            if (hp > strength - 3) return strength;
            return !isStructure && hp < 1 ? 1 : hp;
        };
        return window.__e2eCast.scene.map((object) => {
            const copy = copyFor(object);
            // A copy carries the MIND line's Facing; its own HEALTH is the one the copy was made with.
            const line = copy ? { ...lineFor({ name: object.name, tile: { rx: 115, ry: 119 } }), health: copy.health } : lineFor(object);
            const isBuilding = object.isBuilding();
            const strength = object.healthTrait.getMaxHitPoints();
            const row = {
                name: object.name, rx: object.tile.rx, ry: object.tile.ry, owner: object.owner.name,
                kind: copy ? 'copy' : 'loaded', line: !!line, field: line?.health ?? null, strength,
                hp: copy ? copy.hpAtSpawn : object.healthTrait.getHitPoints(),
                expectedHp: line ? expectedHp(strength, line.health, isBuilding) : null,
                // the loaded object has healed for ~550 ticks since the load: its hit points are shown, not asserted
                direction: isBuilding ? null : object.direction,
                expectedDirection: line && !isBuilding ? ((-line.direction / 256) * 360 + 360) % 360 : null,
            };
            return row;
        });
    });
    table('cast', cast);
    await caption(page, `preplaced-objects: ${cast.length} ${CAST_HOUSE} objects, owner ${[...new Set(cast.map((c) => c.owner))].join(',')}  AC-17`);
    expect(cast.length > 0 && cast.every((c) => c.owner === CAST_HOUSE && c.owner !== PLAYER),
        `AC-17 every framed object belongs to ${CAST_HOUSE}, none to the player ${PLAYER}`, cast.map((c) => c.owner).join(','));
    expect(cast.every((c) => c.line), 'every framed object has its map line', cast.filter((c) => !c.line).map((c) => c.name).join(','));
    const anchor = cast.find((c) => c.name === ANCHOR.name && c.rx === ANCHOR.rx && c.ry === ANCHOR.ry);
    expect(anchor && anchor.field === ANCHOR.health && anchor.hp !== anchor.strength,
        `the ${ANCHOR.name} line has HEALTH ${ANCHOR.health} and the object is below full (the check is not vacuous)`, JSON.stringify(anchor));
    await caption(page, `preplaced-objects: hit points = trunc(Strength x HEALTH / 256), snapped; decided on the spawn-time copies (the loaded ${ANCHOR.name} ${anchor?.hp}/${anchor?.strength} has healed since the load)  AC-18`);
    const copyRows = cast.filter((c) => c.kind === 'copy');
    expect(copyRows.length === COPY_HEALTH.length && copyRows.every((c) => c.hp === c.expectedHp),
        'AC-18 hit points of each copy equal the retail formula, truncated (HEALTH 100 / 192 / 255 / 0 / 51)',
        copyRows.map((c) => `HEALTH ${c.field}: ${c.hp} vs ${c.expectedHp}`).join('; '));
    expect(new Set(copyRows.map((c) => c.hp)).size === COPY_HEALTH.length && copyRows.some((c) => c.hp === 1) && copyRows.some((c) => c.hp === c.strength),
        'the copies show a spread, a floor of 1 and a snap to Strength (not one value five times)', copyRows.map((c) => c.hp).join(','));
    await caption(page, `preplaced-objects: direction = Facing field  AC-19`);
    const directed = cast.filter((c) => c.expectedDirection !== null);
    expect(directed.length > 0 && directed.every((c) => Math.abs(c.direction - c.expectedDirection) < 1e-6),
        'AC-19 the direction of each framed unit matches its Facing field',
        directed.filter((c) => Math.abs(c.direction - c.expectedDirection) >= 1e-6).map((c) => `${c.name} ${c.direction} vs ${c.expectedDirection}`).join('; '));

    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(1500);
}
