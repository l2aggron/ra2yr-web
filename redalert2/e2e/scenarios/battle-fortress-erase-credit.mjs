// A Chrono Legionnaire riding a Battle Fortress, in one boot: what an erase
// pays, who the engine records as the killer, what a player sees on the
// chevrons afterwards, and the muzzle flash an Initiate's weapon borrows.
//
// Retail reference:
// - TemporalClass::Update @0x71A760 ends an erase in TWO steps.  First
//   `Veterancy.Add(ownCost, TargetType->GetCost)` on the ERASER -- the raw
//   cost, no open-topped test -- so the passenger is promoted by what it
//   erases.  Then RegisterDestruction, whose open-topped arm moves the kill
//   credit to the Transporter, so the Fortress takes the kill.
// - TechnoClass::RegisterDestruction @0x702D40: the open-topped branch is the
//   first arm of the else-if chain, and the score is the victim's cost
//   multiplied by (its veteran level + 1).
// - TechnoClass::Fire @0x6FDD50 falls back to a weapon's `OpenToppedAnim` for
//   the muzzle flash when the weapon brought no `Anim` of its own -- which is
//   why [PsychicJab] carries OpenToppedAnim=GUNFIRE.
//
// Spec: kflow/specs/open-topped.md SPEC-OT-16 (the eraser keeps its own
// experience) and SPEC-OT-18 (the transport takes the kill credit).
//
// Two traps this scenario is designed around, both of which would otherwise
// leave it green against a reverted sim:
//
//  1. [YURI] is the WRONG actor for the muzzle-flash leg.  PsychicJab is the
//     INITIATE's primary ([INIT]).  A Yuri clone has DeployFire=yes, so
//     `OpenToppedTrait.gunnerWeaponOf` hands it PsiWave, which carries
//     Anim=RING1 -- and the OpenToppedAnim branch in Projectile.ts is gated on
//     an EMPTY anim list, so a Yuri clone can never reach it.  Phase 3 uses
//     [INIT].
//  2. [20mmRapid], the Fortress's OWN gun, also carries Anim=GUNFIRE.  Merely
//     observing "a GUNFIRE flash appeared at the Fortress" stays green with the
//     Projectile branch reverted.  Every phase therefore also asserts that the
//     transport's own gun fired EXACTLY zero times in the window, and the stage
//     geometry is what makes that assertion honest rather than lucky.
//
// The geometry is load-bearing and is measured, never assumed:
//   * with only the Legionnaire aboard, the Fortress's [20mmRapid] Range=5.5
//     clamps to min(5.5, NeutronRifle 5) = 5 (`Weapon.get range`), the gunner
//     reaches 5 + OpenToppedRangeBonus 2 = 7, and OpenToppedWarpDistance 7
//     releases the link past 7.  Victims at 6.0 tiles leave ~1 tile of margin
//     on each side.
//   * with the Initiate aboard, the clamp is min(5.5, PsychicJab 4.5) = 4.5 and
//     the gunner reaches 6.5, so a target at 5.8 tiles is reachable only by the
//     gunner.
// `foundationAllowance` is 0 for non-buildings, so unit-to-unit range is pure
// centre-to-centre.  A distance outside its window fails as "the stage is
// wrong", legibly, and not as a behaviour failure.
import {
    ObjectType, OrderType, EventType,
    spawnCast, castAttack, castSelect, castFreeze, castStop, orderUnits,
    sample, markAction, caption, captionOff, revealCast, frameCast,
} from '../lib/game.mjs';

export const description =
    'A Chrono Legionnaire erasing from inside a Battle Fortress: the passenger is '
  + 'promoted and the Fortress takes the kill; an Initiate aboard fires GUNFIRE';

/** Sampling period. One erase takes ~3 s of wall time at speed 6. */
const POLL_MS = 250;
/** How long one erase gets before its phase gives up (25 s at POLL_MS). */
const ERASE_POLLS = 100;
/** How long an ordered boarding gets before the scripted load takes over. */
const BOARD_POLLS = 80;
/** How long the deploy gets to put the passenger back on the map. */
const UNLOAD_POLLS = 60;
/** Phase 3's firing window: ~8 s of wall time. */
const FIRE_POLLS = 32;
/** How long a promoted chevron gets to reach the renderable. */
const CHEVRON_POLLS = 16;

/** One tile, in the lepton units `position.worldPosition` is measured in. */
const LEPTONS_PER_TILE = 256;
/**
 * How far from the Fortress a muzzle flash may be drawn.
 *
 * Two tiles, not the one the flashes measure (255.5 leptons): that measurement
 * is `BFRT.primaryFireFlh`, which is ART, while the criterion is POSITION -- a
 * one-tile bound would go red on an unrelated touch to the muzzle offset and
 * report the wrong thing.  The assertion that carries the meaning is the one
 * below it: every flash is nearer the Fortress than it is to the target 5.8
 * tiles away, which is what "at the Fortress, not at the target" means and has
 * tiles of margin.
 */
const FLASH_LIMIT_LEPTONS = 2 * LEPTONS_PER_TILE;

// The stage windows, in tiles, centre to centre.  Both are asserted before a
// shot is fired; see the geometry note in the header.
const RIDDEN_WINDOW = { min: 5.5, max: 6.5 };
const PLINK_WINDOW = { min: 5.5, max: 6.3 };

// ---------------------------------------------------------------- page probes

/** The tile `spawnCast` measures its offsets from -- the MCV. */
const castAnchor = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

/** Centre-to-centre distance between two cast members, in tiles. */
const castDistance = (page, fromKey, toKey) => page.evaluate(([a, b]) => {
    const centre = (object) => {
        const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
        return {
            x: object.tile.rx + foundation.width / 2 - 0.5,
            y: object.tile.ry + foundation.height / 2 - 0.5,
        };
    };
    const from = centre(window.__e2eCast[a]);
    const to = centre(window.__e2eCast[b]);
    return Number(Math.hypot(from.x - to.x, from.y - to.y).toFixed(3));
}, [fromKey, toKey]);

/** A cast member's world position, in the leptons a transient anim is placed in. */
const worldPositionOf = (page, key) => page.evaluate((name) => {
    const position = window.__e2eCast[name].position.worldPosition;
    return { x: position.x, y: position.y, z: position.z };
}, key);

