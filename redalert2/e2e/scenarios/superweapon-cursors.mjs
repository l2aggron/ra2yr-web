// Every superweapon shows its OWN cursor block, and the RA2 order cursors still
// show theirs (task yr-superweapon-cursors, AC-1/AC-2; SPEC-CUR-1/2/3/9).
//
// PointerType is not a list of names, it is the cursor sheet's block table:
// Pointer.setPointerType (Pointer.ts:157-190) takes the enum value as the FIRST
// frame and the next larger member minus one as the last, then loops that range
// through Animation at 15 * 1.5 = 22.5 frames/s of WALL clock -- independent of
// the game speed. A missing boundary therefore does not throw, it animates one
// cursor into the next one's art, which no unit test on the mapping can see.
// This scenario watches the frames go round.
//
// The five Yuri's Revenge superweapons live past RA2's 450-frame mouse.shp, in
// YR's 517-frame mouse.sha (SPEC-CUR-1), so the sheet's frame count is asserted
// first: on the RA2 sheet frames 450..516 do not exist at all.
//
// The pointer is drawn by the game itself (a sprite in the UI scene), and only
// while the pointer lock is held -- the same mode GameScreen.onEnter puts the
// game in. The lock is asserted, not assumed, because an unlocked run would
// record the operating system's arrow over a static canvas and prove nothing
// about AC-2, which the recording is the evidence for.
//
// Runs at game speed 6 (the harness default, E2E_GAME_SPEED); tick counts are
// reported next to the frames. Arming and hovering are shared with
// superweapon-range-indicator: e2e/lib/superweapon.mjs.
import {
    ObjectType, spawnCast, spawnOnTile, castSelect, revealCast, frameCast,
    markAction, caption,
} from '../lib/game.mjs';
import { arm, hoverAt, dropMode, nudgePointer } from '../lib/superweapon.mjs';
import { lockPointer } from '../lib/layout.mjs';
import { PointerType } from '../../src/engine/type/PointerType.ts';

export const description =
    'Every superweapon animates its own cursor block and the RA2 order cursors keep theirs, '
    + 'with the pointer locked and the sheet 517 frames deep (AC-1/AC-2)';

/** YR's mouse.sha; the RA2 mouse.shp is 450 (SPEC-CUR-1). */
const SHEET_FRAMES = 517;

/** How long an armed cursor is watched: 1.6 s of wall clock is ~36 cursor
 *  frames at 22.5 frames/s, enough for the longest block (Storm, 20 frames) to
 *  come round at least once. */
const CURSOR_MS = 1600;
/** An order cursor is not asserted frame by frame, only that it holds. */
const ORDER_MS = 500;
/** Candidate spots for "bare ground"; which one is bare depends on the map. */
const GROUND_POINTS = [[0.42, 0.44], [0.56, 0.44], [0.42, 0.58], [0.58, 0.58], [0.5, 0.4]];

/**
 * The superweapons, named as rulesmd's [SuperWeaponTypes] names them, with the
 * cursor block each must show. `start` is the literal from the retail
 * MouseCursor table (kflow/specs/cursors.md); the END comes from the enum the
 * way Pointer.setPointerType derives it, so a renumbering shows up here.
 */
const SUPERWEAPONS = [
    { special: 'ForceShieldSpecial', label: 'Force Shield', type: PointerType.ForceShield, start: 450 },
    { special: 'GeneticConverterSpecial', label: 'Genetic Mutator', type: PointerType.GeneticMutator, start: 470 },
    { special: 'PsychicDominatorSpecial', label: 'Psychic Dominator', type: PointerType.PsychicDominator, start: 488 },
    { special: 'PsychicRevealSpecial', label: 'Psychic Reveal', type: PointerType.PsychicReveal, start: 496 },
    { special: 'SpyPlaneSpecial', label: 'Spy Plane', type: PointerType.SpyPlane, start: 504 },
    { special: 'LightningStormSpecial', label: 'Lightning Storm', type: PointerType.Storm, start: 279 },
    { special: 'NukeSpecial', label: 'Nuclear Missile', type: PointerType.Nuke, start: 319 },
    { special: 'IronCurtainSpecial', label: 'Iron Curtain', type: PointerType.Iron, start: 346 },
    { special: 'ChronoSphereSpecial', label: 'Chronosphere', type: PointerType.Chrono, start: 357 },
];

