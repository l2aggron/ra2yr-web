// What the PLAYER sees when an enslaved slave is selected: the voice it
// answers with, the cursors the game offers over ground and over an enemy, and
// what a click on either of them does (AC-2, AC-R6).
//
// This is the half of the lockout the economy scenario cannot reach. That one
// orders the slave through `ActionsApi` and watches it not move, which proves
// the SIMULATION discards the order; the complaint the review left was about
// the interface -- a slave that answers with the freed slave's line, or offers
// a Move cursor for an order that is then thrown away. So everything here goes
// through the real mouse: `page.mouse.click` at the click point the game
// computes for the unit, `page.mouse.move` at a calibrated canvas point, and
// the pointer read straight off `Pointer.pointerType`.
//
// The positive controls are what make it a measurement rather than a
// tautology: a free Initiate standing in the same scene is put through the
// same hovers and the same click, and DOES get Move, an attack cursor and a
// queued move.
//
// Retail reference: [SLAV] VoiceSelectEnslaved=SlaveWorkerSelect /
// VoiceSelect=SlaveFreedSelect, IsSelectableCombatant=no;
// SlaveManagerClass::ProcessSlaves 0x6AF6C0 keeps the slave on its own mission
// whatever the player does.
import {
    ObjectType, OrderType, LandType,
    caption, markAction, frameCast, revealCast, castFreeze, spawnOnTile, orFail,
} from '../lib/game.mjs';
import {
    FRAME_PADDINGS, PATCH_REACH, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, readMiner, readSlaves, orderAtTile, readGeneralKeys,
    findOpenCell,
} from '../lib/slaveMiner.mjs';
import { hoverOnTile, hoverOnObject, pointerType } from '../lib/cursor.mjs';
import { PointerType } from '../../src/engine/type/PointerType.ts';

export const description =
    'An enslaved slave, clicked with the real mouse: SlaveWorkerSelect and no order cursor '
    + 'over ground or over an enemy -- while a free unit gets Move and an attack cursor';

// The local player has to be Yuri, which is a saved preference the lobby reads
// before it exists, so the scenario walks the lobby itself.
export const boot = 'menu';

// The map and the start position are pinned (`SCENE_MAP`): the scene is
// surveyed outward from the MCV, so a different spawn is a different scene.
// `E2E_MAP` still wins, for trying the staging somewhere else.
export const map = SCENE_MAP;

const POLL_MS = 250;
/** Budgets in polls: the miner's drive to the patch, and the workforce's arrival. */
const DEPLOY_POLLS = 120;
const WORKFORCE_POLLS = 40;
/** How long a click's consequences are watched before the verdict. */
const ORDER_POLLS = 6;
/**
 * `SoundHandler` throttles selection and order feedback to one line per 250 ms
 * (`lastFeedbackTime`), so two sound-bearing actions closer together than that
 * would silence the second one and the scenario would be measuring the
 * throttle instead of the lockout.
 */
const FEEDBACK_GAP_MS = 400;
/** The pointers that mean "this unit will take an order here". */
const ORDER_POINTERS = [PointerType.Move, PointerType.MoveMini, PointerType.AttackRange,
    PointerType.AttackNoRange, PointerType.AttackMini, PointerType.AttackMove];
const ATTACK_POINTERS = [PointerType.AttackRange, PointerType.AttackNoRange,
    PointerType.AttackMini];

const pointerName = (value) => `${PointerType[value] ?? '?'}(${value})`;

/**
 * Record every sound key the game plays. `SoundHandler` holds the very
 * `Sound` instance `GameScreen` does (`GameScreen.ts:1151`) and calls
 * `this.sound.play(key, channel)`, so a wrapper on the instance sees the
 * selection and order voices -- which is the only place `VoiceSelectEnslaved`
 * is observable at all.
 */
