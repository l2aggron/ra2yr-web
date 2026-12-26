// Grouped live scenario for the Mastermind victim mark and burn
// (task yr-mastermind-links-overload).
// mind-control-capture-sound AC-1 and AC-5: hear YuriMindControl on each
// weapon capture and MindCleared on each release.
//
// One scene: a [MIND] holding five enemy vehicles plus one unit that is
// permanently dominated. Discharges:
//   AC-2  the Mastermind built from LIVE rules loses OverloadDamage[1]=50 hit
//         points at each countdown expiry (OverloadFrames[1]=60) until it dies;
//   AC-3  every controlled victim wears an `anim_MINDANIM` that follows it when
//         it drives away, with the Mastermind NOT selected;
//   AC-4  the rings are gone one second after the burn released the victims;
//   AC-11 (sound) the overload cue fires exactly once for the whole burn, and
//         the game starts MasterMindOverloadDeathSound exactly once with it;
//   AC-5  the permanently dominated unit wears `anim_MINDANIMR`, not MINDANIM;
//   AC-10 (task yr-mind-control-retail-gaps) every ring sits MindControlRingOffset
//         (140 leptons, CaptureUnit asm 191798-191815) above its victim, for
//         MINDANIM and MINDANIMR alike. E2E_RING_BASE_DY is the ring-minus-victim
//         y the same scene gave before the change (default 0, the anim spawned
//         at the victim's own coordinates).
//
// Retail: CaptureManagerClass::CaptureUnit 0x471D40 builds the ring from
// [CombatDamage] ControlledAnimationType (MINDANIM); HandleOverload 0x471A50
// reads OverloadCount/Damage/Frames from [CombatDamage].
// Game speed 6 (the harness default, 60 ticks/s).
import {
    OrderType, EventType, ObjectType, sample, orFail, orderUnits, orderUnitsAtTile, selectUnits,
    markAction, caption, revealCast, frameCast,
} from '../lib/game.mjs';
import { installSoundLog, muteChannels, readSoundLog } from '../lib/audio.mjs';
import { ChannelType } from '../../src/engine/sound/ChannelType.ts';

export const description =
    'Mastermind holding five units: each victim wears a following MINDANIM ring with nothing selected, '
    + 'a dominated unit wears MINDANIMR, the Mastermind burns 50 per 61 ticks to death and every ring ends';

const VICTIMS = Number(process.env.E2E_VICTIMS ?? 5);
const VICTIM_TYPES = (process.env.E2E_VICTIM_TYPES ?? 'TRUCKA,TRUCKB,HARV,HTNK').split(',');
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 100);
const EXPECTED_DAMAGE = 50;
const EXPECTED_FRAMES = 60;
const HEAL_SLACK = 3;
const POST_DEATH_MS = 1500;
// A ring may lag its victim by the frame it is read in, never by a whole tile.
const FOLLOW_TOLERANCE = 256;
// A ring is spawned at its victim's coordinates, so it sits on it to the unit.
const RING_ON_VICTIM = 32;
const RING_OFFSET = 140;
const RING_BASE_DY = Number(process.env.E2E_RING_BASE_DY ?? 0);
const RING_DY_TOLERANCE = 1;

// Rings in the world scene: the translation of each ring's world matrix.
const probe = ([mindId, victimIds, permaId]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const world = game.getWorld();
    const rings = { MINDANIM: [], MINDANIMR: [] };
    const walk = (object) => {
        const match = /^anim_(MINDANIMR?)$/.exec(object.name ?? '');
        if (match) {
            object.updateWorldMatrix?.(true, false);
            const e = object.matrixWorld.elements;
            rings[match[1]].push({ x: e[12], y: e[13], z: e[14] });
        }
        object.children?.forEach(walk);
    };
    const root = debug.worldScene?.scene ?? null;
    if (root) walk(root);
    const mind = world.hasObjectId(mindId) ? game.getObjectById(mindId) : null;
    const victim = (id) => {
        if (!world.hasObjectId(id)) return null;
        const unit = game.getObjectById(id);
        const p = unit.position.worldPosition;
        return {
            id, alive: !unit.isDestroyed, controlled: !!unit.mindControllableTrait?.isActive?.(),
            permanent: !!unit.mindControllableTrait?.isPermanent?.(), tile: { rx: unit.tile.rx, ry: unit.tile.ry }, world: { x: p.x, y: p.y, z: p.z },
        };
    };
    return {
        tick: game.currentTick,
        hp: mind?.healthTrait.getHitPoints() ?? null,
        alive: !!mind && !mind.isDestroyed,
        held: mind?.mindControllerTrait?.getTargets().length ?? 0,
        selected: !!mind?.isSelected,
        rings,
        victims: victimIds.map(victim),
        perma: victim(permaId),
    };
};

