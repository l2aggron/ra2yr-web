// Armed-superweapon range rings (task yr-yuri-superweapon-radius-preview).
//
// Retail draws pulsing ground circles under the pointer while a superweapon
// is armed (TacticalClass::DrawPlacementCircles 0x6DBE20), gated on the Action
// Lines option and on [SW] Range > 0; ring count is floor(LineMultiplier*Range)+1
// (gamemd.exe.c:608337-608374). Stock: GeneticConverterSpecial Range=5 LM=3 ->
// 16 rings; PsychicDominatorSpecial Range=1.4 LM=3 -> 5 rings.
//
// One scene, three behaviours (AC-7): the Mutator hover, the Dominator hover,
// and the Action-Lines-off hover. Runs at game speed 6 (the harness default,
// E2E_GAME_SPEED); tick counts are reported next to seconds.
//
// The mode is armed through CombatantUi.activateSpecialMode -- the very call
// the sidebar's cameo click makes once the weapon is Ready -- with the Ready
// check satisfied by charging the spawned building's superweapon to zero.
import { ObjectType, spawnOnTile, revealCast, frameCast, markAction, caption, sample } from '../lib/game.mjs';
import { Coords } from '../../src/game/Coords.ts';

export const description =
    'Armed superweapon range rings: Mutator hover 16 rings, Dominator hover 5, none with Action Lines off (AC-7)';

const WEAPONS = {
    mutator: { building: 'YAGNTC', special: 'GeneticConverterSpecial', label: 'Genetic Mutator', rings: 16 },
    dominator: { building: 'YAPPET', special: 'PsychicDominatorSpecial', label: 'Psychic Dominator', rings: 5 },
};
/** Ring frames sampled for the pulse; the retail counter changes every frame. */
const PULSE_SAMPLES = 20;
const PULSE_EVERY_MS = 30;

/** Spawn a building for the local player on the first free foundation near the MCV. */
async function spawnNear(page, name, offsets) {
    const anchor = await page.evaluate(() => {
        const me = window.__ra2debug.localPlayer;
        const unit = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
        return unit ? { rx: unit.tile.rx, ry: unit.tile.ry } : null;
    });
    if (!anchor) throw new Error('local player owns no spawned unit to anchor on');
    let last = null;
    for (const [dx, dy] of offsets) {
        const result = await spawnOnTile(page, name, ObjectType.Building,
            { rx: anchor.rx + dx, ry: anchor.ry + dy });
        if (!result.error) return result;
        last = result.error;
    }
    throw new Error(`could not place ${name} near ${JSON.stringify(anchor)}: ${last}`);
}

const registerCast = (page, ids) => page.evaluate((wanted) => {
    const game = window.__ra2debug.game;
    const cast = { game };
    for (const [key, id] of Object.entries(wanted)) cast[key] = game.getObjectById(id);
    window.__e2eCast = cast;
    return Object.keys(cast);
}, ids);

/** Arm `special` the way the sidebar does; returns the rules the rings read. */
const arm = (page, special) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const rules = debug.game.rules.getSuperWeapon(name);
    const trait = debug.localPlayer.superWeaponsTrait;
    let owned = trait.get(name);
    const granted = !owned;
    if (!owned) {
        // The e2e lobby runs with the Superweapons option off, so the spawned
        // building grants nothing (SuperWeaponTrait.ts:30). Grant the weapon the
        // way a crate or a trigger does (CrateGeneratorTrait.ts:419), Ready at
        // once -- CombatantUi drops the mode on the next frame if the player does
        // not hold a weapon of the armed type (CombatantUi.tsx:190-197).
        owned = debug.game.createSuperWeapon(name, debug.localPlayer, true);
        trait.add(owned);
    } else if (owned.chargeTicks > 0) {
        // The sidebar only arms a Ready weapon (CombatantUi.tsx:409).
        owned.chargeTicks = 0;
        owned.status = 1; /* SuperWeaponStatus.Ready */
    }
    debug.gameScreen.playerUi.activateSpecialMode(rules);
    const mode = debug.worldInteraction.getMode();
    return {
        armed: mode?.superWeaponType === rules.type,
        range: rules.range, lineMultiplier: rules.lineMultiplier,
        expectedRings: rules.lineMultiplier > 0 ? Math.floor(rules.lineMultiplier * rules.range) + 1 : 1,
        granted,
    };
}, special);

