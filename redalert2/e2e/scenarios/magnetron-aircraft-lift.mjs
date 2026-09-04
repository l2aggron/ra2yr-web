// Magnetron vs aircraft (SPEC-MAG-54/55/56) plus fall height and an airfield
// drop. Grouped: Allied HQ with two docked Harriers, a NightHawk, one scene.
//
// Horizontal movement means the victim has passed half JumpjetHeight
// (SPEC-MAG-6): that is the human-readable "it actually climbed".
import {
    ObjectType, castAttack, castStop, castSelect,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';

export const description =
    'Magnetron aircraft: Harriers on an airfield, NightHawk climb-then-drag, '
    + 'falls from more than one height, Stop over the pad';

const POLL_MS = 200;
const HOLD_POLLS = 120;
const END_POLLS = 80;
const DWELL_MS = 1200;

const read = (page, key) => page.evaluate((name) => {
    const { lifter, game } = window.__e2eCast;
    const victim = window.__e2eCast[name];
    const spawned = !!victim.isSpawned && !victim.isDestroyed;
    const ground = spawned
        ? game.map.tileOccupation.getGroundObjectsOnTile(victim.tile)
        : [];
    return {
        t: game.currentTick,
        name: victim.name,
        hp: spawned ? victim.healthTrait.getHitPoints() : 0,
        elev: spawned ? +victim.position.tileElevation.toFixed(3) : 0,
        zone: victim.zone,
        held: !!victim.magnetizedTrait?.isActive(),
        crashing: !!victim.isCrashing,
        dead: !victim.isSpawned || !!victim.isDestroyed,
        vic: spawned ? [victim.tile.rx, victim.tile.ry] : null,
        lift: [lifter.tile.rx, lifter.tile.ry],
        airportBound: !!victim.rules.airportBound,
        overBuilding: ground.some((object) => object.isBuilding?.()),
        airfieldHp: window.__e2eCast.airfield && !window.__e2eCast.airfield.isDestroyed
            ? window.__e2eCast.airfield.healthTrait.getHitPoints()
            : 0,
    };
}, key);

const waitUntil = async (page, key, pred, polls) => {
    let last = null;
    for (let i = 0; i < polls; i++) {
        await page.waitForTimeout(POLL_MS);
        last = await read(page, key);
        if (pred(last)) return last;
    }
    return last;
};

const waitDragged = (page, key, start) => waitUntil(page, key, (row) => {
    if (!row.held || row.dead || !row.vic || !start.vic) return false;
    return row.vic[0] !== start.vic[0] || row.vic[1] !== start.vic[1];
}, HOLD_POLLS);

const stage = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const Building = 2;
    const Aircraft = 1;
    const Vehicle = 7;
    const anchor = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) throw new Error('no owned unit to anchor the cast on');
    const tileAt = (dx, dy) => game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
    const placeBuilding = (name) => {
        for (const [dx, dy] of [[4, 8], [6, 8], [4, 10], [8, 8], [2, 8]]) {
            const tile = tileAt(dx, dy);
            if (!tile) continue;
            const building = game.createObject(Building, name);
            game.changeObjectOwner(building, me);
            try {
                game.spawnObject(building, tile);
                return building;
            } catch {
                building.dispose?.();
            }
        }
        return null;
    };
    const airfield = placeBuilding('GAAIRC') ?? placeBuilding('AMRADR');
    if (!airfield?.dockTrait) throw new Error('could not place GAAIRC/AMRADR');
    const dock = airfield.dockTrait;
    const dockHarrier = (keyIndex) => {
        const n = dock.getFirstAvailableDockNumber();
        if (n === undefined) throw new Error('no free dock');
        const tile = dock.getDockTile(n);
        const jet = game.createUnitForPlayer(game.rules.getObject('ORCA', Aircraft), me);
        game.spawnObject(jet, tile);
        dock.reserveDockAt(jet, n);
        dock.dockUnitAt(jet, n);
        if (jet.airportBoundTrait) jet.airportBoundTrait.preferredAirport = airfield;
        return jet;
    };
    const harrierCrash = dockHarrier();
    const harrierPad = dockHarrier();
    const harrierDrop = dockHarrier();
    const spawnAt = (name, type, dx, dy) => {
        const rules = game.rules.getObject(name, type);
        const unit = game.createUnitForPlayer(rules, me);
        const tile = tileAt(dx, dy);
        if (!tile) throw new Error(`no tile +${dx},${dy}`);
        game.spawnObject(unit, tile);
        return unit;
    };
    const nighthawk = spawnAt('SHAD', Vehicle, 8, 12);
    // MagneticBeam Range=12 MinimumRange=3. Chebyshev 4 from the pad, 6 from
    // the NightHawk -- inside the beam, and close enough that TELE's own
    // Sight=10 (and revealCast) puts it on the lit map instead of 16 tiles
    // into unexplored shroud, which is how the previous recording hid it.
    const lifter = spawnAt('TELE', Vehicle, 2, 12);
    window.__e2eCast = {
        game, airfield, lifter, harrierCrash, harrierPad, harrierDrop, nighthawk,
    };
    return {
        airfield: [airfield.name, airfield.tile.rx, airfield.tile.ry, dock.getDockedUnits().length],
        lifter: [lifter.id, lifter.tile.rx, lifter.tile.ry],
        harrierCrash: [harrierCrash.id, harrierCrash.tile.rx, harrierCrash.tile.ry],
        harrierPad: [harrierPad.id, harrierPad.tile.rx, harrierPad.tile.ry],
        harrierDrop: [harrierDrop.id, harrierDrop.tile.rx, harrierDrop.tile.ry],
        nighthawk: [nighthawk.id, nighthawk.tile.rx, nighthawk.tile.ry],
    };
});

