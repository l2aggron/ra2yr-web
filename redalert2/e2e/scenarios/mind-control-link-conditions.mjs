// Grouped live scenario: under which conditions the mind-control link line is
// drawn (task yr-mind-control-link-visible). The decision is read off the world
// scene (the `fx_mclink` lines and their geometry), so only the look stays a
// human judgement.
//
// Retail: TacticalMap::Render 0x6D479F runs CaptureManagerClass::DrawLinks
// 0x472160 on a techno's own manager and on the manager of its controller;
// DrawLinks gates each node on `Owner->IsSelected || node->Unit->IsSelected ||
// LinkDrawTimer`, with no owner, viewer or intel test, and paints the line in
// the controller's house colour. Phases and what they decide (task doc ACs,
// then spec clauses):
//   AC-3 / SPEC-MC-12   controller selected: one line per victim, each ending
//                       on its own victim, from separate emission points
//                       (SPEC-MC-26), controller's colour (SPEC-MC-25);
//   AC-2 / SPEC-MC-22,23 one victim selected: exactly one line, to it only;
//   AC-2 / SPEC-MC-25   a unit held by the ENEMY Mastermind, selected with no
//                       shared intel: its one line, in the enemy colour;
//   SPEC-MC-24          deselected: the lines are gone;
//   SPEC-MC-12          nothing selected: no line after the timer ran out;
//   SPEC-MC-28          a capture draws the lines with nothing selected, for
//                       MindControlAttackLineFrames, then they stop;
//   SPEC-MC-37 / 44     victim end raised by 70, no lift on the controller
//                       end, every vertex on the straight segment.
// Game speed 6 (the harness default, 60 ticks/s).
import {
    ObjectType, orFail, selectUnits, markAction, caption, revealCast, frameCast,
} from '../lib/game.mjs';

export const description =
    'Mind-control link conditions: none selected draws nothing, a selected controller one line per victim, '
    + 'a selected victim one line (also an enemy-held one, in the enemy colour)';

const SETTLE_MS = 700;
const LINE_FRAMES_MS = 1500;
// Emission points of one Mastermind are at least this far apart (AlternateFLH
// offsets are 25-50 leptons); the link end sits on its victim.
const MIN_START_SPREAD = 10;
const END_ON_VICTIM = 2;