/** Pointer.setPointerType's own rule: the block ends one before the next member. */
function blockEnd(type) {
    const next = Object.keys(PointerType).map(Number)
        .filter((value) => !Number.isNaN(value) && value > type)
        .sort((a, b) => a - b)[0] ?? SHEET_FRAMES;
    return next - 1;
}

/** What the drawn cursor is, right now. `pointerType` is a private field only
 *  to TypeScript; `__ra2debug.gameScreen.pointer` is a plain JS property. */
const readCursor = () => {
    const pointer = window.__ra2debug.gameScreen.pointer;
    const sprite = pointer.getSprite();
    return {
        tick: window.__ra2debug.game.currentTick,
        type: pointer.pointerType,
        frame: sprite.getFrame(),
        frames: sprite.getFrameCount(),
        locked: !!document.pointerLockElement,
    };
};

/**
 * Record the cursor for `duration` ms from INSIDE the page, once per animation
 * frame, and bring the whole series back in one call.
 *
 * The harness's `sample` loop is a bridge round trip per reading, and the
 * cursor advances every 44 ms (22.5 frames/s): measured with `sample(every:
 * 20)`, the round trip stretched the period past one cursor frame often enough
 * that a run skipped one -- 479 followed by 471 -- which is indistinguishable
 * from an animation that jumped. requestAnimationFrame runs at the renderer's
 * own ~60 Hz, so no frame can pass unseen, and the assertions below can say
 * "steps by one or wraps" and mean it.
 */
const recordCursor = (page, duration) => page.evaluate((ms) => new Promise((resolve) => {
    const debug = window.__ra2debug;
    const pointer = debug.gameScreen.pointer;
    const sprite = pointer.getSprite();
    const rows = [];
    const startedAt = performance.now();
    const step = () => {
        const elapsed = performance.now() - startedAt;
        rows.push({
            t: Number((elapsed / 1000).toFixed(3)),
            tick: debug.game.currentTick,
            type: pointer.pointerType,
            frame: sprite.getFrame(),
            frames: sprite.getFrameCount(),
            locked: !!document.pointerLockElement,
        });
        if (elapsed >= ms) resolve(rows);
        else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}), duration);

/**
 * Where a game object is painted, as a fraction of the canvas -- the form
 * `hoverAt` takes. The renderable's position is a THREE.Vector3 and carries its
 * own `project`, so this needs no import in the page; the viewport point is in
 * LOGICAL pixels and the client rect in CSS pixels, which the root's transform
 * may scale (GameScreen.projectWorldPointToCanvasPoint has the same conversion).
 */
const objectFraction = (page, id) => page.evaluate((objectId) => {
    const debug = window.__ra2debug;
    const object = debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no game object #${objectId}`);
    const renderable = debug.renderableManager.getRenderableByGameObject(object);
    if (!renderable) throw new Error(`no renderable for #${objectId} (${object.name})`);
    const worldScene = debug.worldScene;
    const point = (renderable.getPosition?.() ?? object.position.worldPosition).clone();
    point.project(worldScene.camera);
    const viewport = worldScene.viewport;
    const logical = {
        x: viewport.x + ((point.x + 1) / 2) * viewport.width,
        y: viewport.y + ((1 - point.y) / 2) * viewport.height,
    };
    const canvas = document.querySelector('#ra2web-root canvas');
    const rect = canvas.getBoundingClientRect();
    const client = {
        x: rect.left + logical.x * (rect.width / canvas.clientWidth),
        y: rect.top + logical.y * (rect.height / canvas.clientHeight),
    };
    return { fx: (client.x - rect.left) / rect.width, fy: (client.y - rect.top) / rect.height };
}, id);

/** What is on the tile currently hovered -- how "empty ground" is decided, and
 *  how hovering an OBJECT is confirmed: the order cursors come from
 *  `hover.gameObject`, which a hover on the object's tile alone does not fill. */
const hoverContents = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const hover = debug.worldInteraction.getCurrentHover();
    if (!hover?.tile) return null;
    return {
        tile: { rx: hover.tile.rx, ry: hover.tile.ry },
        objects: debug.game.map.getObjectsOnTile(hover.tile).map((object) => object.name),
        gameObject: hover.gameObject?.name ?? null,
        gameObjectId: hover.gameObject?.id ?? null,
    };
});