const canvasPoint = (page, fx, fy) => page.evaluate(([x, y]) => {
    const rect = document.querySelector('#ra2web-root canvas').getBoundingClientRect();
    return { x: rect.left + rect.width * x, y: rect.top + rect.height * y };
}, [fx, fy]);

const readHover = () => {
    const debug = window.__ra2debug;
    const tile = debug.worldInteraction?.getCurrentHover?.()?.tile;
    return tile ? { rx: tile.rx, ry: tile.ry, z: tile.z } : null;
};

/** Move the real mouse to a canvas point and wait for the hover to settle on a tile. */
async function hoverAt(page, fx, fy) {
    const point = await canvasPoint(page, fx, fy);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    let previous = null;
    for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(150);
        const current = await page.evaluate(readHover);
        if (previous && current && JSON.stringify(current) === JSON.stringify(previous)) return { point, tile: current };
        previous = current;
    }
    throw new Error(`hover never settled on a tile at ${JSON.stringify(point)}`);
}

/** What the world scene holds under the name the indicator gives itself. */
const readIndicator = () => {
    const found = [];
    window.__ra2debug.worldScene.scene.traverse((object) => {
        if (object.name === 'sw_range_indicator') found.push(object);
    });
    const first = found[0];
    return {
        tick: window.__ra2debug.game.currentTick,
        count: found.length,
        rings: first ? first.children.length : 0,
        position: first ? [first.position.x, first.position.y, first.position.z] : null,
        colour: first?.children[0]?.material?.color?.getHex?.() ?? null,
        // Why a hover produced nothing, when it did: the mode's own view of its deps.
        mode: (() => {
            const debug = window.__ra2debug;
            const mode = debug.worldInteraction.getMode();
            const deps = mode?.rangeIndicatorDeps;
            return {
                armed: !!mode, hasIndicator: !!mode?.rangeIndicator,
                targetLines: deps?.targetLines?.value ?? null,
                sameScene: deps ? deps.worldScene === debug.worldScene : null,
                inScene: mode?.rangeIndicator ? debug.worldScene.getChildren().includes(mode.rangeIndicator) : null,
                // readHover is out of reach: page.evaluate ships this function's source alone.
                hover: (() => { const t = debug.worldInteraction.getCurrentHover?.()?.tile; return t ? [t.rx, t.ry] : null; })(),
            };
        })(),
    };
};

const dropMode = (page) => page.evaluate(() => {
    window.__ra2debug.worldInteraction.setMode(undefined);
    return window.__ra2debug.worldInteraction.getMode() === undefined;
});

const setTargetLines = (page, on) => page.evaluate((value) => {
    const option = window.__ra2debug.gameScreen.playerUi.worldInteractionFactory.generalOptions.targetLines;
    option.value = value;
    return option.value;
}, on);

const centreDelta = (position, tile) => {
    const want = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    return Math.hypot(position[0] - want.x, position[1] - want.y, position[2] - want.z);
};