/**
 * Undo `castFreeze` for one member: the enemy props stay frozen for the whole
 * run, but the Initiate is parked until phase 3 and then has to walk aboard.
 * `castFreeze` has no inverse in `lib/game.mjs`, and the lib is not this task's
 * to extend, so the two `setDisabled(false)` calls live here.
 */
const castThaw = (page, who) => page.evaluate((key) => {
    const member = window.__e2eCast[key];
    for (const unit of Array.isArray(member) ? member : [member]) {
        unit.moveTrait?.setDisabled(false);
        unit.attackTrait?.setDisabled(false);
    }
    return true;
}, who);

/**
 * Pin the Fortress to its tile without touching its attack trait.
 *
 * The gunners refuse to fire while `transport.attackTrait.isDisabled()`
 * (`OpenToppedTrait.onTick`'s `canFire`), so `castFreeze` cannot be used here.
 * A Fortress that drove toward its victim would silently invalidate the whole
 * geometry the range assertions rest on, so its MoveTrait is disabled -- and
 * the scenario asserts the tile never changed anyway.
 */
const pinInPlace = (page, who) => page.evaluate((key) => {
    const unit = window.__e2eCast[key];
    unit.unitOrderTrait.cancelAllTasks();
    unit.moveTrait?.setDisabled(true);
    return { tile: `${unit.tile.rx},${unit.tile.ry}`, moveDisabled: !!unit.moveTrait?.isDisabled() };
}, who);

/** The rules numbers this scenario's arithmetic depends on, read out of the match. */
const stageRules = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const combat = window.__ra2debug.game.rules.combatDamage;
    const general = window.__ra2debug.game.rules.general;
    const weapon = (unit) => ({
        name: unit.primaryWeapon.rules.name,
        range: unit.primaryWeapon.rules.range,
        rof: unit.primaryWeapon.rules.rof,
        damage: unit.primaryWeapon.rules.damage,
        anim: [...(unit.primaryWeapon.rules.anim ?? [])].join('|') || '-',
        openToppedAnim: unit.primaryWeapon.rules.openToppedAnim || '-',
    });
    return {
        openToppedRangeBonus: combat.openToppedRangeBonus,
        openToppedWarpDistance: combat.openToppedWarpDistance,
        openToppedDamageMultiplier: combat.openToppedDamageMultiplier,
        veteranRatio: general.veteranRatio,
        veteranCap: general.veteranCap,
        fortress: weapon(cast.fortress),
        legionnaire: weapon(cast.legionnaire),
        initiate: weapon(cast.initiate),
        costs: {
            fortress: cast.fortress.rules.cost,
            legionnaire: cast.legionnaire.rules.cost,
            ridden1: cast.ridden1.rules.cost,
            footVictim: cast.footVictim.rules.cost,
        },
    };
});

/** What `Weapon.get range` currently answers for the transport's own gun. */
const transportState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const fortress = cast.fortress;
    const openTopped = fortress.openToppedTrait;
    return {
        tick: window.__ra2debug.game.currentTick,
        tile: `${fortress.tile.rx},${fortress.tile.ry}`,
        passengers: fortress.transportTrait.units.map((unit) => `${unit.name}#${unit.id}`).join(' ') || '-',
        passengerCount: fortress.transportTrait.units.length,
        ownWeapon: fortress.primaryWeapon.rules.name,
        ownRange: fortress.primaryWeapon.range,
        ownRawRange: fortress.primaryWeapon.rules.range,
        shortestPassengerRange: openTopped?.getShortestPassengerRange(fortress) ?? null,
        gunners: (openTopped?.getGunners() ?? []).map((gunner) =>
            `${gunner.weapon.rules.name}@${gunner.weapon.range}`).join(' ') || '-',
    };
});

/** The veterancy tally of one cast member, as the trait itself holds it. */
const scoreOf = (page, key) => page.evaluate((name) => {
    const unit = window.__e2eCast[name];
    const trait = unit.veteranTrait;
    return {
        id: unit.id,
        name: unit.name,
        xp: trait.xp,
        threshold: trait.promotionThresh,
        level: unit.veteranLevel,
    };
}, key);

/**
 * Put a member's experience just under its promotion threshold.
 *
 * `VeteranTrait.setRelativeXP` is the trait's own staging entry point and it
 * ADDS (it calls `gainXP`), so the fraction is computed against what the member
 * already earned in phase 1 rather than assumed to be zero -- the ridden
 * Legionnaire arrives here carrying a full victim's cost.  The caller asserts
 * `veteranLevel === 0` afterwards, which is what keeps the staging from being
 * read as manufacturing the promotion.
 */
const stageToFraction = (page, key, fraction) => page.evaluate(([name, target]) => {
    const unit = window.__e2eCast[name];
    const trait = unit.veteranTrait;
    const before = trait.xp;
    const wanted = Math.floor(target * trait.promotionThresh);
    const delta = wanted - before;
    if (delta > 0) {
        trait.setRelativeXP(delta / trait.promotionThresh);
    }
    return {
        id: unit.id, name: unit.name, before, wanted, added: trait.xp - before,
        xp: trait.xp, threshold: trait.promotionThresh, level: unit.veteranLevel,
    };
}, [key, fraction]);

/** What the renderable draws for a member: the chevron a player actually sees. */
const chevronOf = (page, key) => page.evaluate((name) => {
    const unit = window.__e2eCast[name];
    const renderable = window.__ra2debug.renderableManager.getRenderableByGameObject(unit);
    const pip = renderable?.pipOverlay;
    return {
        id: unit.id,
        name: unit.name,
        spawned: !!unit.isSpawned,
        level: unit.veteranLevel,
        hasRenderable: !!renderable,
        hasPipOverlay: !!pip,
        chevron: !!pip?.veteranIndicator,
        drawnLevel: pip?.lastVeteranLevel ?? null,
    };
}, key);