/**
 * Hover an object until the world interaction reports THAT object under the
 * pointer.
 *
 * `objectFraction` projects the object's ground position, which is the bottom
 * edge of its sprite; the entity intersection wants a point on the sprite, and
 * a few pixels decide it -- an enemy tank hovered at its ground point came back
 * as bare tile and gave NoMove 41 instead of an attack cursor. The offsets walk
 * up the sprite until the hover carries the object, and a failure says what was
 * under the pointer at every try instead of asserting on the wrong subject.
 */
async function hoverObject(page, id, label) {
    const base = await objectFraction(page, id);
    const size = await page.evaluate(() => {
        const canvas = document.querySelector('#ra2web-root canvas');
        const rect = canvas.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    });
    const tried = [];
    for (const dy of [0, -10, -20, -30, -40, 10]) {
        await hoverAt(page, base.fx, base.fy + dy / size.height);
        const contents = await hoverContents(page);
        if (contents?.gameObjectId === id) return { ...contents, dy };
        tried.push({ dy, ...contents });
    }
    throw new Error(`the pointer never landed on ${label} #${id}: ${JSON.stringify(tried)}`);
}

/**
 * Hover a spot of bare ground: the "no order applies here" case the Move and
 * the NoSell/NoRepair cursors need. The fractions are candidates rather than a
 * computed tile because the map under the start location differs per map; the
 * first one whose tile holds nothing wins, and a run where none does fails
 * saying what was on each.
 */
async function hoverGround(page, fractions) {
    const tried = [];
    for (const [fx, fy] of fractions) {
        await hoverAt(page, fx, fy);
        const contents = await hoverContents(page);
        if (contents && contents.objects.length === 0) return contents;
        tried.push({ at: [fx, fy], ...contents });
    }
    throw new Error(`no bare ground under any candidate point: ${JSON.stringify(tried)}`);
}