const listenForSounds = (page) => page.evaluate(() => {
    const sound = window.__ra2debug.gameScreen?.sound;
    if (!sound) return { error: 'the game screen exposes no sound system' };
    if (window.__e2eSoundsWrapped) return { ok: true, already: true };
    window.__e2eSounds = [];
    const original = sound.play.bind(sound);
    sound.play = (key, channel) => {
        window.__e2eSounds.push(String(key));
        return original(key, channel);
    };
    window.__e2eSoundsWrapped = true;
    return { ok: true };
});

const takeSounds = (page) => page.evaluate(() => {
    const played = window.__e2eSounds.slice();
    window.__e2eSounds.length = 0;
    return played;
});

/** The voice lines the slave's rules name, so the assertions cite the ini. */
const readSlaveVoices = (page) => page.evaluate((type) => {
    const rules = window.__ra2debug.game.rules.getObject('SLAV', type);
    return {
        selectEnslaved: rules.voiceSelectEnslaved ?? null,
        select: rules.voiceSelect ?? null,
        move: rules.voiceMove ?? null,
        selectable: rules.isSelectableCombatant,
    };
}, ObjectType.Infantry);

const clickPointOf = (page, id) => page.evaluate((unitId) =>
    window.__ra2debug.helpers.getOwnedUnitClickPointById(unitId), id);

const selectedIds = (page) =>
    page.evaluate(() => window.__ra2debug.helpers.getSelectedUnitIds());

/** The ids of every slave the local player owns that a live miner still owns. */
const enslavedIds = (page) => page.evaluate(() => window.__ra2debug.localPlayer
    .getOwnedObjects(true)
    .filter((object) => object.isSpawned && !object.isDestroyed
        && object.isInfantry?.() && object.rules.slaved
        && !!object.slaveOwnerMiner && object.slaveOwnerMiner.isSpawned
        && !object.slaveOwnerMiner.isDestroyed)
    .map((object) => object.id));

/**
 * Click where `hintId` is drawn and report which slave that actually selected.
 *
 * WHICH slave is not the point and cannot be pinned: the workforce is at work
 * and walks, several of them stand a cell apart, and the click point is a
 * moment old by the time the mouse gets there -- the first run of this scenario
 * aimed at 963 and selected 965, and an earlier one aimed at a stale point and
 * selected the refinery behind it. So the click is aimed at a slave and the
 * result is checked to BE one, single-selected; that is exactly the claim
 * SPEC-SLAV-13 makes.
 */
async function clickToSelectSlave(page, hintId) {
    const point = await clickPointOf(page, hintId);
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(FEEDBACK_GAP_MS);
    const selection = await selectedIds(page);
    const slaves = await enslavedIds(page);
    const single = selection.length === 1 && slaves.includes(selection[0]);
    return { point, selection, slaves, single, id: single ? selection[0] : null };
}

/** Every cell any task in this unit's tree is aimed at, with the task names. */
const taskTargets = (page, id) => page.evaluate((unitId) => {
    const unit = window.__ra2debug.game.getObjectById(unitId);
    if (!unit) return null;
    const found = [];
    const walk = (tasks) => {
        for (const task of tasks ?? []) {
            found.push({
                task: task.constructor?.name ?? '?',
                rx: task.targetTile?.rx ?? null,
                ry: task.targetTile?.ry ?? null,
            });
            walk(task.children);
        }
    };
    walk(unit.unitOrderTrait.getTasks());
    return found;
}, id);

/**
 * Click at a page point and watch what it did to `unit`: the tasks it grew and
 * the sounds it played. The sound buffer is taken FIRST so only this click's
 * lines are counted.
 */
async function clickAndWatch(page, { point, unitId, button = 'left' }) {
    await takeSounds(page);
    await page.mouse.click(point.x, point.y, { button });
    const seen = [];
    for (let poll = 0; poll < ORDER_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        for (const task of (await taskTargets(page, unitId)) ?? []) seen.push(task);
    }
    return { tasks: seen, sounds: await takeSounds(page), selection: await selectedIds(page) };
}

/** Whether anything the unit is doing is aimed at the cell that was clicked. */
const aimedAt = (tasks, tile) =>
    tasks.filter((task) => task.rx === tile.rx && task.ry === tile.ry);