export async function run({ page, config, expect, table, section, log }) {
    const multiplier = await page.evaluate(() => window.__ra2debug.game.speed.value);
    const speed = config.gameSpeed;
    log(`  game speed ${speed} (E2E_GAME_SPEED; x${multiplier} = ${multiplier * 15} ticks/s); ticks reported next to seconds`);

    section('cast: a Genetic Mutator and a Psychic Dominator for the local player');
    const mutator = await spawnNear(page, WEAPONS.mutator.building,
        [[4, -5], [5, -5], [-6, -5], [4, 5], [-6, 5], [6, 0], [-7, 0]]);
    const dominator = await spawnNear(page, WEAPONS.dominator.building,
        [[-6, -5], [-7, -5], [-6, 5], [5, 5], [6, -5], [-7, 0], [6, 0]]);
    log(`  mutator ${JSON.stringify(mutator)}  dominator ${JSON.stringify(dominator)}`);
    await registerCast(page, { mutator: mutator.id, dominator: dominator.id });
    const reveal = await revealCast(page);
    expect(reveal.clear, 'every cast member is out of the shroud', reveal.shrouded);
    const framing = await frameCast(page);
    expect(framing.visible, 'every cast member is on screen', framing);
    await markAction(page, { caption: 'superweapon-range-indicator\nGenetic Mutator armed · AC-7 (16 rings)' });

    const summary = [];
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const startedAt = Date.now();

    const measure = async (key, fx, fy, ringsExpected = WEAPONS[key].rings) => {
        const weapon = WEAPONS[key];
        const armed = await arm(page, weapon.special);
        expect(armed.armed, `${weapon.label} special mode is armed`, armed);
        const { point, tile } = await hoverAt(page, fx, fy);
        const pulse = await sample(page, readIndicator, { every: PULSE_EVERY_MS, times: PULSE_SAMPLES });
        table(`  ${weapon.label} hover at ${JSON.stringify(point)} -> tile ${JSON.stringify(tile)}`,
            pulse.slice(0, 6), ['t', 'tick', 'count', 'rings', 'position', 'colour', 'mode']);
        const last = pulse.at(-1);
        const distinctColours = new Set(pulse.map((row) => row.colour)).size;
        const delta = last.position ? centreDelta(last.position, tile) : null;
        const row = {
            weapon: weapon.label, range: armed.range, lineMultiplier: armed.lineMultiplier,
            ringsExpected, ringsObserved: last.rings, indicators: last.count,
            centreDelta: delta === null ? null : Number(delta.toFixed(3)),
            distinctColours, tick: last.tick,
        };
        summary.push(row);
        return { armed, tile, pulse, last, delta, distinctColours };
    };

    section(`${WEAPONS.mutator.label}: AC-7, ${WEAPONS.mutator.rings} rings under the hovered tile`);
    const mut = await measure('mutator', 0.5, 0.5);
    expect(mut.armed.expectedRings === WEAPONS.mutator.rings,
        'the rules give Range=5 LineMultiplier=3', mut.armed);
    expect(mut.last.count === 1, 'exactly one sw_range_indicator in the world scene', { count: mut.last.count });
    expect(mut.last.rings === WEAPONS.mutator.rings, `the indicator holds ${WEAPONS.mutator.rings} rings`,
        { rings: mut.last.rings, expected: WEAPONS.mutator.rings });
    expect(mut.delta !== null && mut.delta <= 1, 'the rings are centred on the hovered tile',
        { position: mut.last.position, tile: mut.tile, delta: mut.delta });
    expect(mut.distinctColours >= 2, `the pulse is alive: ring colour changes over ${PULSE_SAMPLES} samples`,
        { distinctColours: mut.distinctColours, colours: mut.pulse.map((row) => row.colour?.toString(16)).join(' ') });
    expect(await dropMode(page), 'cancelling the mode');
    await page.waitForTimeout(100);
    const afterCancel = await page.evaluate(readIndicator);
    expect(afterCancel.count === 0, 'cancelling the mode removes the indicator', afterCancel);

    section(`${WEAPONS.dominator.label}: AC-7, ${WEAPONS.dominator.rings} rings`);
    await caption(page, 'superweapon-range-indicator\nPsychic Dominator armed · AC-7 (5 rings)');
    const dom = await measure('dominator', 0.45, 0.55);
    expect(dom.last.count === 1, 'exactly one sw_range_indicator in the world scene', { count: dom.last.count });
    expect(dom.last.rings === WEAPONS.dominator.rings, `the indicator holds ${WEAPONS.dominator.rings} rings`,
        { rings: dom.last.rings, expected: WEAPONS.dominator.rings });
    expect(dom.delta !== null && dom.delta <= 1, 'the rings are centred on the hovered tile',
        { position: dom.last.position, tile: dom.tile, delta: dom.delta });
    expect(await dropMode(page), 'cancelling the mode');
    await page.waitForTimeout(100);
    expect((await page.evaluate(readIndicator)).count === 0, 'the Dominator indicator is gone after cancel');

    section('Action Lines off: AC-7, no rings');
    await caption(page, 'superweapon-range-indicator\nAction Lines off, Mutator armed · AC-7 (no rings)');
    expect((await setTargetLines(page, false)) === false, 'GeneralOptions.targetLines is off');
    try {
        const off = await measure('mutator', 0.55, 0.45, 0);
        expect(off.last.count === 0, 'no sw_range_indicator with Action Lines off', { count: off.last.count, rings: off.last.rings });
        expect(await dropMode(page), 'cancelling the mode');
    } finally {
        await setTargetLines(page, true);
    }
    expect((await page.evaluate(() =>
        window.__ra2debug.gameScreen.playerUi.worldInteractionFactory.generalOptions.targetLines.value)) === true,
    'Action Lines restored');

    const endTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const seconds = (Date.now() - startedAt) / 1000;
    section('summary');
    table(`  speed ${speed}: ${endTick - startTick} ticks over ${seconds.toFixed(1)} s`
        + ` (${((endTick - startTick) / seconds).toFixed(0)} ticks/s)`, summary);
    await caption(page, 'superweapon-range-indicator · done');
}