export async function run({ page, config, expect, table, section, log }) {
    const multiplier = await page.evaluate(() => window.__ra2debug.game.speed.value);
    log(`  game speed ${config.gameSpeed} (E2E_GAME_SPEED; x${multiplier} = ${multiplier * 15} ticks/s);`
        + ` cursor frames advance on WALL clock at 15 * 1.5 = 22.5 frames/s`);

    // --- 1. the mode the game actually runs in -------------------------------
    section('the pointer lock: the game draws its own cursor sprite only under it');
    const locked = await lockPointer(page);
    expect(locked === true, 'the pointer lock is held, so the drawn cursor is the game\'s own', { locked });

    // --- 2. the cast: a vehicle to select, an enemy to aim at, a plant to sell/repair
    section('cast: an Apocalypse, a frozen enemy Apocalypse, and a damaged power plant');
    const cast = await spawnCast(page, {
        tank: ['HTNK', ObjectType.Vehicle, 2, -2],
        // Eight tiles from the Apocalypse, past its 5.75-tile 120mm: the enemy
        // is a prop for the attack cursor and must survive the whole run, and
        // an idle tank acquires anything inside its weapon range.
        enemy: ['HTNK', ObjectType.Vehicle, -6, -4, 'enemy'],
    }, { freeze: ['enemy'] });
    // The own tank keeps BOTH traits -- castFreeze is deliberately not used on
    // it, because the attack cursor needs them: AttackOrder.isAllowed is
    // `!attackTrait.isDisabled()` (AttackOrder.ts:156) and turns the hover into
    // NoAction 384 without it, and AttackOrder.isValid needs the source to be
    // able to move OR to have the target in weapon range (AttackOrder.ts:129),
    // so a move-disabled tank hovering a target eight tiles away falls through
    // to MoveOrder and shows NoMove 41. Both were measured on this scene.
    // It stays put anyway: nothing orders it, and an idle unit only opens fire
    // on what is inside its weapon range -- which the enemy deliberately is not.
    const pinned = await page.evaluate(() => {
        const tank = window.__e2eCast.tank;
        tank.unitOrderTrait.cancelAllTasks();
        return {
            tasks: tank.unitOrderTrait.hasTasks(),
            move: tank.moveTrait?.isDisabled(), attack: tank.attackTrait?.isDisabled(),
        };
    });
    expect(pinned.move === false && pinned.attack === false && pinned.tasks === false,
        'the own tank is idle and keeps the traits its order cursors are computed from', pinned);
    log(`  cast ${JSON.stringify(cast)}`);
    const anchor = await page.evaluate(() =>
        window.__ra2debug.localPlayer.getOwnedObjects()
            .filter((object) => object.isUnit?.() && object.isSpawned)
            .map((object) => ({ rx: object.tile.rx, ry: object.tile.ry, name: object.name }))[0]);
    let plant = null;
    for (const [dx, dy] of [[2, 3], [-3, 3], [4, 0], [-4, 0], [2, 5], [-4, 4]]) {
        const result = await spawnOnTile(page, 'GAPOWR', ObjectType.Building,
            { rx: anchor.rx + dx, ry: anchor.ry + dy });
        if (!result.error) { plant = result; break; }
        log(`  power plant at +${dx},${dy}: ${result.error}`);
    }
    expect(plant !== null, 'a power plant went down next to the start location', { anchor });
    log(`  plant ${JSON.stringify(plant)}`);
    // The building lands in BuildStatus.BuildUp; SellMode refuses anything but
    // Ready (SellMode.isRefundableObject), so the buildup is waited out rather
    // than written over.
    let plantState = null;
    for (let i = 0; i < 30; i++) {
        plantState = await page.evaluate((id) => {
            const building = window.__ra2debug.game.getObjectById(id);
            return { status: building.buildStatus, health: building.healthTrait.health };
        }, plant.id);
        if (plantState.status === 1 /* BuildStatus.Ready */) break;
        await page.waitForTimeout(500);
    }
    expect(plantState.status === 1, 'the power plant finished its buildup', plantState);
    // RepairMode's cursor needs a building below full health.
    const damaged = await page.evaluate((id) => {
        const building = window.__ra2debug.game.getObjectById(id);
        building.healthTrait.health = 50;
        return building.healthTrait.health;
    }, plant.id);
    expect(damaged < 100, 'the power plant is damaged, so it is repairable', { health: damaged });
    await page.evaluate((id) => {
        window.__e2eCast.plant = window.__ra2debug.game.getObjectById(id);
    }, plant.id);

    const reveal = await revealCast(page);
    expect(reveal.clear, 'every cast member is out of the shroud', reveal.shrouded);
    const framing = await frameCast(page);
    expect(framing.visible, 'every cast member is on screen', framing);
    await markAction(page, { caption: 'superweapon-cursors\ncast framed · AC-1 · every cursor block, in order' });

    // --- 3. the sheet ---------------------------------------------------------
    section('the cursor sheet: YR ships 517 frames, RA2 450 (SPEC-CUR-1)');
    await hoverAt(page, 0.5, 0.5);
    const sheet = await page.evaluate(readCursor);
    log(`  sheet ${JSON.stringify(sheet)}`);
    expect(sheet.frames === SHEET_FRAMES,
        `the cursor sheet is mouse.sha: ${SHEET_FRAMES} frames`, sheet);

    const summary = [];
    /** Sample the drawn cursor and reduce it to the row the summary prints. */
    const watch = async (label, expectedType, first, last, duration) => {
        const rows = await recordCursor(page, duration);
        expect(rows.every((row) => row.locked), `${label}: the pointer lock held for the whole reading`,
            { unlocked: rows.filter((row) => !row.locked).length });
        const frames = rows.map((row) => row.frame);
        const seen = [...new Set(frames)].sort((a, b) => a - b);
        const types = [...new Set(rows.map((row) => row.type))];
        const ticks = rows.at(-1).tick - rows[0].tick;
        const steps = frames.slice(1).filter((frame, i) => frame !== frames[i]).length;
        // Legal moves inside a block: stay, step +1, or land back on the FIRST
        // frame -- the loop's wrap, and equally a restart, which is what
        // Pointer.setPointerType does whenever the type changes and changes
        // back (a hover frame that resolved no tile shows Default for a frame
        // and rearms the animation at `first`; measured on Iron Curtain,
        // 348 -> 346 about 100 ms after arming, and counted as `restarts`).
        // Anything else means the animation left its own art.
        const transitions = frames.slice(1)
            .map((frame, i) => ({ delta: frame - frames[i], frame }))
            .filter(({ delta, frame }) => delta !== 0 && delta !== 1 && frame !== first)
            .map(({ delta }) => delta);
        // A one-frame block (NoSell 149, NoRepair 190) has nothing to loop:
        // first === last would otherwise count every sample as a wrap.
        const wraps = first === last
            ? null
            : frames.slice(1).filter((frame, i) => frame === first && frames[i] === last).length;
        const restarts = frames.slice(1)
            .filter((frame, i) => frame === first && frames[i] !== last && frames[i] !== first).length;
        const row = {
            cursor: label, expected: `${first}..${last}`, type: types.join('/'),
            min: Math.min(...frames), max: Math.max(...frames),
            distinct: seen.length, ofBlock: last - first + 1,
            wraps, restarts,
            ticks, ticksPerFrame: steps ? Number((ticks / steps).toFixed(2)) : null,
            pass: types.length === 1 && types[0] === expectedType
                && Math.min(...frames) >= first && Math.max(...frames) <= last,
        };
        summary.push(row);
        return { rows, frames, seen, types, transitions, row };
    };

    // --- 4. every superweapon's own block, one after another ------------------
    const startedAt = Date.now();
    for (const [index, weapon] of SUPERWEAPONS.entries()) {
        const first = weapon.type;
        const last = blockEnd(weapon.type);
        expect(first === weapon.start,
            `${weapon.label}: the enum still starts its block at the retail frame ${weapon.start}`,
            { enum: first, retail: weapon.start });
        section(`${weapon.label} (${weapon.special}): AC-1, frames ${first}..${last}`);
        await caption(page, `superweapon-cursors\n${weapon.label} armed · AC-1 · frames ${first}..${last}`);
        // A slightly different spot per weapon, so the hover really CHANGES and
        // WorldInteraction.handleMapHoverChange re-enters the mode's hover().
        const { tile } = await hoverAt(page, 0.46 + (index % 3) * 0.03, 0.46 + (index % 4) * 0.02);
        const armed = await arm(page, weapon.special);
        expect(armed.armed, `${weapon.label}: the special mode is armed`, armed);
        // setMode hovers the mode immediately (WorldInteraction.ts:142-144); the
        // nudge is the other route, a hover EVENT on the same tile.
        await nudgePointer(page, 1, 0);
        await page.waitForTimeout(200);
        const watched = await watch(weapon.label, weapon.type, first, last, CURSOR_MS);
        log(`  ${weapon.label} over tile ${JSON.stringify(tile)}: frames ${watched.frames.slice(0, 12).join(' ')} ...`);

        expect(watched.types.length === 1 && watched.types[0] === weapon.type,
            `${weapon.label}: the cursor stays PointerType ${weapon.type} throughout`,
            { types: watched.types, expected: weapon.type });
        expect(watched.row.min >= first && watched.row.max <= last,
            `${weapon.label}: every drawn frame is inside its own block ${first}..${last}`,
            { min: watched.row.min, max: watched.row.max, frames: watched.frames.join(' ') });
        expect(watched.seen.length === last - first + 1,
            `${weapon.label}: all ${last - first + 1} frames of the block are drawn`,
            { seen: watched.seen.join(' '), expected: `${first}..${last}` });
        expect(watched.transitions.length === 0,
            `${weapon.label}: the animation steps by one and only ever returns to ${first}, never past ${last}`,
            { badTransitions: watched.transitions, frames: watched.frames.join(' ') });
        expect(watched.row.wraps > 0,
            `${weapon.label}: the block loops -- ${last} is followed by ${first}`,
            { wraps: watched.row.wraps, restarts: watched.row.restarts, frames: watched.frames.join(' ') });
        expect(await dropMode(page), `${weapon.label}: the mode is dropped before the next one`);
    }

    // --- 5. the RA2 order cursors, from the same scene -------------------------
    section('order cursors: the retail Action -> cursor table still holds (SPEC-CUR-9)');
    expect((await castSelect(page, 'tank')).length === 1, 'the Apocalypse is selected');

    await caption(page, 'superweapon-cursors\nMove over bare ground · SPEC-CUR-9 · frames 31..40');
    const ground = await hoverGround(page, GROUND_POINTS);
    log(`  bare ground ${JSON.stringify(ground)}`);
    const move = await watch('Move (ground)', PointerType.Move, PointerType.Move,
        blockEnd(PointerType.Move), ORDER_MS);
    expect(move.types.length === 1 && move.types[0] === PointerType.Move,
        'ground under a selected vehicle gives Move 31', { types: move.types, frames: move.frames.join(' ') });

    await caption(page, 'superweapon-cursors\nAttack over the enemy · SPEC-CUR-9 · frames 53 / 58');
    const enemyAt = await hoverObject(page, cast.enemy[0], 'the enemy Apocalypse');
    log(`  enemy hovered ${JSON.stringify(enemyAt)}`);
    const attackType = await page.evaluate(() => window.__ra2debug.gameScreen.pointer.pointerType);
    const attackIsRange = attackType === PointerType.AttackRange;
    const attack = await watch(attackIsRange ? 'AttackRange (enemy)' : 'AttackNoRange (enemy)',
        attackType, attackType, blockEnd(attackType), ORDER_MS);
    log(`  the enemy showed ${attackIsRange ? 'AttackRange 53' : 'AttackNoRange 58'} (${attackType})`);
    expect([PointerType.AttackRange, PointerType.AttackNoRange].includes(attackType)
        && attack.types.length === 1 && attack.types[0] === attackType,
    'the enemy vehicle gives an attack cursor: AttackRange 53 or AttackNoRange 58',
    { type: attackType, types: attack.types });

    section('sell mode');
    await caption(page, 'superweapon-cursors\nSell over an own building · SPEC-CUR-9 · frames 129..138');
    expect(await page.evaluate(() => {
        const debug = window.__ra2debug;
        debug.worldInteraction.setMode(debug.gameScreen.playerUi.sellMode);
        return debug.worldInteraction.getMode() === debug.gameScreen.playerUi.sellMode;
    }), 'sell mode is the current world-interaction mode');
    const plantAt = await hoverObject(page, plant.id, 'the power plant');
    log(`  power plant hovered ${JSON.stringify(plantAt)}`);
    const sell = await watch('Sell (own building)', PointerType.Sell, PointerType.Sell,
        blockEnd(PointerType.Sell), ORDER_MS);
    expect(sell.types.length === 1 && sell.types[0] === PointerType.Sell,
        'an own building in sell mode gives Sell 129', { types: sell.types, frames: sell.frames.join(' ') });

    await caption(page, 'superweapon-cursors\nNoSell over bare ground · SPEC-CUR-9 · frame 149');
    await hoverGround(page, GROUND_POINTS);
    const noSell = await watch('NoSell (ground)', PointerType.NoSell, PointerType.NoSell,
        blockEnd(PointerType.NoSell), ORDER_MS);
    expect(noSell.types.length === 1 && noSell.types[0] === PointerType.NoSell,
        'bare ground in sell mode gives NoSell 149', { types: noSell.types, frames: noSell.frames.join(' ') });

    section('repair mode');
    await caption(page, 'superweapon-cursors\nRepair over a damaged own building · SPEC-CUR-9 · frames 170..189');
    expect(await page.evaluate(() => {
        const debug = window.__ra2debug;
        debug.worldInteraction.setMode(debug.gameScreen.playerUi.repairMode);
        return debug.worldInteraction.getMode() === debug.gameScreen.playerUi.repairMode;
    }), 'repair mode is the current world-interaction mode');
    await hoverObject(page, plant.id, 'the power plant');
    const repair = await watch('Repair (damaged building)', PointerType.SideRepair,
        PointerType.SideRepair, blockEnd(PointerType.SideRepair), ORDER_MS);
    expect(repair.types.length === 1 && repair.types[0] === PointerType.SideRepair,
        'a damaged own building in repair mode gives 170 (retail EngineerRepair 0x22)',
        { types: repair.types, frames: repair.frames.join(' ') });

    await caption(page, 'superweapon-cursors\nNoRepair over bare ground · SPEC-CUR-9 · frame 190');
    await hoverGround(page, GROUND_POINTS);
    const noRepair = await watch('NoRepair (ground)', PointerType.NoRepair,
        PointerType.NoRepair, blockEnd(PointerType.NoRepair), ORDER_MS);
    expect(noRepair.types.length === 1 && noRepair.types[0] === PointerType.NoRepair,
        'bare ground in repair mode gives NoRepair 190', { types: noRepair.types, frames: noRepair.frames.join(' ') });
    expect(await dropMode(page), 'the repair mode is dropped');

    // --- 6. the summary -------------------------------------------------------
    const seconds = (Date.now() - startedAt) / 1000;
    section('summary');
    table(`  every cursor over ${seconds.toFixed(1)} s at game speed ${config.gameSpeed}`, summary,
        ['cursor', 'expected', 'type', 'min', 'max', 'distinct', 'ofBlock', 'wraps', 'restarts', 'ticks', 'ticksPerFrame', 'pass']);
    expect(summary.every((row) => row.pass), 'every cursor stayed inside its own block',
        { failed: summary.filter((row) => !row.pass) });
    await caption(page, 'superweapon-cursors · done');
}