/**
 * Take the fight out of the scene: the enemy stops taking damage and the local
 * player's other units stop shooting, except the slaves and the free control.
 *
 * The enemy is a HOVER TARGET, and the question asked of it -- what cursor does
 * the game offer over it -- needs it alive and standing still for the whole
 * run. Measured 2026-09-07: a projectile detonated on it at tick 839
 * (`Warhead.inflictDamage` -> `Game.destroyObject`) and the run died on
 * "Object with id 969 doesn't exist". The unit that must stay armed is the free
 * control one, whose attack cursor is half the positive control -- an
 * `attackTrait` the handler could see disabled would answer the wrong question.
 * The slaves stay armed for the same reason: `AttackOrder.isAllowed` is false
 * for a disabled `attackTrait`, so a disarmed slave gets no attack cursor with
 * the lockout removed, and the "no attack cursor" check could not fail.
 */
const calmTheScene = (page, enemyId, keepArmedId) => page.evaluate(([id, armed]) => {
    const debug = window.__ra2debug;
    const enemy = debug.game.getObjectById(id);
    enemy.healthTrait.inflictDamage = () => {};
    let disarmed = 0;
    for (const unit of debug.localPlayer.getOwnedObjects(true)) {
        if (unit.id === armed || unit.rules.slaved || !unit.attackTrait?.setDisabled) continue;
        unit.attackTrait.setDisabled(true);
        disarmed++;
    }
    return { disarmed };
}, [enemyId, keepArmedId]);

/** Re-point the cast at what exists NOW: the miner morphed, the slaves arrived. */
const refreshCast = (page, enemyId, controlId) => page.evaluate(([id, freeId]) => {
    const debug = window.__ra2debug;
    const me = debug.localPlayer;
    const scene = window.__e2eScene;
    const cast = window.__e2eCast;
    const owned = me.getOwnedObjects(true).filter((object) => object.isSpawned && !object.isDestroyed);
    cast.miner = owned.find((object) => object.name === scene.deployedName
        || object.name === scene.minerName);
    cast.slaves = owned.filter((object) => object.isInfantry?.() && object.rules.slaved);
    cast.enemy = debug.game.getObjectById(id);
    cast.control = debug.game.getObjectById(freeId);
    if (!cast.miner) return { error: 'no miner on the field to frame' };
    if (!cast.slaves.length) return { error: 'no slaves on the field to frame' };
    if (!cast.enemy) return { error: `no enemy object ${id} to frame` };
    if (!cast.control) return { error: `no control object ${freeId} to frame` };
    return {
        miner: [cast.miner.id, cast.miner.name],
        slaves: cast.slaves.map((slave) => slave.id),
        enemy: [cast.enemy.id, cast.enemy.name, cast.enemy.owner.name],
        control: [cast.control.id, cast.control.name],
    };
}, [enemyId, controlId]);

/** How many cells of map there are from `from` in the direction `step`. */
const roomToward = (page, from, step, reach = 24) => page.evaluate(([origin, dir, max]) => {
    const map = window.__ra2debug.game.map;
    let room = 0;
    for (let i = 1; i <= max; i++) {
        const tile = map.tiles.getByMapCoords(origin.rx + dir.x * i, origin.ry + dir.y * i);
        if (!tile || !map.isWithinBounds(tile)) break;
        room = i;
    }
    return room;
}, [from, step, reach]);