const probe = ([mindId, enemyMindId, victimIds, stolenId]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const lines = [];
    const walk = (object) => {
        if (object.name === 'fx_mclink' && object.geometry) {
            const pos = object.geometry.getAttribute('position');
            const col = object.geometry.getAttribute('color');
            const n = pos.count;
            // The colour animation washes a half-width window towards white;
            // the unwashed vertices carry the house colour, so take the mode.
            const tally = new Map();
            for (let i = 0; i < n; i++) {
                const key = [col.getX(i), col.getY(i), col.getZ(i)].map((c) => c.toFixed(2)).join(',');
                tally.set(key, (tally.get(key) ?? 0) + 1);
            }
            const [mode] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
            // Largest distance of any vertex from the straight start-end segment.
            let deviation = 0;
            for (let i = 0; i < n; i++) {
                const t = i / (n - 1);
                for (const axis of ['X', 'Y', 'Z']) {
                    const want = pos[`get${axis}`](0) + (pos[`get${axis}`](n - 1) - pos[`get${axis}`](0)) * t;
                    deviation = Math.max(deviation, Math.abs(pos[`get${axis}`](i) - want));
                }
            }
            lines.push({
                vertices: n, deviation,
                start: { x: pos.getX(0), y: pos.getY(0), z: pos.getZ(0) },
                end: { x: pos.getX(n - 1), y: pos.getY(n - 1), z: pos.getZ(n - 1) },
                color: mode.split(',').map(Number),
            });
        }
        object.children?.forEach(walk);
    };
    const root = debug.worldScene?.scene ?? null;
    if (root) walk(root);
    const flat = (id) => { const p = game.getObjectById(id).position.worldPosition; return { x: p.x, z: p.z }; };
    const hex = (id) => game.getObjectById(id).owner.color.asHex();
    const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map((c) => c / 255);
    return {
        tick: game.currentTick,
        lines,
        mind: flat(mindId), enemyMind: flat(enemyMindId),
        victims: victimIds.map(flat), victimY: victimIds.map((id) => game.getObjectById(id).position.worldPosition.y), stolen: flat(stolenId),
        mineColor: rgb(hex(mindId)).map(linear),
        enemyColor: rgb(hex(enemyMindId)).map(linear),
        mindY: game.getObjectById(mindId).position.worldPosition.y,
        forced: [...victimIds, stolenId].map((id) => !!game.getObjectById(id).mindControllableTrait?.isLinkForced?.()),
    };
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// THREE.Color(hex) stores linear values (ColorManagement) and the line writes
// them as its vertex colours, so the palette is compared in linear space only.
const near = (color, palette) => palette.every((v, i) => Math.abs(v - color[i]) <= 0.03);

export async function run({ page, expect, log, section }) {
    section('setup');
    const setup = orFail(await page.evaluate((type) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const enemy = game.playerList.getCombatants().find((player) =>
            player !== me && !player.isObserver && !game.alliances.areAllied(player, me));
        if (!enemy) return { error: 'no enemy combatant' };
        const anchor = me.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
        if (!anchor) return { error: 'local player owns no spawned vehicle' };
        const mindRules = game.rules.hasObject('MIND', type) ? game.rules.getObject('MIND', type) : null;
        const tankName = ['HTNK', 'MTNK', 'TRUCKA'].find((n) => game.rules.hasObject(n, type));
        const tankRules = tankName ? game.rules.getObject(tankName, type) : null;
        if (!mindRules || !tankRules) return { error: 'MIND or a tank type missing from the rules' };
        const free = (tile, rules) => !!tile
            && !game.map.tileOccupation.getObjectsOnTile(tile).length
            && game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0
            && !game.map.terrain.findObstacles({ tile, onBridge: undefined }, anchor).length;
        const at = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
        const ringTiles = (cx, cy, ring) => {
            const tiles = [];
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) tiles.push(at(cx + dx, cy + dy));
                }
            }
            return tiles;
        };
        // 3 victims + the enemy Mastermind + the unit it holds, around my Mastermind.
        const need = 5;
        let mindTile = null;
        let spots = [];
        for (let ring = 5; ring <= 9 && !mindTile; ring++) {
            for (const candidate of ringTiles(anchor.tile.rx, anchor.tile.ry, ring)) {
                if (!free(candidate, mindRules)) continue;
                const around = [...ringTiles(candidate.rx, candidate.ry, 2), ...ringTiles(candidate.rx, candidate.ry, 3)]
                    .filter((tile) => free(tile, tankRules));
                if (around.length >= need) { mindTile = candidate; spots = around.slice(0, need); break; }
            }
        }
        if (!mindTile) return { error: 'no room for the cast near the anchor' };
        const make = (rules, owner, tile) => { const u = game.createUnitForPlayer(rules, owner); game.spawnObject(u, tile); return u; };
        const mind = make(mindRules, me, mindTile);
        const victims = spots.slice(0, 3).map((tile) => make(tankRules, enemy, tile));
        const enemyMind = make(mindRules, enemy, spots[3]);
        const stolen = make(tankRules, me, spots[4]);
        window.__e2eCast = { game, mind, enemyMind, victims, stolen };
        // Props, not combatants: the AI and my own guns would otherwise kill someone.
        for (const unit of [mind, enemyMind, stolen, ...victims]) {
            unit.unitOrderTrait.cancelAllTasks();
            unit.moveTrait?.setDisabled(true);
            unit.attackTrait?.setDisabled(true);
        }
        return { ids: [mind.id, enemyMind.id, victims.map((u) => u.id), stolen.id], tank: tankName };
    }, ObjectType.Vehicle), 'setup');
    const arg = setup.ids;
    const [mindId, , victimIds, stolenId] = arg;
    const reveal = await revealCast(page, null, {});
    const framed = await frameCast(page, null, {});
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, { caption: 'Mind-control link conditions - AC-2 AC-3 SPEC-MC-12 22-28 37 44' });
    await selectUnits(page, []);

    section('SPEC-MC-28: a capture draws the lines with nothing selected');
    await caption(page, 'Capture: lines drawn for MindControlAttackLineFrames, nothing selected - SPEC-MC-28');
    // Capture and poll in ONE evaluate: the timer is 20 ticks (~330 ms at speed
    // 6), too short to cross two bridge calls. A frame counts when every
    // victim's timer is still running AND the scene holds all four lines.
    const capture = await page.evaluate(async ([src, ids]) => {
        const probeIn = eval(`(${src})`);
        const cast = window.__e2eCast;
        for (const unit of cast.victims) cast.mind.mindControllerTrait.control(unit, cast.game);
        cast.enemyMind.mindControllerTrait.control(cast.stolen, cast.game);
        const frames = [];
        for (let i = 0; i < 60; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const row = probeIn(ids);
            frames.push({ tick: row.tick, forced: row.forced.every(Boolean), lines: row.lines.length });
            if (frames.length > 1 && !row.forced.some(Boolean)) break;
        }
        return {
            selected: window.__ra2debug.unitSelection.getSelectedUnits().length,
            drawnWhileForced: frames.some((f) => f.forced && f.lines === 4),
            frames: frames.length, lastForcedTick: frames.filter((f) => f.forced).at(-1)?.tick ?? null,
            firstTick: frames[0].tick,
        };
    }, [probe.toString(), arg]);
    log(`  capture: forced frames up to tick ${capture.lastForcedTick} (first tick ${capture.firstTick}), ${capture.frames} frames polled`);
    expect(capture.selected === 0, 'nothing is selected during the capture', capture);
    expect(capture.drawnWhileForced, 'a fresh capture draws all four lines in the scene while the timers run, nothing selected (SPEC-MC-28)', capture);
    await page.waitForTimeout(LINE_FRAMES_MS);

    section('SPEC-MC-12: nothing selected');
    await caption(page, 'Nothing selected, timer over: no link line - SPEC-MC-12');
    const none = await page.evaluate(probe, arg);
    log(`  tick ${none.tick}: ${none.lines.length} lines, timers ${none.forced.join(',')}`);
    expect(none.forced.every((f) => !f), 'the capture line timer ran out by itself (SPEC-MC-28)', none.forced);
    expect(none.lines.length === 0, 'with nothing selected no link line is in the scene (SPEC-MC-12)', { lines: none.lines.length });

    section('AC-3 / SPEC-MC-12: the controller selected');
    await caption(page, 'Controller selected: one line per victim - AC-3 SPEC-MC-12');
    await selectUnits(page, [mindId]);
    await page.waitForTimeout(SETTLE_MS);
    const all = await page.evaluate(probe, arg);
    log(`  tick ${all.tick}: ${all.lines.length} lines`);
    expect(all.lines.length === 3, 'a selected controller draws one line per victim (AC-3, SPEC-MC-12)', { lines: all.lines.length });
    const ends = all.lines.map((l) => all.victims.findIndex((v) => dist(v, l.end) <= END_ON_VICTIM));
    expect(new Set(ends).size === 3 && ends.every((i) => i >= 0), 'each line ends on its own victim (AC-3, SPEC-MC-12)', { ends });
    const spread = Math.min(...all.lines.flatMap((a, i) => all.lines.slice(i + 1).map((b) => dist(a.start, b.start))));
    expect(spread >= MIN_START_SPREAD, 'the lines leave separate emission points (SPEC-MC-26)', { spread });
    expect(all.lines.every((l) => dist(l.start, all.mind) < 120), 'every line leaves the selected controller (SPEC-MC-26)',
        all.lines.map((l) => dist(l.start, all.mind)));
    expect(all.lines.every((l) => near(l.color, all.mineColor)), "the lines wear the controller's house colour (SPEC-MC-25)",
        { colors: all.lines.map((l) => l.color), mine: all.mineColor });

    section('AC-2 / SPEC-MC-22, 23: one victim selected');
    await caption(page, 'One victim selected: one line to that victim only - AC-2 SPEC-MC-22');
    await selectUnits(page, [victimIds[1]]);
    await page.waitForTimeout(SETTLE_MS);
    const one = await page.evaluate(probe, arg);
    expect(one.lines.length === 1, 'a selected victim draws exactly one line (AC-2, SPEC-MC-22)', { lines: one.lines.length });
    expect(one.lines.length === 1 && dist(one.lines[0].end, one.victims[1]) <= END_ON_VICTIM,
        'the line ends on the selected victim, not on a sibling (SPEC-MC-23)', one.lines);

    // Retail passes the victim's Z + LeptonMindControlOffset (default 70) and
    // the controller's AlternateFLH point to a straight DrawLaserLine.
    const lift = one.lines[0].end.y - one.victimY[1];
    expect(Math.abs(lift - 70) <= 1, 'the victim end is raised by exactly LeptonMindControlOffset=70 (SPEC-MC-37)', { lift });
    expect(all.lines.every((l) => Math.abs(l.start.y - all.mindY - 90) <= 1),
        'the controller end sits at the AlternateFLH height (90) with no lift of its own (SPEC-MC-44)', all.lines.map((l) => l.start.y - all.mindY));
    expect([...all.lines, ...one.lines].every((l) => l.vertices > 2 && l.deviation <= 0.5),
        'every vertex of every line lies on the straight start-end segment (SPEC-MC-44)', [...all.lines, ...one.lines].map((l) => l.deviation));

    section('AC-2 / SPEC-MC-25: an enemy-held unit selected, no shared intel');
    await caption(page, 'Enemy-held unit selected: its line in the enemy colour - AC-2 SPEC-MC-25');
    await selectUnits(page, [stolenId]);
    await page.waitForTimeout(SETTLE_MS);
    const held = await page.evaluate(probe, arg);
    expect(held.lines.length === 1, 'the unit held by the enemy Mastermind shows its one line (AC-2, SPEC-MC-25)', { lines: held.lines.length });
    expect(held.lines.length === 1 && dist(held.lines[0].end, held.stolen) <= END_ON_VICTIM
        && dist(held.lines[0].start, held.enemyMind) < 120,
    'it runs from the enemy Mastermind to the held unit (SPEC-MC-25)', held.lines);
    expect(held.lines.length === 1 && near(held.lines[0].color, held.enemyColor) && !near(held.lines[0].color, held.mineColor),
        "and wears the enemy controller's colour, not the viewer's (SPEC-MC-25)",
        { color: held.lines[0]?.color, enemy: held.enemyColor, mine: held.mineColor });

    section('SPEC-MC-24: deselect');
    await caption(page, 'Deselected: the line is gone - SPEC-MC-24');
    await selectUnits(page, []);
    await page.waitForTimeout(SETTLE_MS);
    const gone = await page.evaluate(probe, arg);
    expect(gone.lines.length === 0, 'deselecting drops every line again (SPEC-MC-24)', { lines: gone.lines.length });
}