export async function run({ page, expect, table, section, log }) {
    const cast = await stage(page);
    log(`  cast ${JSON.stringify(cast)}`);

    // Spawn, then light the shroud, then frame, THEN mark the recording. The
    // previous clip opened on the MCV (markAction before spawn) and the
    // Magnetron sat in unexplored shroud -- `fits` was true and nobody could
    // see the lifter. CLAUDE.md: every participant on camera for the whole run.
    const revealed = await revealCast(page);
    log(`  revealed ${JSON.stringify(revealed)}`);
    expect(revealed.clear, 'every actor is out of the shroud', revealed);

    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    expect(framed.visible, 'every actor is inside the viewport', framed);
    expect(framed.shrouded.length === 0, 'frameCast agrees nobody is in the black', framed);

    await castSelect(page, ['lifter', 'airfield']);
    await markAction(page, { caption: 'magnetron-aircraft-lift\nairfield, Magnetron, Harriers, NightHawk' });

    const before = {
        harrierCrash: await read(page, 'harrierCrash'),
        harrierPad: await read(page, 'harrierPad'),
        harrierDrop: await read(page, 'harrierDrop'),
        nighthawk: await read(page, 'nighthawk'),
        airfieldHp: (await read(page, 'harrierCrash')).airfieldHp,
    };
    expect(before.harrierCrash.airportBound && before.harrierPad.airportBound
        && before.harrierDrop.airportBound && !before.nighthawk.airportBound,
        'Harriers are AirportBound, the NightHawk is not', before);
    expect(before.airfieldHp > 0, 'the airfield is standing', before);

    // --- AC-1/2 Harrier: climb until it drags, then Stop (crash) ---
    section('AC-1 — lift a Harrier off the pad until it drags');
    await caption(page, 'magnetron-aircraft-lift AC-1\nlift a pad Harrier — wait for a drag step');
    await castSelect(page, 'harrierCrash');
    const weapon = await castAttack(page, 'lifter', 'harrierCrash');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });
    const startCrash = await read(page, 'harrierCrash');
    const draggedHarrier = await waitDragged(page, 'harrierCrash', startCrash);
    table('  harrier dragged', [draggedHarrier],
        ['t', 'hp', 'elev', 'held', 'vic']);
    expect(draggedHarrier.held && draggedHarrier.elev > 1
        && (draggedHarrier.vic[0] !== startCrash.vic[0]
            || draggedHarrier.vic[1] !== startCrash.vic[1]),
        'AC-1: the Harrier left the pad and moved horizontally', draggedHarrier);
    await page.waitForTimeout(DWELL_MS);

    section('AC-2 — Stop after the drag, the Harrier crashes');
    await caption(page, 'magnetron-aircraft-lift AC-2\nStop a dragging Harrier — the jet crashes (needs a runway)');
    await castStop(page, 'lifter');
    const crashed = await waitUntil(page, 'harrierCrash',
        (row) => row.dead || row.crashing, END_POLLS);
    table('  harrier after Stop', [crashed],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing']);
    expect(crashed.dead || crashed.crashing,
        'AC-2: cancelling a dragging Harrier crashes it', crashed);
    await page.waitForTimeout(DWELL_MS);

    // --- NightHawk, two heights ---
    section('AC-3 low — Stop a NightHawk before it drags');
    await caption(page, 'magnetron-aircraft-lift AC-3 low\nStop a NightHawk still over its cell');
    await castSelect(page, 'nighthawk');
    await castAttack(page, 'lifter', 'nighthawk');
    const hawkStart = await read(page, 'nighthawk');
    const hawkLow = await waitUntil(page, 'nighthawk', (row) => {
        return row.held && row.elev > 0.4
            && row.vic && hawkStart.vic
            && row.vic[0] === hawkStart.vic[0] && row.vic[1] === hawkStart.vic[1];
    }, HOLD_POLLS);
    expect(hawkLow.held && hawkLow.elev > 0.4, 'the NightHawk is off the ground', hawkLow);
    await castStop(page, 'lifter');
    const hawkLowLand = await waitUntil(page, 'nighthawk',
        (row) => !row.held && row.elev === 0, END_POLLS);
    table('  nighthawk low', [hawkLow, hawkLowLand],
        ['t', 'hp', 'elev', 'held', 'dead', 'vic']);
    expect(!hawkLowLand.dead && hawkLowLand.hp > 0,
        'AC-3: a low NightHawk cancel settles intact', hawkLowLand);
    await page.waitForTimeout(DWELL_MS);

    section('AC-3 high — Stop a NightHawk after it drags');
    await caption(page, 'magnetron-aircraft-lift AC-3 high\nStop a NightHawk after a drag step');
    await castAttack(page, 'lifter', 'nighthawk');
    const hawkStart2 = await read(page, 'nighthawk');
    const hawkHigh = await waitDragged(page, 'nighthawk', hawkStart2);
    expect(hawkHigh.held && (hawkHigh.vic[0] !== hawkStart2.vic[0]
        || hawkHigh.vic[1] !== hawkStart2.vic[1]),
        'the NightHawk has dragged', hawkHigh);
    await page.waitForTimeout(DWELL_MS);
    await castStop(page, 'lifter');
    const hawkHighLand = await waitUntil(page, 'nighthawk',
        (row) => !row.held && row.elev === 0, END_POLLS);
    table('  nighthawk high', [hawkHigh, hawkHighLand],
        ['t', 'hp', 'elev', 'held', 'dead', 'vic']);
    expect(!hawkHighLand.dead && hawkHighLand.hp > 0,
        'AC-3: a high NightHawk cancel settles intact', hawkHighLand);
    await page.waitForTimeout(DWELL_MS);

    // --- Stop a Harrier still over the pad ---
    // The jet dies because it needs a runway (cancel mid-lift). The wreck
    // still hits the HQ for the Harrier's strength. Select the airfield so
    // its health bar is on screen when that happens.
    section('Stop over the pad — jet crashes, HQ takes the hit');
    await caption(page, 'magnetron-aircraft-lift pad Stop\nStop over the airfield — jet crashes, watch HQ health');
    const airfieldBefore = (await read(page, 'harrierPad')).airfieldHp;
    await castSelect(page, ['airfield', 'harrierPad']);
    await castAttack(page, 'lifter', 'harrierPad');
    const padStart = await read(page, 'harrierPad');
    const overPad = await waitUntil(page, 'harrierPad', (row) => {
        return row.held && row.elev > 0.4
            && row.vic && padStart.vic
            && row.vic[0] === padStart.vic[0] && row.vic[1] === padStart.vic[1];
    }, HOLD_POLLS);
    expect(overPad.held, 'the pad Harrier is lifted over its dock', overPad);
    await castStop(page, 'lifter');
    const padStop = await waitUntil(page, 'harrierPad',
        (row) => row.dead || row.crashing || (!row.held && row.elev === 0), END_POLLS);
    await page.waitForTimeout(DWELL_MS);
    const padAfter = await read(page, 'harrierPad');
    table('  pad Stop', [overPad, padStop, padAfter],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing', 'overBuilding', 'airfieldHp']);
    expect(padStop.dead || padStop.crashing,
        'Stop over the pad still crashes an AirportBound jet', padStop);
    expect(padAfter.airfieldHp > 0, 'the HQ is still standing', padAfter);
    await caption(page,
        padAfter.airfieldHp < airfieldBefore
            ? 'magnetron-aircraft-lift pad Stop\nairfield health bar — wreck hit the building'
            : 'magnetron-aircraft-lift pad Stop\nairfield health bar — HQ still at full');
    await castSelect(page, 'airfield');
    await page.waitForTimeout(DWELL_MS + 800);

    section('AC-4 — a Harrier that reaches its drop cell is set down intact');
    await caption(page, 'magnetron-aircraft-lift AC-4\nHarrier completes the drop — set down intact');
    await castSelect(page, 'harrierDrop');
    await castAttack(page, 'lifter', 'harrierDrop');
    const dropStart = await read(page, 'harrierDrop');
    const dropDragged = await waitDragged(page, 'harrierDrop', dropStart);
    expect(dropDragged.held, 'the third Harrier is dragging', dropDragged);
    const landed = await waitUntil(page, 'harrierDrop',
        (row) => !row.held && row.elev === 0, HOLD_POLLS + END_POLLS);
    table('  harrier after drop', [landed],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing', 'vic']);
    expect(!landed.dead && !landed.crashing && landed.hp > 0,
        'AC-4: a completed drop sets the Harrier down intact', landed);

    await caption(page, 'magnetron-aircraft-lift\ndone');
}