export async function run({ page, config, expect, table, section, log }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });

    section('staging a Yuri base with one deployed miner');
    const general = await readGeneralKeys(page);
    const { scene, staged, restock } = await stageYuriScene(page, { expect, log });
    const at = (along, across) => ({
        rx: scene.home.rx + scene.axis.x * along + scene.perp.x * across,
        ry: scene.home.ry + scene.axis.y * along + scene.perp.y * across,
    });

    // The miner is sent to the near patch and left to deploy: the workforce
    // only exists once it has.
    await orderAtTile(page, [staged.report.miner[0]], OrderType.Gather, scene.cellsA[0]);
    let miner = null;
    for (let poll = 0; poll < DEPLOY_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        await restock();
        miner = await readMiner(page);
        if (miner.deployed) break;
    }
    expect(miner.deployed, 'the miner deployed at the near patch', miner);
    expect(ringDistance(miner, scene.centreA) <= PATCH_REACH,
        'and it is standing beside the patch, where its slaves will work',
        { at: { rx: miner.rx, ry: miner.ry }, patchA: scene.centreA });

    let workforce = [];
    for (let poll = 0; poll < WORKFORCE_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        await restock();
        workforce = await readSlaves(page);
        if (workforce.length && workforce.every((slave) => slave.enslaved)) break;
    }
    table('  the workforce', workforce, ['id', 'rx', 'ry', 'enslaved', 'status', 'empty']);
    expect(workforce.length > 0 && workforce.every((slave) => slave.enslaved),
        'the miner has taken on an enslaved workforce', { slaves: workforce.length });

    // The cast for the cursor work sits to ONE side of the base, and which side
    // matters: a start location near a map edge cannot be centred on (frameCast
    // reports the clamp), and a cast laid out toward that edge is then partly
    // off screen at any zoom -- measured 2026-09-07, the -perp side of a start
    // at 65,20 put the enemy on row 13 and `visible` was false at every padding
    // down to 0.35. So the side with more map behind it is the one used.
    const room = {
        plus: await roomToward(page, scene.home, scene.perp),
        minus: await roomToward(page, scene.home, { x: -scene.perp.x, y: -scene.perp.y }),
    };
    const side = room.plus >= room.minus ? 1 : -1;
    log(`  room across the base: +perp ${room.plus} tiles, -perp ${room.minus}`
        + ` -- the cursor work goes on the ${side > 0 ? '+' : '-'} side`);
    const off = (along, across) => at(along, across * side);
    const clearLand = [LandType.Clear, LandType.Road, LandType.Rough];
    const groundCell = orFail(await findOpenCell(page,
        [off(0, -6), off(1, -6), off(-1, -6), off(0, -7), off(2, -6), off(-2, -6), off(0, -8)],
        clearLand), 'find a bare ground cell');
    const enemyCell = orFail(await findOpenCell(page,
        [off(3, -7), off(4, -7), off(3, -8), off(2, -8), off(4, -6), off(5, -7)],
        clearLand), 'find a cell for the enemy');
    const controlCell = orFail(await findOpenCell(page,
        [off(-4, -5), off(-5, -5), off(-4, -6), off(-3, -6), off(-5, -4), off(-4, -4)],
        clearLand), 'find a cell for the free control unit');
    // The house matters, not just the hostility: `Game.updateDefeatedPlayers`
    // runs on every tick (SPEC-END-1), marks any player with no assets defeated
    // and calls `removeAllPlayerAssets` on it -- so a unit handed to an empty
    // AI house is deleted by the end of that tick. The first run of this scenario
    // lost its enemy that way between the ground hover and the enemy hover
    // ("Object with id 968 doesn't exist"). So the enemy is given to the live
    // hostile house with the most assets.
    const enemy = orFail(await page.evaluate(([rx, ry, type]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const houses = game.playerList.getCombatants()
            .filter((player) => player !== debug.localPlayer && !player.isObserver
                && !player.defeated && !game.alliances.areAllied(player, debug.localPlayer))
            .map((player) => ({ player, assets: player.getOwnedObjects(true).length }))
            .sort((a, b) => b.assets - a.assets);
        if (!houses.length || !houses[0].assets) {
            return {
                error: 'no hostile house with assets of its own: '
                    + JSON.stringify(game.playerList.getCombatants().map((player) => ({
                        name: player.name, defeated: !!player.defeated,
                        observer: !!player.isObserver,
                        assets: player.getOwnedObjects(true).length,
                    }))),
            };
        }
        const house = houses[0].player;
        const unit = game.createUnitForPlayer(game.rules.getObject('E1', type), house);
        try {
            game.spawnObject(unit, game.map.tiles.getByMapCoords(rx, ry));
        } catch (error) {
            return { error: `could not spawn the enemy E1: ${error}` };
        }
        return {
            id: unit.id, name: unit.name, house: house.name,
            houses: houses.map((row) => `${row.player.name}:${row.assets}`),
        };
    }, [enemyCell.rx, enemyCell.ry, ObjectType.Infantry]), 'spawn the enemy Initiate');
    // The free unit of the positive control is spawned rather than borrowed
    // from the surveyors: those stand at the two patches, six tiles either way
    // along the axis, and a cast that wide does not fit beside a map edge.
    const control = orFail(await spawnOnTile(page, 'INIT', ObjectType.Infantry, controlCell),
        'spawn the free control unit');
    log(`  bare ground at ${groundCell.rx},${groundCell.ry};`
        + ` enemy ${enemy.name} #${enemy.id} (${enemy.house}) at ${enemyCell.rx},${enemyCell.ry};`
        + ` free ${control.name} #${control.id} at ${controlCell.rx},${controlCell.ry}`);
    log(`  hostile houses by assets: [${enemy.houses.join(', ')}]`);

    const cast = orFail(await refreshCast(page, enemy.id, control.id),
        'point the cast at the live objects');
    log(`  cast ${JSON.stringify(cast)}`);
    // The enemy is a hover target, not a combatant: frozen, it cannot wander
    // out from under the cursor or start a firefight that fills the sound log.
    await castFreeze(page, 'enemy');
    const calm = await calmTheScene(page, enemy.id, control.id);
    log(`  the enemy takes no damage; ${calm.disarmed} of the player's own units disarmed`
        + ` (all but the slaves and the free ${control.name} #${control.id})`);

    section('framing');
    // Only the actors the cursor work touches are framed. The base buildings
    // and the two surveyors are on the map but nothing here asserts on them,
    // and including them widens the box past what a map corner allows.
    const FRAMED = ['miner', 'slaves', 'enemy', 'control'];
    const revealed = await revealCast(page, FRAMED, { extraTiles: [groundCell] });
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, FRAMED, { padding, extraTiles: [groundCell] });
        framed.padding = padding;
        if (framed.visible) break;
    }
    log(`  framed at padding ${framed.padding}: ${JSON.stringify(framed)}`);
    expect(revealed.clear, 'every actor and the ground cell are out of the shroud', revealed);
    expect(framed.visible, 'and every one of them is on screen', framed);

    await markAction(page, {
        caption: 'An enslaved slave under the real mouse\nselect it, hover, click -- and the same with a free unit',
    });

    orFail(await listenForSounds(page), 'wrap the sound system');
    const voices = await readSlaveVoices(page);
    log(`  [SLAV] VoiceSelectEnslaved=${voices.selectEnslaved} VoiceSelect=${voices.select}`
        + ` VoiceMove=${voices.move} IsSelectableCombatant=${voices.selectable}`);
    expect(!!voices.selectEnslaved && !!voices.select
        && voices.selectEnslaved !== voices.select,
        'the rules give the slave two different select lines to tell apart', voices);

    // ---------------------------------------------- selected with a real click
    await caption(page, 'AC-R6: an enslaved slave, selected with a real click\nit answers with VoiceSelectEnslaved');
    await takeSounds(page);
    const picked = await clickToSelectSlave(page, workforce[0].id);
    let subjectId = picked.id;
    const afterSelect = { selection: picked.selection, sounds: await takeSounds(page) };
    section('an enslaved slave is selectable, and answers as a slave (AC-2, AC-R6)');
    log(`  clicked ${JSON.stringify(picked.point)} (aimed at slave ${workforce[0].id}):`
        + ` selection ${JSON.stringify(picked.selection)},`
        + ` sounds ${JSON.stringify(afterSelect.sounds)}`);
    expect(picked.single,
        'the click selected exactly one unit and it is an enslaved slave',
        { selection: picked.selection, enslaved: picked.slaves });
    expect(afterSelect.sounds.includes(voices.selectEnslaved),
        `it answered with ${voices.selectEnslaved} (VoiceSelectEnslaved)`,
        { sounds: afterSelect.sounds, wanted: voices.selectEnslaved });
    expect(!afterSelect.sounds.includes(voices.select),
        `and never with ${voices.select}, which is the FREED slave's line`,
        { sounds: afterSelect.sounds, forbidden: voices.select });

    // --------------------------------------------------- the cursors it offers
    await caption(page, 'AC-R6: hovering open ground with the slave selected\nno Move cursor is offered');
    const overGround = await hoverOnTile(page, groundCell);
    const groundPointer = await pointerType(page);
    log(`  cursor at ${JSON.stringify(overGround.point)} holds`
        + ` ${overGround.tile.rx},${overGround.tile.ry}`
        + ` (object ${JSON.stringify(overGround.object)}): pointer ${pointerName(groundPointer)}`);
    expect(overGround.onTarget && !overGround.object,
        'the cursor really is on the bare ground cell', overGround);

    await page.waitForTimeout(FEEDBACK_GAP_MS);
    await caption(page, 'AC-R6: hovering an enemy Initiate with the slave selected\nno attack cursor is offered');
    const enemyAlive = await page.evaluate((id) => {
        const world = window.__ra2debug.game.getWorld();
        if (!world.hasObjectId(id)) return { alive: false };
        const unit = window.__ra2debug.game.getObjectById(id);
        return {
            alive: unit.isSpawned && !unit.isDestroyed,
            house: unit.owner.name, defeated: !!unit.owner.defeated,
        };
    }, enemy.id);
    expect(enemyAlive.alive, 'the enemy is still on the field to be hovered', enemyAlive);
    const overEnemy = await hoverOnObject(page, enemy.id);
    const enemyPointer = await pointerType(page);
    log(`  cursor at ${JSON.stringify(overEnemy.point)} holds`
        + ` ${overEnemy.tile.rx},${overEnemy.tile.ry}`
        + ` (object ${JSON.stringify(overEnemy.object)}): pointer ${pointerName(enemyPointer)}`);
    expect(overEnemy.found, 'the cursor really is on the enemy Initiate', overEnemy);

    section('an enslaved slave is offered no order cursor (AC-R6)');
    const subjectArmed = await page.evaluate((id) => {
        const attack = window.__ra2debug.game.getObjectById(id).attackTrait;
        return { hasAttack: !!attack, disabled: attack ? attack.isDisabled() : null };
    }, subjectId);
    expect(subjectArmed.hasAttack && subjectArmed.disabled === false,
        'the slave is armed, so only the lockout can withhold the attack cursor', subjectArmed);
    expect(!ORDER_POINTERS.includes(groundPointer),
        'over open ground the pointer is not Move',
        { pointer: pointerName(groundPointer),
          forbidden: ORDER_POINTERS.map(pointerName) });
    expect(!ORDER_POINTERS.includes(enemyPointer),
        'over an enemy the pointer is not an attack cursor',
        { pointer: pointerName(enemyPointer),
          forbidden: ORDER_POINTERS.map(pointerName) });

    // ------------------------------------------------- clicking an order at it
    await caption(page, 'AC-2, AC-R6: clicking ground and enemy with the slave selected\nnothing is queued, nothing is said');
    const gestures = [];
    for (const [what, point, button] of [
        ['ground, left', overGround.point, 'left'],
        ['ground, right', overGround.point, 'right'],
        ['enemy, left', overEnemy.point, 'left'],
        ['enemy, right', overEnemy.point, 'right'],
    ]) {
        // Every gesture starts from the slave selected, and the click point is
        // recomputed each time: a slave is at work and walks, and a right click
        // with RightClickMove off deselects (WorldInteraction.handleMouseDown).
        // The first run of this scenario re-clicked a STALE point, selected the
        // refinery standing next to it and measured the MINER taking orders --
        // SlaveMinerMove and SlaveMinerAttackCommand in the sound log. Hence
        // the selection is asserted, not assumed.
        const armed = await clickToSelectSlave(page, subjectId);
        if (armed.id) subjectId = armed.id;
        const target = what.startsWith('ground') ? overGround.tile : overEnemy.tile;
        const result = await clickAndWatch(page, { point, unitId: subjectId, button });
        gestures.push({
            what,
            slave: subjectId,
            armed: armed.single,
            after: result.selection.includes(subjectId),
            aimed: aimedAt(result.tasks, target).length,
            tasks: [...new Set(result.tasks.map((task) => task.task))].join(' '),
            sounds: [...new Set(result.sounds)].join(' ') || '-',
        });
        await page.waitForTimeout(FEEDBACK_GAP_MS);
    }
    table('  what each click did to the slave', gestures,
        ['what', 'slave', 'armed', 'after', 'aimed', 'tasks', 'sounds']);
    section('and it takes no order from either button (AC-2, AC-R6)');
    expect(gestures.every((row) => row.armed),
        'every gesture was made with exactly one enslaved slave selected',
        gestures.map((row) => ({ what: row.what, slave: row.slave, armed: row.armed })));
    expect(gestures.every((row) => row.aimed === 0),
        'no task of the slave was ever aimed at the cell that was clicked',
        gestures.map((row) => ({ what: row.what, aimed: row.aimed, tasks: row.tasks })));
    const freedVoices = gestures.filter((row) => /SlaveFreed/i.test(row.sounds));
    expect(freedVoices.length === 0,
        'and it never played a SlaveFreed* line for any of them',
        { offenders: freedVoices, forbidden: voices.select });
    // Nothing acknowledged the order either: an order feedback voice in the log
    // means SOMETHING took the click, which is the defect this scenario is for.
    const acknowledged = gestures.filter((row) => /Move|Attack|Command/i.test(row.sounds));
    expect(acknowledged.length === 0,
        'and no unit acknowledged any of the four clicks with an order voice',
        { offenders: acknowledged });

    // ----------------------------------------------------- the positive control
    await caption(page, 'AC-3 control: the same hovers and the same click\nwith a FREE unit selected');
    await takeSounds(page);
    const controlPoint = await clickPointOf(page, control.id);
    await page.mouse.click(controlPoint.x, controlPoint.y);
    await page.waitForTimeout(FEEDBACK_GAP_MS);
    const controlSelection = await selectedIds(page);
    expect(controlSelection.includes(control.id),
        'the free Initiate is selected',
        { selection: controlSelection, control: control.id });

    await hoverOnTile(page, groundCell);
    const controlGroundPointer = await pointerType(page);
    await page.waitForTimeout(FEEDBACK_GAP_MS);
    await hoverOnObject(page, enemy.id);
    const controlEnemyPointer = await pointerType(page);
    const controlClick = await clickAndWatch(page,
        { point: overGround.point, unitId: control.id, button: 'left' });
    section('the same scene with a FREE unit selected does offer the orders');
    log(`  free unit: over ground ${pointerName(controlGroundPointer)},`
        + ` over the enemy ${pointerName(controlEnemyPointer)};`
        + ` sounds ${JSON.stringify([...new Set(controlClick.sounds)])}`);
    expect(controlGroundPointer === PointerType.Move,
        'over the same ground cell the free unit gets Move',
        { pointer: pointerName(controlGroundPointer), wanted: pointerName(PointerType.Move) });
    expect(ATTACK_POINTERS.includes(controlEnemyPointer),
        'and over the same enemy it gets an attack cursor',
        { pointer: pointerName(controlEnemyPointer),
          wanted: ATTACK_POINTERS.map(pointerName) });
    expect(aimedAt(controlClick.tasks, overGround.tile).length > 0,
        'and the same click really does queue it a move at that cell',
        { aimed: aimedAt(controlClick.tasks, overGround.tile),
          tasks: [...new Set(controlClick.tasks.map((task) => task.task))] });

    await caption(page, 'Done: the slave answered, and took nothing\nthe free unit took the order at the same cell');
    await page.waitForTimeout(2000);
}