/**
 * Hold a target at full health from inside the page, on every rendered frame.
 *
 * Phase 3 fires four PsychicJab shots a second at a 400 hit-point Rhino, which
 * dies in about four seconds -- and a death would promote the Initiate and end
 * the very firing window being counted.  `setHitPoints` restores without
 * raising NotifyDamage or NotifyHealthChange, so nothing else in the sim
 * reacts.  (The idiom is `yuri-power-garrison`'s `keepAlive`.)
 */
const keepAlive = (page, key) => page.evaluate((name) => {
    const target = window.__e2eCast[name];
    const tag = {};
    window.__e2eKeepAlive = tag;
    const step = () => {
        if (window.__e2eKeepAlive !== tag) return;
        if (!target.isDestroyed) {
            target.healthTrait.setHitPoints(target.healthTrait.maxHitPoints);
        }
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, key);

const stopKeepAlive = (page) => page.evaluate(() => {
    window.__e2eKeepAlive = undefined;
    return true;
});

/**
 * Install every spy before the first shot and keep the rows on the page.
 *
 * A kill credit exists for exactly one tick -- it is an argument to
 * `World.destroyObject`, never a field anything keeps -- so it has to be read
 * out of the engine's own credit structure at the instant of the kill.  The
 * same goes for a promotion and for a muzzle flash: a poll would have to be
 * lucky, a spy cannot miss it.
 *
 * `createTransientAnim` is wrapped rather than subscribed to, because there is
 * no event for it: `Projectile`'s renderable calls the manager directly.  The
 * position is read AFTER the callback has run, which is where the caller sets
 * it.
 */
const installSpies = (page) => page.evaluate((types) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const manager = debug.renderableManager;
    if (window.__e2eSpy) throw new Error('a spy is already installed');
    const spy = { destroys: [], promotes: [], fires: [], anims: [], off: [] };
    const named = (object) => (object ? `${object.name}#${object.id}` : null);
    spy.off.push(game.events.subscribe(types.destroy, (event) => {
        const info = event.attackerInfo;
        spy.destroys.push({
            tick: game.currentTick,
            victim: event.target?.id ?? null,
            victimName: event.target?.name ?? null,
            victimLevel: event.target?.veteranLevel ?? null,
            killerObj: info?.obj?.id ?? null,
            killerObjName: named(info?.obj),
            killerPlayer: info?.player?.name ?? null,
            weapon: info?.weapon?.rules?.name ?? null,
        });
    }));
    spy.off.push(game.events.subscribe(types.promote, (event) => {
        spy.promotes.push({
            tick: game.currentTick,
            id: event.target?.id ?? null,
            name: event.target?.name ?? null,
            level: event.target?.veteranLevel ?? null,
        });
    }));
    spy.off.push(game.events.subscribe(types.fire, (event) => {
        spy.fires.push({
            tick: game.currentTick,
            weapon: event.weapon?.rules?.name ?? null,
            shooter: event.gameObject?.id ?? null,
            shooterName: named(event.gameObject),
        });
    }));
    const original = manager.createTransientAnim;
    spy.off.push(() => { manager.createTransientAnim = original; });
    manager.createTransientAnim = function wrapped(name, callback) {
        const renderable = original.call(this, name, callback);
        const position = renderable?.getPosition?.();
        spy.anims.push({
            tick: game.currentTick,
            name,
            x: position?.x ?? null,
            y: position?.y ?? null,
            z: position?.z ?? null,
        });
        return renderable;
    };
    window.__e2eSpy = spy;
    return true;
}, { destroy: EventType.ObjectDestroy, promote: EventType.UnitPromote, fire: EventType.WeaponFire });

/** Everything the spies have seen so far, plus the Fortress's world position. */
const spyState = (page) => page.evaluate(() => {
    const spy = window.__e2eSpy;
    const fortress = window.__e2eCast.fortress;
    const position = fortress.position.worldPosition;
    return {
        destroys: spy.destroys,
        promotes: spy.promotes,
        fires: spy.fires,
        anims: spy.anims,
        fortress: { x: position.x, y: position.y, z: position.z },
    };
});

const disposeSpies = (page) => page.evaluate(() => {
    const spy = window.__e2eSpy;
    if (!spy) return 0;
    for (const off of spy.off) {
        if (typeof off === 'function') off();
        else off?.dispose?.();
    }
    const seen = spy.destroys.length + spy.promotes.length + spy.fires.length + spy.anims.length;
    window.__e2eSpy = undefined;
    return seen;
});

/** Mark the tick a phase begins at, so the spy rows can be sliced by phase. */
const markPhase = (page) => page.evaluate(() => {
    window.__e2ePhaseMark = window.__ra2debug.game.currentTick;
    return window.__e2ePhaseMark;
});

/** The sim tick right now, for slicing spy rows at a boundary of the scenario's own. */
const currentTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

/** One sample of an erase phase: who is dying, and what everyone has scored. */
const erasePhaseProbe = (victimKey) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const health = (unit) => (unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints());
    const ridden = cast[victimKey];
    const foot = cast.footVictim;
    const gunners = cast.fortress.openToppedTrait?.getGunners() ?? [];
    return {
        tick: debug.game.currentTick,
        riddenHp: health(ridden),
        riddenDead: !!ridden.isDestroyed,
        riddenWarped: !!ridden.warpedOutTrait?.isActive(),
        footHp: health(foot),
        footDead: !!foot.isDestroyed,
        clegXp: cast.legionnaire.veteranTrait.xp,
        clegLevel: cast.legionnaire.veteranLevel,
        fortXp: cast.fortress.veteranTrait.xp,
        fortLevel: cast.fortress.veteranLevel,
        footClegXp: cast.footCleg.veteranTrait.xp,
        fortTile: `${cast.fortress.tile.rx},${cast.fortress.tile.ry}`,
        gunnerTarget: gunners[0]?.target ? `${gunners[0].target.name}#${gunners[0].target.id}` : '-',
        link: cast.legionnaire.temporalTrait?.getTarget()?.id ?? '-',
    };
};