export async function run({ page, expect, table, section, log }) {
    section('setup');
    // The recording is judged by ear for the overload voice: no music over it.
    await installSoundLog(page);
    await muteChannels(page, [ChannelType.Music, ChannelType.Ambient]);
    await page.evaluate((type) => { window.__e2eEventType = type; }, EventType.MindControlOverload);
    const setup = orFail(await page.evaluate(([victimCount, victimTypes, type]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const enemy = game.playerList.getCombatants().find((player) =>
            player !== me && !player.isObserver && !game.alliances.areAllied(player, me));
        if (!enemy) return { error: 'no enemy combatant' };
        const anchor = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
        if (!anchor) return { error: 'local player owns no spawned vehicle' };
        const knownVictim = victimTypes.find((name) => game.rules.hasObject(name, type));
        const victimRules = knownVictim ? game.rules.getObject(knownVictim, type) : null;
        if (!victimRules) return { error: `none of ${victimTypes.join(',')} is in the rules` };
        const mindRules = game.rules.getObject('MIND', type);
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
        // victimCount + 1: the extra one is the permanently dominated unit.
        const need = victimCount + 1;
        let mindTile = null;
        let spots = [];
        for (let ring = 5; ring <= 9 && !mindTile; ring++) {
            for (const candidate of ringTiles(anchor.tile.rx, anchor.tile.ry, ring)) {
                if (!free(candidate, mindRules)) continue;
                const around = [...ringTiles(candidate.rx, candidate.ry, 2), ...ringTiles(candidate.rx, candidate.ry, 3)]
                    .filter((tile) => free(tile, victimRules));
                if (around.length >= need) {
                    mindTile = candidate;
                    spots = around.slice(0, need);
                    break;
                }
            }
        }
        if (!mindTile) return { error: 'no room for the controller and its victims near the anchor' };
        const mind = game.createUnitForPlayer(mindRules, me);
        game.spawnObject(mind, mindTile);
        const units = spots.map((tile) => {
            const unit = game.createUnitForPlayer(victimRules, enemy);
            game.spawnObject(unit, tile);
            return unit;
        });
        const perma = units.pop();
        // Where the first victim will drive: fixed up front so the framing and
        // the reveal cover it for the whole run.
        const moveTile = ringTiles(units[0].tile.rx, units[0].tile.ry, 3)
            .concat(ringTiles(units[0].tile.rx, units[0].tile.ry, 4))
            .find((tile) => free(tile, victimRules) && !spots.includes(tile)
                && Math.max(Math.abs(tile.rx - mindTile.rx), Math.abs(tile.ry - mindTile.ry)) >= 4);
        if (!moveTile) return { error: 'no free tile for the victim to drive to' };
        const overloadCues = { count: 0 };
        game.events.subscribe(window.__e2eEventType, () => { overloadCues.count++; });
        window.__e2eCast = { game, mind, victims: units, perma };
        window.__e2eCues = overloadCues;
        const overload = game.rules.combatDamage.mindControlOverload;
        return {
            mindId: mind.id, mindHp: mind.healthTrait.getHitPoints(),
            mindTile: { rx: mindTile.rx, ry: mindTile.ry },
            moveTile: { rx: moveTile.rx, ry: moveTile.ry },
            overloadSound: game.rules.audioVisual.masterMindOverloadDeathSound,
            victimIds: units.map((unit) => unit.id), permaId: perma.id, victimType: victimRules.name,
            overload: { count: overload.count, damage: overload.damage, frames: overload.frames },
            rings: {
                controlled: game.rules.combatDamage.controlledAnimationType,
                perma: game.rules.combatDamage.permaControlledAnimationType,
            },
        };
    }, [VICTIMS, VICTIM_TYPES, ObjectType.Vehicle]), 'setup');
    log(`  MIND#${setup.mindId} ${setup.mindHp} hp at ${setup.mindTile.rx},${setup.mindTile.ry};`
        + ` ${setup.victimIds.length} x ${setup.victimType} #${setup.victimIds.join(' #')}, perma #${setup.permaId}`);
    log(`  [CombatDamage] OverloadCount=${setup.overload.count} OverloadDamage=${setup.overload.damage}`
        + ` OverloadFrames=${setup.overload.frames} ControlledAnimationType=${setup.rings.controlled}`
        + ` PermaControlledAnimationType=${setup.rings.perma}`);
    expect(setup.overload.damage[1] === EXPECTED_DAMAGE && setup.overload.frames[1] === EXPECTED_FRAMES,
        'live rules put 4-6 held units in the 50/60 tier (AC-2, lists read from [CombatDamage])', setup.overload);
    expect(setup.rings.controlled === 'MINDANIM' && setup.rings.perma === 'MINDANIMR',
        'the ring animation names come off [CombatDamage] (AC-3, AC-5)', setup.rings);

    const extraTiles = [setup.moveTile];
    const reveal = await revealCast(page, null, { extraTiles });
    const framed = await frameCast(page, null, { extraTiles });
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, { caption: 'Mastermind victims: rings and burn - AC-2 AC-3 AC-4 AC-5 AC-10\nListen for each weapon capture (AC-1) and one overload voice (AC-11)' });

    section('acquisition (the Mastermind is NOT selected)');
    for (let attempt = 0; attempt < 40; attempt++) {
        const state = await page.evaluate(() => {
            const cast = window.__e2eCast;
            const held = cast.mind.mindControllerTrait.getTargets().length;
            const next = cast.victims.find((unit) => !unit.isDestroyed && !unit.mindControllableTrait.isActive());
            return { held, next: next?.id ?? null, busy: cast.mind.unitOrderTrait.hasTasks() };
        });
        if (state.held >= VICTIMS || state.next === null) break;
        if (!state.busy) await orderUnits(page, [setup.mindId], OrderType.Attack, state.next);
        await page.waitForTimeout(500);
    }
    const forced = await page.evaluate(() => {
        const cast = window.__e2eCast;
        let count = 0;
        for (const unit of cast.victims) {
            if (unit.isDestroyed || unit.mindControllableTrait.isActive()) continue;
            cast.mind.mindControllerTrait.control(unit, cast.game);
            count++;
        }
        // The Dominator end state without the superweapon: owner taken for
        // good, link severed, permanent flag raised.
        cast.game.changeObjectOwner(cast.perma, cast.mind.owner);
        cast.perma.mindControllableTrait.makePermanent();
        return count;
    });
    log(`  ${forced} victim(s) handed to the controller through the trait after the acquisition window`);
    await selectUnits(page, []);

    section('AC-3 / AC-5: the rings, nothing selected');
    const arg = [setup.mindId, setup.victimIds, setup.permaId];
    await page.waitForTimeout(600);
    const first = await page.evaluate(probe, arg);
    log(`  tick ${first.tick}: held ${first.held}, hp ${first.hp}, MINDANIM x${first.rings.MINDANIM.length},`
        + ` MINDANIMR x${first.rings.MINDANIMR.length}, mind selected=${first.selected}`);
    expect(!first.selected, 'the Mastermind is not selected, so no ring comes from the link line', first);
    expect(first.held === VICTIMS, `the Mastermind holds ${VICTIMS} victims`, { held: first.held });
    expect(first.rings.MINDANIM.length === VICTIMS, 'one MINDANIM ring per held victim (AC-3)',
        { rings: first.rings.MINDANIM.length });
    expect(first.rings.MINDANIMR.length === 1, 'one MINDANIMR ring on the dominated unit (AC-5)',
        { rings: first.rings.MINDANIMR.length });
    // x and z span the ground plane here (y is the height, the same for all).
    const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    // One ring per victim: each victim takes the ring nearest to it, and the
    // five choices must be five different rings, each on the victim to the unit.
    const pair = (rings, units) => {
        const picks = units.map((unit) => rings.reduce((best, ring, index) =>
            (flat(ring, unit.world) < best.gap ? { index, gap: flat(ring, unit.world) } : best), { index: -1, gap: Infinity }));
        return { picks, distinct: new Set(picks.map((pick) => pick.index)).size === units.length };
    };
    const paired = pair(first.rings.MINDANIM, first.victims);
    log(`  ring offsets from their victims (world units): ${paired.picks.map((pick) => pick.gap.toFixed(1)).join(', ')}`);
    expect(paired.distinct, 'five different rings, one per victim (AC-3)', paired);
    expect(paired.picks.every((pick) => pick.gap <= RING_ON_VICTIM), `every ring sits on its own victim within ${RING_ON_VICTIM} units (AC-3)`, paired);
    // AC-10: the ring is lifted by MindControlRingOffset; y is the height axis.
    const dyOf = (ring, unit) => ring.y - unit.world.y;
    const normalDy = paired.picks.map((pick, i) => dyOf(first.rings.MINDANIM[pick.index], first.victims[i]));
    const permaDy = dyOf(first.rings.MINDANIMR[0], first.perma);
    log(`  ring minus victim y (MINDANIM): ${normalDy.map((dy) => dy.toFixed(1)).join(', ')}; MINDANIMR: ${permaDy.toFixed(1)}`);
    expect(normalDy.every((dy) => Math.abs(dy - (RING_BASE_DY + RING_OFFSET)) <= RING_DY_TOLERANCE),
        `every MINDANIM ring sits ${RING_OFFSET} above its victim (+${RING_BASE_DY} baseline, AC-10)`, { normalDy });
    expect(Math.abs(permaDy - (RING_BASE_DY + RING_OFFSET)) <= RING_DY_TOLERANCE,
        `the MINDANIMR ring sits ${RING_OFFSET} above its victim (AC-10)`, { permaDy });
    expect(first.perma.permanent && flat(first.rings.MINDANIMR[0], first.perma.world) <= RING_ON_VICTIM,
        'the MINDANIMR ring sits on the dominated unit (AC-5)', { perma: first.perma, rings: first.rings.MINDANIMR });

    // AC-3 "following it": drive one victim away and read its ring again.
    await caption(page, 'Victim drives away; its MINDANIM ring follows - AC-3');
    const mover = first.victims[0];
    const before = mover.world;
    await orderUnitsAtTile(page, [mover.id], OrderType.Move, setup.moveTile);
    await page.waitForTimeout(2500);
    const second = await page.evaluate(probe, arg);
    const moved = second.victims[0];
    const travelled = flat(moved.world, before);
    const repaired = pair(second.rings.MINDANIM, second.victims);
    const ringGap = repaired.picks[0].gap;
    log(`  victim #${mover.id} travelled ${travelled.toFixed(0)} world units; ring offsets now`
        + ` ${repaired.picks.map((pick) => pick.gap.toFixed(1)).join(', ')}`);
    expect(travelled > FOLLOW_TOLERANCE, 'the victim drove away from where it stood', { travelled });
    expect(repaired.distinct && repaired.picks.every((pick) => pick.gap <= RING_ON_VICTIM),
        `after the drive every ring still sits on its own victim within ${RING_ON_VICTIM} units (AC-3 follows it)`,
        { ringGap, repaired, moved: moved.world });
    const revealAfter = await revealCast(page, null, { extraTiles });
    const framedAfter = await frameCast(page, null, { extraTiles });
    expect(revealAfter.clear && framedAfter.visible, 'the whole cast stayed on screen and out of the shroud through the drive',
        { shrouded: revealAfter.shrouded, visible: framedAfter.visible });
    await caption(page, 'Mastermind burning: 50 hit points per 61 ticks - AC-2\nListen for release sounds when it dies - AC-5');
    await selectUnits(page, [setup.mindId]);

    section('AC-2: the burn');
    let deadPolls = 0;
    const burn = await sample(page, probe, {
        every: POLL_MS,
        times: Math.ceil((setup.mindHp / EXPECTED_DAMAGE + 4) * 1000 / POLL_MS * 1.2) + Math.ceil(POST_DEATH_MS / POLL_MS),
        arg,
        until: (row) => (row.alive ? false : ++deadPolls * POLL_MS > POST_DEATH_MS),
    });
    const alive = burn.filter((row) => row.alive);
    const drops = [];
    for (let i = 1; i < alive.length; i++) {
        if (alive[i].hp < alive[i - 1].hp) drops.push({ tick: alive[i].tick, drop: alive[i - 1].hp - alive[i].hp });
    }
    table('  hit-point drops', drops.slice(0, 12), ['tick', 'drop']);
    const gaps = drops.slice(1).map((drop, i) => drop.tick - drops[i].tick);
    log(`  ${drops.length} drops, gaps in ticks ${gaps.join(',')}`);
    const death = burn.findIndex((row) => !row.alive);
    expect(death >= 0, 'the Mastermind burned to death', { lastHp: burn.at(-1).hp });
    // The burn starts at the fourth capture, so how much is left when sampling
    // starts depends on the machine: expect every step down from that point
    // (the last one kills and is never read alive), two at least for a cadence.
    const wantedDrops = Math.max(2, Math.ceil((alive[0]?.hp ?? 0) / EXPECTED_DAMAGE) - 1);
    log(`  sampling started at ${alive[0]?.hp} hp, so ${wantedDrops} steps are due`);
    expect(drops.length >= wantedDrops, 'the hit points walked down in steps', { drops: drops.length, wantedDrops });
    expect(drops.every((drop) => Math.abs(drop.drop - EXPECTED_DAMAGE) <= HEAL_SLACK),
        `every step is OverloadDamage[1]=${EXPECTED_DAMAGE} (less SelfHealing slack)`, drops);
    expect(gaps.every((gap) => Math.abs(gap - (EXPECTED_FRAMES + 1)) <= 15),
        `steps land every ~${EXPECTED_FRAMES + 1} ticks`, gaps);

    section('AC-4: the rings end with the control');
    await caption(page, 'Mastermind dead: victims released, every MINDANIM ring ended - AC-4');
    const after = burn.slice(Math.max(death, 0)).filter((row) => row.t >= burn[death].t + 1);
    const last = burn.at(-1);
    log(`  after the death: held ${last.held}, MINDANIM x${last.rings.MINDANIM.length}, MINDANIMR x${last.rings.MINDANIMR.length},`
        + ` victims controlled=[${last.victims.map((v) => v && v.controlled).join(',')}]`);
    expect(after.length >= 3, 'sampling continued past the death', { polls: after.length });
    expect(last.rings.MINDANIM.length === 0, 'no MINDANIM ring remains once the Mastermind is dead (AC-4)',
        { rings: last.rings.MINDANIM.length });
    expect(last.victims.every((v) => !v || !v.controlled), 'the victims are released', last.victims);
    expect(last.rings.MINDANIMR.length === 1, 'the permanent ring is untouched by the release (AC-5)',
        { rings: last.rings.MINDANIMR.length });
    const cues = await page.evaluate(() => window.__e2eCues.count);
    log(`  overload cue events over the whole burn: ${cues}; sound key ${setup.overloadSound}`);
    expect(!!setup.overloadSound, '[AudioVisual] MasterMindOverloadDeathSound names a sound for SoundHandler to play', setup);
    expect(cues === 1, 'exactly one overload cue (SoundHandler plays MasterMindOverloadDeathSound once per episode, AC-11)', { cues });
    const sounds = await readSoundLog(page);
    const starts = (name) => sounds.filter((entry) => entry.started && entry.name?.toLowerCase() === name.toLowerCase());
    const captures = starts('YuriMindControl');
    const releases = starts('MindCleared');
    expect(captures.length === VICTIMS - forced, 'one YuriMindControl per weapon capture (AC-1)', { captures, forced });
    expect(releases.length === VICTIMS, 'one MindCleared per released victim (AC-5)', { releases });
    const voices = sounds
        .filter((entry) => entry.name?.toLowerCase() === setup.overloadSound?.toLowerCase());
    log(`  overload voice starts: ${JSON.stringify(voices)}`);
    expect(voices.length === 1 && voices[0].started, 'the game starts the overload voice exactly once (AC-11)', voices);
}