/** One sample of the muzzle-flash phase, counted from the phase mark. */
const firePhaseProbe = () => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const spy = window.__e2eSpy;
    const since = window.__e2ePhaseMark;
    const fires = spy.fires.filter((row) => row.tick >= since);
    const anims = spy.anims.filter((row) => row.tick >= since);
    return {
        tick: debug.game.currentTick,
        passengers: cast.fortress.transportTrait.units.length,
        plinkHp: cast.plink.isDestroyed ? 0 : cast.plink.healthTrait.getHitPoints(),
        jab: fires.filter((row) => row.weapon === 'PsychicJab').length,
        rapid: fires.filter((row) => row.weapon === '20mmRapid').length,
        gunfire: anims.filter((row) => row.name === 'GUNFIRE').length,
        anims: anims.length,
    };
};

// ------------------------------------------------------------------- boarding

/**
 * Walk a passenger into the transport, and say which route got it there.
 *
 * Boarding is SETUP, not a criterion: it must not be able to fail the run.  The
 * ordered route is tried first because it is the one a player uses; when the
 * pathing does not deliver inside a generous budget, the scripted load
 * reproduces `EnterTransportTask`'s EnterTransport state exactly
 * (`src/game/gameobject/task/EnterTransportTask.ts`: limbo with
 * `inTransport: true`, dispatch EnterTransportEvent + EnterObjectEvent, push
 * onto `transportTrait.units`).  Which route ran is logged.
 * `kflow/tasks/BACKLOG/yr-battle-bunker-entry-flake` is the same shape of
 * flake, and it cost another task a whole run.
 */
async function boardTransport(page, passengerKey, transportKey, log) {
    const state = await page.evaluate(([p, t]) => {
        const cast = window.__e2eCast;
        return {
            passenger: cast[p].id,
            transport: cast[t].id,
            aboard: cast[t].transportTrait.units.length,
            already: cast[t].transportTrait.units.includes(cast[p]),
        };
    }, [passengerKey, transportKey]);
    if (state.already) {
        log(`  ${passengerKey} is already aboard ${transportKey}`);
        return { route: 'already', polls: 0 };
    }
    await orderUnits(page, [state.passenger], OrderType.EnterTransport, state.transport);
    for (let poll = 0; poll < BOARD_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const aboard = await page.evaluate((t) =>
            window.__e2eCast[t].transportTrait.units.length, transportKey);
        if (aboard > state.aboard) {
            log(`  ${passengerKey} boarded ${transportKey} by ORDER after ${poll + 1} polls `
                + `(${((poll + 1) * POLL_MS) / 1000}s)`);
            return { route: 'order', polls: poll + 1 };
        }
    }
    const scripted = await page.evaluate(([p, t, enterTransport, enterObject]) => {
        const game = window.__ra2debug.game;
        const cast = window.__e2eCast;
        const unit = cast[p];
        const transport = cast[t];
        unit.unitOrderTrait.cancelAllTasks();
        const controlGroup = game.getUnitSelection().getOrCreateSelectionModel(unit).getControlGroupNumber();
        game.limboObject(unit, { selected: false, controlGroup, inTransport: true });
        // The event classes do not exist on this side of the bridge, and
        // GameEventBus keys purely off `event.type`, so the two shapes
        // EnterTransportEvent(target) and EnterObjectEvent(target, source) are
        // reproduced literally.
        game.events.dispatch({ type: enterTransport, target: transport });
        game.events.dispatch({ type: enterObject, target: transport, source: unit });
        transport.transportTrait.units.push(unit);
        return { aboard: transport.transportTrait.units.length, limboed: !unit.isSpawned };
    }, [passengerKey, transportKey, EventType.EnterTransport, EventType.EnterObject]);
    log(`  ${passengerKey} did not board ${transportKey} by order in `
        + `${(BOARD_POLLS * POLL_MS) / 1000}s -- SCRIPTED load used: ${JSON.stringify(scripted)}`);
    return { route: 'scripted', polls: BOARD_POLLS, ...scripted };
}

// ---------------------------------------------------------------------- tables

const ERASE_COLUMNS = ['t', 'tick', 'riddenHp', 'riddenDead', 'riddenWarped', 'footHp', 'footDead',
    'clegXp', 'clegLevel', 'fortXp', 'fortLevel', 'footClegXp', 'fortTile', 'gunnerTarget', 'link'];
const FIRE_COLUMNS = ['t', 'tick', 'passengers', 'plinkHp', 'jab', 'rapid', 'gunfire', 'anims'];

export async function run({ page, expect, table, section, log }) {
    // -------------------------------------------------------------- the stage
    await caption(page, 'Battle Fortress + Chrono Legionnaire\nbuilding the stage');

    // A start location sits in a map corner, and which corner decides which way
    // the camera's pan limit bites, so the stage leans along the screen-x
    // diagonal AWAY from the nearer edge -- the idiom yuri-power-garrison
    // measured.  The cast is deliberately lean (seven units in an 18x8 tile
    // box) so the lean has room to work with.
    const anchor = await castAnchor(page);
    const map = await page.evaluate(([rx, ry]) => {
        const size = window.__ra2debug.game.map.mapBounds.getFullSize();
        const centre = size.width / 2 - size.height / 2;
        return { size, centre, diagonal: rx - ry, lean: rx - ry > centre ? -1 : 1 };
    }, [anchor.rx, anchor.ry]);
    const LEAN = 4 * map.lean;
    const at = (dx, dy) => ({ rx: anchor.rx + dx + LEAN, ry: anchor.ry + dy - LEAN });
    const cell = (dx, dy) => [dx + LEAN, dy - LEAN];
    log(`  cast anchor tile ${anchor.rx},${anchor.ry}; map ${map.size.width}x${map.size.height}, `
        + `anchor diagonal ${map.diagonal} vs centre ${map.centre} -> stage leans ${LEAN}`);

    // The Fortress sits at (-5,0) with its victims 6 tiles beyond it; the foot
    // control stands well clear on the other side of the anchor, far enough
    // that neither shooter can reach the other's target.  Every enemy is frozen
    // in the same evaluate that spawns it (`spawnCast({ freeze })`): an enemy
    // spawned in sight otherwise fires in the ticks between two bridge calls.
    // The Initiate is frozen too -- it is phase 3's actor and must not wander
    // toward phase 1's victim -- and thawed when its phase starts.
    const cast = await spawnCast(page, {
        fortress: ['BFRT', ObjectType.Vehicle, ...cell(-5, 0)],
        legionnaire: ['CLEG', ObjectType.Infantry, ...cell(-4, 0)],
        initiate: ['INIT', ObjectType.Infantry, ...cell(-4, 1)],
        ridden1: ['SREF', ObjectType.Vehicle, ...cell(-11, 0), 'enemy'],
        footCleg: ['CLEG', ObjectType.Infantry, ...cell(3, 4)],
        footVictim: ['SREF', ObjectType.Vehicle, ...cell(6, 4), 'enemy'],
    }, { freeze: ['ridden1', 'footVictim', 'initiate', 'footCleg'] });
    log(`  cast ${JSON.stringify(cast)}`);

    // Phase 3's target is spawned only when phase 3 starts: a Rhino standing
    // 5.8 tiles from the Fortress for the whole run would sit inside the ridden
    // Legionnaire's 7-tile reach, and the gunner picks its own target by threat
    // -- it could have erased the Rhino instead of the Prism Tank.  Its tile is
    // revealed and framed now, so the camera never moves again.
    const plinkTile = at(-10, -3);

    const revealed = await revealCast(page, null, { extraTiles: [plinkTile] });
    log(`  revealed ${JSON.stringify(revealed)}`);
    const framed = await frameCast(page, null, { extraTiles: [plinkTile] });
    log(`  framed ${JSON.stringify(framed)}`);

    section('framing');
    expect(revealed.clear, 'every actor and phase 3\'s tile are out of the shroud', revealed);
    // `fits` is not the check: a map-edge clamp keeps it true while someone is
    // off screen.  `visible` is the rule.
    expect(framed.visible, 'every actor is inside the viewport', framed);

    await markAction(page, {
        caption: 'Battle Fortress + Chrono Legionnaire\nthree phases on one stage',
    });

    // ------------------------------------------------------------ the numbers
    const rules = await stageRules(page);
    log(`  rules ${JSON.stringify(rules)}`);

    section('the actors are the right ones (both traps)');
    expect(rules.legionnaire.name === 'NeutronRifle', 'the passenger fires NeutronRifle',
        rules.legionnaire);
    expect(rules.legionnaire.anim === '-' && rules.legionnaire.openToppedAnim === '-',
        'NeutronRifle brings neither Anim nor OpenToppedAnim (the negative control)',
        rules.legionnaire);
    expect(rules.initiate.name === 'PsychicJab',
        'phase 3\'s gunner is an [INIT] firing PsychicJab, not a [YURI] firing PsiWave',
        rules.initiate);
    expect(rules.initiate.anim === '-' && rules.initiate.openToppedAnim === 'GUNFIRE',
        'PsychicJab brings no Anim of its own and OpenToppedAnim=GUNFIRE', rules.initiate);
    expect(rules.fortress.anim === 'GUNFIRE',
        'the transport\'s OWN [20mmRapid] also draws GUNFIRE -- which is why every phase counts it',
        rules.fortress);

    const pinned = await pinInPlace(page, 'fortress');
    log(`  the Fortress is pinned to ${pinned.tile} (moveTrait disabled: ${pinned.moveDisabled}); `
        + 'its attack trait is untouched, because a disabled one silences the gunners');
    await boardTransport(page, 'legionnaire', 'fortress', log);

    const loaded = await transportState(page);
    log(`  the loaded transport ${JSON.stringify(loaded)}`);
    const riddenDistance = await castDistance(page, 'fortress', 'ridden1');
    const footDistance = await castDistance(page, 'footCleg', 'footVictim');
    const gunnerReach = loaded.ownRange + rules.openToppedRangeBonus;
    log(`  fortress -> ridden1 ${riddenDistance} tiles; the own gun reaches ${loaded.ownRange}, `
        + `the gunner reaches ${gunnerReach}, the link breaks past ${rules.openToppedWarpDistance}`);
    log(`  footCleg -> footVictim ${footDistance} tiles`);

    section('the stage, measured before a shot is fired');
    expect(loaded.passengerCount === 1, 'the Legionnaire is aboard the Fortress', loaded);
    expect(loaded.ownRange === Math.min(loaded.ownRawRange, rules.legionnaire.range),
        'the transport\'s own gun is clamped to the shortest passenger range', loaded);
    expect(riddenDistance > RIDDEN_WINDOW.min && riddenDistance < RIDDEN_WINDOW.max,
        'the stage is right: the victim sits in the 6-tile window',
        { riddenDistance, window: RIDDEN_WINDOW });
    expect(riddenDistance > loaded.ownRange,
        'the stage is right: the transport\'s own gun cannot reach the victim',
        { riddenDistance, ownRange: loaded.ownRange });
    expect(riddenDistance <= gunnerReach && riddenDistance <= rules.openToppedWarpDistance,
        'the stage is right: the gunner reaches it and the warp link holds',
        { riddenDistance, gunnerReach, warpDistance: rules.openToppedWarpDistance });
    expect(footDistance <= rules.legionnaire.range,
        'the stage is right: the foot control can reach its own victim',
        { footDistance, range: rules.legionnaire.range });

    await installSpies(page);
    await markPhase(page);

    // ------------------------------------ phase 1: one erase, two scores (AC-1, AC-2, AC-7)
    await caption(page, 'Phase 1: AC-1/AC-2 | one erase, two scores\n'
        + 'the Legionnaire is promoted, the Fortress takes the kill');
    await castSelect(page, ['fortress', 'ridden1', 'footCleg', 'footVictim']);

    const before = {
        cleg: await scoreOf(page, 'legionnaire'),
        fortress: await scoreOf(page, 'fortress'),
        footCleg: await scoreOf(page, 'footCleg'),
    };
    log(`  scores before phase 1 ${JSON.stringify(before)}`);

    // No attack order for the Fortress, on purpose: the gunner acquires through
    // `OpenToppedTrait.findTarget` on its own, which is also what makes "the
    // Fortress never drove anywhere" true.  The foot control is force-fired in
    // the same moment, so both erases run in one window.
    //
    // It is thawed only HERE, and frozen at spawn, because a local unit
    // acquires an enemy three tiles away by itself: measured 2026-09-06, the
    // control's erase started during setup and completed at a tick before
    // `installSpies` ran, leaving its ObjectDestroy row unrecorded and the run
    // red for a reason that had nothing to do with the behaviour.
    await castThaw(page, 'footCleg');
    const footWeapon = await castAttack(page, 'footCleg', 'footVictim');
    log(`  the foot control opened fire with ${footWeapon}`);

    const phase1 = await sample(page, erasePhaseProbe, {
        every: POLL_MS, times: ERASE_POLLS, arg: 'ridden1',
        until: (row) => row.riddenDead && row.footDead,
    });
    table('  phase 1: the ridden erase and the foot control', phase1, ERASE_COLUMNS);
    const phase1End = phase1.at(-1);
    log(`  phase 1 ran ${phase1End.t}s of wall time, ticks ${phase1[0].tick}..${phase1End.tick}`);

    const after1 = {
        cleg: await scoreOf(page, 'legionnaire'),
        fortress: await scoreOf(page, 'fortress'),
        footCleg: await scoreOf(page, 'footCleg'),
    };
    const seen1 = await spyState(page);
    const riddenCost = rules.costs.ridden1;
    const riddenRow = seen1.destroys.find((row) => row.victim === cast.ridden1[0]);
    const footRow = seen1.destroys.find((row) => row.victim === cast.footVictim[0]);
    table('  phase 1: every destruction the engine credited', seen1.destroys,
        ['tick', 'victimName', 'victimLevel', 'killerObjName', 'killerPlayer', 'weapon']);
    const rapid1 = seen1.fires.filter((row) => row.weapon === '20mmRapid');
    const gunfire1 = seen1.anims.filter((row) => row.name === 'GUNFIRE');
    const riddenScore = riddenCost * ((riddenRow?.victimLevel ?? 0) + 1);

    section('phase 1: the erase pays the passenger (AC-1)');
    expect(phase1End.riddenDead, 'the ridden gunner erased its victim',
        { polls: phase1.length, last: phase1End });
    expect(after1.cleg.xp - before.cleg.xp === riddenCost,
        'the Legionnaire\'s score rose by exactly the victim\'s cost',
        {
            from: before.cleg.xp, to: after1.cleg.xp,
            delta: after1.cleg.xp - before.cleg.xp, cost: riddenCost,
        });

    section('phase 1: the kill credit goes to the transport (AC-2)');
    expect(after1.fortress.xp - before.fortress.xp === riddenScore,
        'the Fortress\'s score rose by cost x (victim veteranLevel + 1)',
        {
            from: before.fortress.xp, to: after1.fortress.xp,
            delta: after1.fortress.xp - before.fortress.xp,
            cost: riddenCost, victimLevel: riddenRow?.victimLevel, expected: riddenScore,
        });
    expect(!!riddenRow && riddenRow.killerObj === cast.fortress[0],
        'the ObjectDestroy row names the FORTRESS as the killer object',
        { row: riddenRow, fortress: cast.fortress[0], legionnaire: cast.legionnaire[0] });
    expect(riddenRow?.weapon === 'NeutronRifle',
        'and the weapon on that row is the passenger\'s NeutronRifle', riddenRow);

    section('phase 1: the on-foot control (AC-7)');
    expect(phase1End.footDead, 'the on-foot Legionnaire erased its own victim', phase1End);
    expect(!!footRow && footRow.killerObj === cast.footCleg[0],
        'the control\'s ObjectDestroy row names the on-foot Legionnaire itself',
        { row: footRow, footCleg: cast.footCleg[0] });
    expect(after1.footCleg.xp - before.footCleg.xp === 2 * rules.costs.footVictim,
        'and it scored TWICE the cost -- the raw erase plus the credit it kept',
        {
            from: before.footCleg.xp, to: after1.footCleg.xp,
            delta: after1.footCleg.xp - before.footCleg.xp, cost: rules.costs.footVictim,
        });

    section('phase 1: the transport\'s own gun never fired');
    expect(rapid1.length === 0,
        'no [20mmRapid] shot in the window -- the kill cannot be the transport\'s own',
        { rapid: rapid1.length, fires: seen1.fires.length, ownRange: loaded.ownRange, riddenDistance });
    expect(gunfire1.length === 0,
        'and no GUNFIRE muzzle flash: NeutronRifle brings neither Anim nor OpenToppedAnim',
        { gunfire: gunfire1.length, anims: seen1.anims.map((row) => row.name) });
    expect(phase1.every((row) => row.fortTile === phase1[0].fortTile),
        'the Fortress never drove anywhere',
        { tiles: [...new Set(phase1.map((row) => row.fortTile))] });

    // The foot control has done its job; frozen from here so it cannot acquire
    // phase 2's or phase 3's actors.
    await castStop(page, 'footCleg');
    await castFreeze(page, 'footCleg');

    // ---------------------------------------- phase 2: the chevrons (AC-1, AC-2)
    await caption(page, 'Phase 2: AC-1/AC-2 | the chevrons\n'
        + 'one kill promotes the passenger AND the transport');

    const stagedCleg = await stageToFraction(page, 'legionnaire', 0.9);
    const stagedFort = await stageToFraction(page, 'fortress', 0.9);
    log(`  staged legionnaire ${JSON.stringify(stagedCleg)}`);
    log(`  staged fortress    ${JSON.stringify(stagedFort)}`);
    log(`  one ${riddenCost}-cost kill pays neither threshold on its own `
        + `(${riddenCost} < ${stagedCleg.threshold} and < ${stagedFort.threshold}); `
        + 'it only lands because both were staged to 0.9 of theirs');

    section('phase 2: the staging promotes nobody by itself');
    expect(stagedCleg.level === 0, 'the Legionnaire still reads veteranLevel 0 after staging', stagedCleg);
    expect(stagedFort.level === 0, 'the Fortress still reads veteranLevel 0 after staging', stagedFort);
    expect(riddenCost < stagedCleg.threshold && riddenCost < stagedFort.threshold,
        'and one kill of this cost cannot pay either threshold alone',
        { cost: riddenCost, clegThreshold: stagedCleg.threshold, fortThreshold: stagedFort.threshold });

    const cast2 = await spawnCast(page, {
        ridden2: ['SREF', ObjectType.Vehicle, ...cell(-11, 0), 'enemy'],
    }, { merge: true, freeze: ['ridden2'] });
    log(`  phase 2 cast ${JSON.stringify(cast2)}`);
    const revealed2 = await revealCast(page, ['ridden2']);
    expect(revealed2.clear, 'phase 2\'s victim is out of the shroud too', revealed2);
    const ridden2Distance = await castDistance(page, 'fortress', 'ridden2');
    expect(ridden2Distance > RIDDEN_WINDOW.min && ridden2Distance < RIDDEN_WINDOW.max,
        'the stage is right: phase 2\'s victim sits in the same 6-tile window',
        { ridden2Distance, window: RIDDEN_WINDOW });
    await castSelect(page, ['fortress', 'ridden2']);

    const promotesBefore = (await spyState(page)).promotes.length;
    const phase2 = await sample(page, erasePhaseProbe, {
        every: POLL_MS, times: ERASE_POLLS, arg: 'ridden2',
        until: (row) => row.riddenDead && row.clegLevel > 0 && row.fortLevel > 0,
    });
    table('  phase 2: the erase that pays both thresholds', phase2, ERASE_COLUMNS);
    const phase2End = phase2.at(-1);
    log(`  phase 2 ran ${phase2End.t}s of wall time, ticks ${phase2[0].tick}..${phase2End.tick}`);

    const seen2 = await spyState(page);
    const ridden2Row = seen2.destroys.find((row) => row.victim === cast2.ridden2[0]);
    const promotions = seen2.promotes.slice(promotesBefore);
    table('  phase 2: the promotions', promotions, ['tick', 'name', 'id', 'level']);
    const clegPromote = promotions.find((row) => row.id === cast.legionnaire[0]);
    const fortPromote = promotions.find((row) => row.id === cast.fortress[0]);

    section('phase 2: one kill, two promotions (AC-1, AC-2)');
    expect(phase2End.riddenDead, 'the second victim was erased', phase2End);
    expect(!!ridden2Row && ridden2Row.killerObj === cast.fortress[0],
        'the Fortress is again the credited killer', ridden2Row);
    expect(!!clegPromote, 'a UnitPromote event names the Legionnaire',
        { promote: clegPromote, destroyTick: ridden2Row?.tick, promotions });
    expect(!!fortPromote, 'a UnitPromote event names the Fortress',
        { promote: fortPromote, destroyTick: ridden2Row?.tick, promotions });
    // Both promotions are dispatched inside RegisterDestruction's own tick; the
    // window is one sampling period wide, so a tick of scheduling slack cannot
    // fail an assertion that is about causality rather than latency.
    const promoteWindow = Math.round((POLL_MS / 1000) * 60);
    expect(Math.abs(clegPromote.tick - ridden2Row.tick) <= promoteWindow
        && Math.abs(fortPromote.tick - ridden2Row.tick) <= promoteWindow,
        'both promotions land inside the victim\'s destruction window',
        {
            destroy: ridden2Row.tick, cleg: clegPromote.tick, fortress: fortPromote.tick,
            windowTicks: promoteWindow,
        });
    expect(phase2End.clegLevel === 1 && phase2End.fortLevel === 1,
        'both objects read veteranLevel 1',
        { cleg: phase2End.clegLevel, fortress: phase2End.fortLevel });

    let fortChevron = await chevronOf(page, 'fortress');
    for (let poll = 0; poll < CHEVRON_POLLS && !fortChevron.chevron; poll++) {
        await page.waitForTimeout(POLL_MS);
        fortChevron = await chevronOf(page, 'fortress');
    }
    expect(fortChevron.chevron, 'the Fortress\'s renderable carries pipOverlay.veteranIndicator',
        fortChevron);

    // The value a player actually sees: unload, and look at the man on the map.
    await caption(page, 'Phase 2: AC-1/AC-2 | the chevrons\n'
        + 'the passenger walks out wearing the stripe it earned');
    await orderUnits(page, [cast.fortress[0]], OrderType.Deploy, cast.fortress[0]);
    let unloaded = null;
    for (let poll = 0; poll < UNLOAD_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const state = await page.evaluate(() => ({
            aboard: window.__e2eCast.fortress.transportTrait.units.length,
            spawned: !!window.__e2eCast.legionnaire.isSpawned,
        }));
        if (state.aboard === 0 && state.spawned) {
            unloaded = { ...state, polls: poll + 1 };
            break;
        }
    }
    log(`  unload ${JSON.stringify(unloaded)}`);
    await castSelect(page, ['fortress', 'legionnaire']);
    let clegChevron = await chevronOf(page, 'legionnaire');
    for (let poll = 0; poll < CHEVRON_POLLS && !clegChevron.chevron; poll++) {
        await page.waitForTimeout(POLL_MS);
        clegChevron = await chevronOf(page, 'legionnaire');
    }

    section('phase 2: the stripe a player sees');
    expect(!!unloaded, 'the deploy order put the passenger back on the map',
        { unloaded, budgetSeconds: (UNLOAD_POLLS * POLL_MS) / 1000 });
    expect(clegChevron.spawned && clegChevron.level === 1,
        'the Legionnaire stands on the map at veteranLevel 1', clegChevron);
    expect(clegChevron.chevron, 'and its renderable carries pipOverlay.veteranIndicator', clegChevron);

    // ------------------------------ phase 3: the borrowed muzzle flash (AC-5)
    await caption(page, 'Phase 3: AC-5 | PsychicJab has no Anim\n'
        + '[INIT] aboard: OpenToppedAnim=GUNFIRE stands in');

    // The Legionnaire is out and frozen, so nothing can erase and nothing but
    // the Fortress can shoot.
    await castStop(page, 'legionnaire');
    await castFreeze(page, 'legionnaire');
    // The boundary the NeutronRifle control is measured against.  It is taken
    // here and not at the phase mark below, because the Initiate acquires and
    // fires on its own the moment it is aboard -- measured: three GUNFIRE
    // flashes landed in the bridge calls between boarding and the mark.
    const beforeInitiate = await currentTick(page);
    await castThaw(page, 'initiate');
    await boardTransport(page, 'initiate', 'fortress', log);

    const cast3 = await spawnCast(page, {
        plink: ['HTNK', ObjectType.Vehicle, ...cell(-10, -3), 'enemy'],
    }, { merge: true, freeze: ['plink'] });
    log(`  phase 3 cast ${JSON.stringify(cast3)}`);
    const revealed3 = await revealCast(page, ['plink']);
    expect(revealed3.clear, 'phase 3\'s target is out of the shroud', revealed3);
    expect(plinkTile.rx >= framed.box.minRx && plinkTile.rx <= framed.box.maxRx
        && plinkTile.ry >= framed.box.minRy && plinkTile.ry <= framed.box.maxRy,
        'and it stands inside the box the camera was framed on',
        { plinkTile, box: framed.box });

    const armed = await transportState(page);
    const plinkDistance = await castDistance(page, 'fortress', 'plink');
    const jabReach = armed.ownRange + rules.openToppedRangeBonus;
    log(`  the Initiate-loaded transport ${JSON.stringify(armed)}`);
    log(`  fortress -> plink ${plinkDistance} tiles; the own gun reaches ${armed.ownRange}, `
        + `the gunner reaches ${jabReach}`);

    section('phase 3: the stage');
    expect(armed.passengerCount === 1 && armed.passengers.startsWith('INIT'),
        'the Initiate is the only passenger', armed);
    expect(armed.ownRange === Math.min(armed.ownRawRange, rules.initiate.range),
        'the transport\'s own gun is clamped to PsychicJab\'s range', armed);
    expect(plinkDistance > PLINK_WINDOW.min && plinkDistance < PLINK_WINDOW.max,
        'the stage is right: the target sits in the 5.8-tile window',
        { plinkDistance, window: PLINK_WINDOW });
    expect(plinkDistance > armed.ownRange && plinkDistance <= jabReach,
        'the stage is right: only the gunner can reach it',
        { plinkDistance, ownRange: armed.ownRange, jabReach });

    await keepAlive(page, 'plink');
    await castSelect(page, ['fortress', 'plink']);
    const phase3Mark = await markPhase(page);
    const phase3 = await sample(page, firePhaseProbe, { every: POLL_MS, times: FIRE_POLLS });
    table('  phase 3: the muzzle flashes', phase3, FIRE_COLUMNS);
    const phase3End = phase3.at(-1);
    log(`  phase 3 ran ${phase3End.t}s of wall time, ticks ${phase3Mark}..${phase3End.tick}`);
    await stopKeepAlive(page);

    const seen3 = await spyState(page);
    const firesInWindow = seen3.fires.filter((row) => row.tick >= phase3Mark);
    const animsInWindow = seen3.anims.filter((row) => row.tick >= phase3Mark);
    const jabShots = firesInWindow.filter((row) => row.weapon === 'PsychicJab');
    const rapidShots = firesInWindow.filter((row) => row.weapon === '20mmRapid');
    const gunfireAnims = animsInWindow.filter((row) => row.name === 'GUNFIRE');
    const animNames = [...new Set(animsInWindow.map((row) => row.name))];
    const plinkPosition = await worldPositionOf(page, 'plink');
    const away = (row, from) => Number(Math.hypot(
        row.x - from.x, row.y - from.y, row.z - from.z).toFixed(1));
    const offsets = gunfireAnims.map((row) => away(row, seen3.fortress));
    const toPlink = gunfireAnims.map((row) => away(row, plinkPosition));
    const worstOffset = offsets.length ? Math.max(...offsets) : null;
    const nearestToPlink = toPlink.length ? Math.min(...toPlink) : null;
    const farthestFromPlink = toPlink.length ? Math.max(...toPlink) : null;
    log(`  transient anims in the window, by name: ${JSON.stringify(animNames)}`);
    log(`  GUNFIRE flashes: worst offset from the Fortress ${worstOffset} leptons; `
        + `to the target ${nearestToPlink}..${farthestFromPlink} leptons `
        + `(the target itself is ${plinkDistance} tiles away)`);

    section('phase 3: OpenToppedAnim stands in for the missing Anim (AC-5)');
    expect(jabShots.length > 20, 'the Initiate fired PsychicJab more than twenty times',
        { jab: jabShots.length, seconds: phase3End.t, ticks: phase3End.tick - phase3Mark });
    expect(rapidShots.length === 0,
        'the transport\'s own [20mmRapid] fired EXACTLY zero times -- the control this leg needs',
        { rapid: rapidShots.length, ownRange: armed.ownRange, plinkDistance, fires: firesInWindow.length });
    expect(gunfireAnims.length === jabShots.length,
        'every PsychicJab shot drew exactly one GUNFIRE muzzle flash',
        { gunfire: gunfireAnims.length, jab: jabShots.length, animNames });
    expect(worstOffset !== null && worstOffset <= FLASH_LIMIT_LEPTONS,
        'every flash is drawn at the Fortress, inside two tiles of it',
        {
            worstOffset, limit: FLASH_LIMIT_LEPTONS, oneTile: LEPTONS_PER_TILE,
            fortress: seen3.fortress, offsets: offsets.slice(0, 8),
        });
    expect(farthestFromPlink !== null && worstOffset < nearestToPlink,
        'and every flash is nearer the Fortress than it is to the target 5.8 tiles away',
        {
            worstOffset, nearestToPlink, farthestFromPlink,
            plinkDistanceTiles: plinkDistance, plink: plinkPosition,
        });
    expect(seen3.anims.filter((row) => row.tick < beforeInitiate && row.name === 'GUNFIRE').length === 0,
        'NeutronRifle produced no muzzle flash across phases 1 and 2 (negative control)',
        {
            boundaryTick: beforeInitiate,
            before: seen3.anims.filter((row) => row.tick < beforeInitiate).map((row) => row.name),
        });

    // ---------------------------------------------------------------- tidy up
    await castStop(page, 'fortress');
    await castFreeze(page, 'plink');
    const seen = await disposeSpies(page);
    await caption(page, 'Done: one erase paid the passenger AND the transport;\n'
        + 'PsychicJab borrowed OpenToppedAnim=GUNFIRE');
    await page.waitForTimeout(1500);
    await captionOff(page);
    log(`  spies removed after ${seen} recorded rows`);
}
