// Boris' MiG airstrike, end to end in the running game, in one scene: a rookie
// strike (two BPLN from the owner's map edge, the painted building tinted red,
// two missiles per plane in one tick, the planes recalled by the kill, and
// recharge from the last departure), an
// elite strike (four planes over a target that survives: each turns home 25-27
// ticks after its volley), a retarget in flight (the same planes re-pointed,
// the mark moved), the designator dying in flight (planes sent home, the abort
// sound), the channel broken by ordering Boris to walk away (every MiG turns
// where it is for a cell on the owner's edge -- retail's
// AircraftClass::Mission_Retreat @0x415A50 -- and Boris, weapons on, does not
// pull them back), and the bombing run itself (a live AirToGroundMissile
// spawned at the plane's PrimaryFireFLH and a Maverick3 WeaponFire event, not
// a bare warhead detonated on the target tile).
//
// Why grouped: every phase reuses one designator, one pair of target tiles and
// one camera; splitting them would cost four boots to observe one
// `AirstrikeTrait`. The planes spawn on the owner's map edge (SPEC-AIR-9), so
// the stage is laid out toward that edge: the targets sit 15 and 21 tiles in
// from the first lane tile the camera can pan to, Boris beside them within
// [Flare] Range=12, and the frame holds Boris, both targets AND that first
// pannable lane tile, so the planes are on camera from the tick they reach the
// visible map.
//
// Why so deep: with the targets 3 tiles in (the first two rounds of this
// scenario) the whole approach lasted 19 ticks -- 0.3 s of screen time -- and
// the user could not judge the flypast at all, only the instant over the
// target. At 15 tiles the run-in is ~94 ticks (1.6 s at 40.96 leptons a tick),
// the release and the egress past the second building follow on camera, and
// the frame pays for it with zoom ~1 instead of ~1.5 (padding 0.7, the game's
// own native scale) rather than with anyone leaving the screen. The whole map
// is revealed (`revealMap`; the 2026-09-07 review asked for the shroud to be
// taken off this test): a plane over an Unexplored tile is not drawn at all,
// and the frame is far wider than any corridor around the cast, so the
// scenario counts the shrouded tiles on screen and asserts zero (AC-23)
// before `markAction` and after every re-stage. No landmark
// building was added: the two targets already bracket the lane and both
// discharge assertions, and a building that discharges none is noise in a clip
// somebody has to watch.
//
// The order is a normal Attack order (`ActionsApi.orderUnits`), NOT a forced
// primary-weapon attack: `AttackTrait.selectWeaponFromList` picks `[BORIS]
// Secondary=Flare` against a hostile building, and each flare detonation is
// what calls `AirstrikeTrait.startMission` (`Warhead::ApplyDamage` @0x469753).
//
// Discharges the live half of kflow/tasks/ACTIVE/yr-boris-airstrike-retail:
// AC-8 (rookie strike), AC-9 (elite strike), AC-10 (retarget in flight),
// AC-11 (target mark and tint), AC-12 (planes and sounds), AC-14 and AC-18 (a
// broken channel sends every MiG to the owner's edge), AC-19 (the retreat takes
// over the running flight, no stop manoeuvre), AC-20 (Boris walks away armed
// and the planes stay gone), AC-21 (the release distance is the weapon Range),
// AC-16 and AC-22 (the run fires a real missile from the PrimaryFireFLH) and
// AC-23 (no shrouded tile on screen), against
// SPEC-AIR-6/8/9/10/13/17/18/19/20/22/23/27/30/31/47/48 in
// kflow/specs/airstrike.md.
//
// Retail reference: AirstrikeClass::SpawnAircraft @0x41D860, ReassignTarget
// @0x41DA20, ClearTarget @0x41DB40, InvalidatePointer @0x41D540, RemoveAircraft
// @0x41DC80; HouseClass::SendAirstrikePlanes @0x65E850 (the owner's edge).
//
// Knob: `E2E_AIR_PHASES=1,2,4` runs only the named phases (the atomic grain for
// debugging a red grouped run); every phase needs phase 1's stage, so 1 is
// always run. Default: `1,2,3,4,5,6` -- all six. Phase 4 kills the designator,
// so phases 5 and 6 stage a fresh elite Boris back on his tile when they find
// him gone (`ensureBoris`), which is also what makes `E2E_AIR_PHASES=5` work.
import {
    EventType, ObjectType, OrderType,
    spawnCast, spawnOnTile, castSelect, orderUnits,
    sample, markAction, caption, revealCast, frameCast, revealMap, shroudOnScreen,
} from '../lib/game.mjs';
import { hoverOnObject, pointerType } from '../lib/cursor.mjs';
import { PointerType } from '../../src/engine/type/PointerType.ts';

export const description =
    "Boris airstrike: two MiGs from the owner's edge bomb the painted building, four when elite, re-pointed on retarget, sent home when the laser drops";

const POLL_MS = 200;
/** Ticks per second at game speed 6 (the runner asserts the multiplier). */
const TICKS_PER_SECOND = 60;
/** How long one strike gets from the order to the last plane leaving. */
const STRIKE_POLLS = 400;
/** How long the flare gets to land and the team to appear. */
const LAUNCH_POLLS = 100;
/**
 * One Maverick3 hit on the target: [Maverick3] Damage=750 through [MIGWH]
 * Verses 50 % against [NAPSYA] Armor=concrete. The Psychic Amplifier (1000 hp,
 * no SuperWeapon, no DeathWeapon) is the target because it survives the first
 * pair of hits, so the table shows the damage per missile: a 750-hp NAPOWR
 * dies on the first one and shows nothing, and the 1000-hp NANRCT carries
 * DeathWeapon=NukePayload, whose blast killed Boris eight tiles away.
 * The planes of a team fly the same lane in step, so both drop in one tick
 * and one sample sees 2 x 375.
 */
const EXPECTED_HIT = 375;
const TARGET_TYPE = 'NAPSYA';
/**
 * [BORIS] EliteAirstrikeRechargeTime=50 -- the clock every phase after the
 * first waits on, since Boris is promoted right after the rookie strike
 * (AirstrikeRechargeTime=100 is the rookie clock the unit tests pin).
 */
const ELITE_RECHARGE = 50;
/** [BORIS] AirstrikeRechargeTime -- the rookie clock phase 1 runs on. */
const ROOKIE_RECHARGE = 100;
/**
 * Phase 1 samples the turn home at this rate. In phase 6 an
 * `AirToGroundMissile` covers the last tiles to the
 * target in a handful of ticks ([Maverick3] Speed=70), so the 200 ms (12-tick)
 * grid the other phases sample on can step over the whole flight and see no
 * projectile at all. The event log corroborates every shot either way.
 */
const FAST_POLL_MS = 60;
const FAST_POLLS = 900;
/**
 * Phase 5 breaks the channel while every plane is still at least this far out:
 * clear of the release distance ([Maverick3] Range=4, SPEC-AIR-48) plus the
 * ~12 ticks (~2 tiles at 40.96 leptons a tick) between the Move order and the
 * teardown plus one tile of tile quantisation, so no plane has begun its run
 * when the channel goes. No margin enters it any more: the retreat has no
 * distance test (AircraftClass::Mission_Retreat @0x415A50). The lane is the
 * target's own row or column, so this Chebyshev distance IS the along-lane
 * distance. The fan of an elite team spans up to 3 tiles along the lane, which
 * is why the window below is 6 tiles deep.
 */
const BREAK_MIN_TILES = 7;
/** ... and no further out than this, so the break is on camera rather than out
 *  in the unpannable border the team spawns in. The window has to be at least
 *  as wide as the team's own fan (up to 3 tiles), because the approach stops
 *  when the LAST plane is inside it and the assertion is on the FIRST. */
const BREAK_MAX_TILES = 13;
/** The approach is polled faster than the phases' own grid so the break lands
 *  in the window between BREAK_MAX_TILES and BREAK_MIN_TILES: a MiG covers
 *  ~1.9 tiles in a 200 ms poll and only ~1 in a 100 ms one. */
const APPROACH_POLL_MS = 100;
/** [BPLN] Speed=16 -> 16 * 256 / 100 leptons a tick (ObjectRules.iniSpeedToLeptonsPerTick). */
const PLANE_SPEED_LEPTONS = 40.96;
/** [Maverick3] Range=4 -> 4 * 256 leptons (WeaponTypeClass::Range, 256 per cell). */
const RELEASE_RANGE_LEPTONS = 4 * 256;
/**
 * artmd.ini [BPLN] PrimaryFireFLH=25,100,0 (`kflow/sources/gamemd-decompile/
 * cache/artmd.ini`, the [BPLN] section): forward, lateral, height in leptons.
 * The lateral side alternates between the two shots of a burst.
 */
const FIRE_FLH = { forward: 25, lateral: 100, height: 0 };
/** Leptons of slack on the FLH check: the muzzle rotation floors the facing to a whole degree (geometry.rotateVec2). */
const FLH_TOLERANCE_LEPTONS = 4;
/**
 * How far apart the team's spawn cells may be. A spread team is the retail
 * behaviour (see `spreadOf`); what the scenario needs from it is that every
 * plane is still on the owner's edge, still on the target's side of the map
 * and still inside the frame's lane corridor, which a handful of tiles is.
 */
const SPAWN_SPREAD_TILES = 6;
/** [Maverick3] Projectile= -- the object the bombing run has to put in the air. */
const MISSILE_TYPE = 'AirToGroundMissile';
/** [BPLN] Primary= -- the weapon the WeaponFire event has to name. */
const STRIKE_WEAPON = 'Maverick3';

const seconds = (ticks) => Number((ticks / TICKS_PER_SECOND).toFixed(2));

/**
 * The tick the last `launch` pushed its Attack order. The gap from there to
 * the designation is Boris turning, firing `[BORIS] Secondary=Flare` and the
 * flare flying -- a separate interval from the strike's own, and one the retail
 * timing audit wants measured rather than folded into the flight.
 */
const lastOrder = { tick: null };

const PHASES = new Set((process.env.E2E_AIR_PHASES ?? '1,2,3,4,5,6').split(',').map((phase) => Number(phase.trim())));
PHASES.add(1);

/**
 * Hook the sim's event bus once: every `TriggerSoundFx` (MIGMove,
 * MIGMissionAborted), every BPLN spawn with the tick and the tile -- so the
 * entry edge is read off the spawn itself rather than off a sample taken up
 * to 200 ms (12 ticks of flight) later -- and every `InflictDamage` on a
 * target building, because a team's four missiles land inside ten ticks and
 * a 200 ms sample sees only the sum (or a destroyed building).
 */
const installLog = (page) => page.evaluate(([soundType, spawnType, damageType, fireType, targetType, missileType]) => {
    const game = window.__ra2debug.game;
    if (window.__e2eAir) return true;
    // `GameEventBus.subscribe` returns the unsubscriber; cleanup runs them.
    const air = { sounds: [], spawns: [], hits: [], missiles: [], fires: [], unsubscribers: [] };
    air.unsubscribers.push(game.events.subscribe(soundType, (event) => {
        air.sounds.push({ soundId: event.soundId, tick: game.currentTick });
    }));
    air.unsubscribers.push(game.events.subscribe(spawnType, (event) => {
        const object = event.gameObject;
        // The missile is spawned by `Weapon.fire` (Weapon.ts:496), so the bus
        // catches every one even when a poll grid steps over its flight.
        if (object?.name === missileType) {
            // Where the missile appeared, and where its firer was and which way
            // it was flying at that instant: `Weapon.fire` spawns the projectile
            // synchronously, so the plane has not moved since the muzzle point
            // was computed (AC-22).
            const firer = object.fromObject;
            const at = object.position.worldPosition;
            const firerAt = firer?.position?.worldPosition;
            air.missiles.push({
                id: object.id, rx: object.tile.rx, ry: object.tile.ry, tick: game.currentTick,
                at: { x: at.x, y: at.y, z: at.z },
                firer: firer ? {
                    id: firer.id, name: firer.name, direction: firer.direction,
                    at: { x: firerAt.x, y: firerAt.y, z: firerAt.z },
                    velocity: { x: firer.moveTrait?.velocity.x ?? 0, z: firer.moveTrait?.velocity.z ?? 0 },
                } : null,
            });
            return;
        }
        if (object?.name !== 'BPLN') return;
        air.spawns.push({ id: object.id, rx: object.tile.rx, ry: object.tile.ry, tick: game.currentTick });
    }));
    // `WeaponFireEvent` (Weapon.ts:507) is the only input
    // `SoundHandler.handleWeaponFireSound` has for [Maverick3] Report=MigAttack,
    // so the event is the evidence that the fire sound can play at all.
    air.unsubscribers.push(game.events.subscribe(fireType, (event) => {
        const shooter = event.gameObject;
        if (shooter?.name !== 'BPLN') return;
        // The plane's map position at the shot, so the release distance can be
        // measured against the target cell (AC-21).
        const at = shooter.position.getMapPosition();
        air.fires.push({
            tick: game.currentTick, weapon: event.weapon?.rules?.name ?? null, shooter: shooter.id,
            x: at.x, y: at.y,
        });
    }));
    air.unsubscribers.push(game.events.subscribe(damageType, (event) => {
        const name = event.target?.name;
        // BORIS as well as the target buildings: the designator dying to
        // something off-stage silently voids every later phase (measured
        // 2026-09-05: phase 6 launched nothing because he had just been
        // killed), and the attacker is the only thing that says what did it.
        if (name !== targetType && name !== 'BORIS') return;
        air.hits.push({
            tick: game.currentTick, target: event.target.id, name,
            damage: event.damageHitPoints, hp: event.target.healthTrait.getHitPoints(),
            attacker: event.attacker?.name ?? null,
            attackerOwner: event.attacker?.owner?.name ?? null,
        });
    }));
    window.__e2eAir = air;
    return true;
}, [EventType.TriggerSoundFx, EventType.ObjectSpawn, EventType.InflictDamage, EventType.WeaponFire,
    TARGET_TYPE, MISSILE_TYPE]);

// Read the same frame as the moving beam, before WebGL discards the buffer.
const beamFrame = () => new Promise((resolve, reject) => {
    const { scene, camera } = window.__ra2debug.worldScene;
    const previous = scene.onBeforeRender;
    const timeout = setTimeout(() => {
        scene.onBeforeRender = previous;
        reject(new Error('No world frame for the designation beam'));
    }, 3000);
    scene.onBeforeRender = function (renderer, ...args) {
        scene.onBeforeRender = previous;
        clearTimeout(timeout);
        const beams = [];
        scene.traverseVisible(obj => {
            if (obj.name === 'fx_designator') beams.push(obj);
        });
        if (beams.length !== 1) {
            previous.call(this, renderer, ...args);
            return resolve({ count: beams.length });
        }
        const mesh = beams[0];
        const gl = renderer.getContext();
        const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
        const read = () => {
            const bytes = new Uint8Array(width * height * 4);
            gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            return bytes;
        };
        // Render the baselines inside the same world draw: no beam at all, then
        // the beam without its flare. The outer draw leaves the whole beam on
        // screen. Renderer.autoClear is off.
        const flareMesh = mesh.children[0];
        const flareShown = flareMesh.visible;
        let background, beamOnly;
        try {
            mesh.visible = false;
            renderer.render(scene, camera);
            background = read();
            renderer.clearDepth();
            mesh.visible = true;
            flareMesh.visible = false;
            renderer.render(scene, camera);
            beamOnly = read();
        } finally {
            mesh.visible = true;
            flareMesh.visible = flareShown;
            renderer.clearDepth();
        }
        previous.call(this, renderer, ...args);
        const after = scene.onAfterRender;
        scene.onAfterRender = function (...params) {
            scene.onAfterRender = after;
            after.apply(this, params);
            resolve(measure(mesh, width, height, background, beamOnly, read()));
        };
    };

    function measure(mesh, width, height, background, beamOnly, bytes) {
        const pos = mesh.geometry.attributes.position;
        // Midpoints of the first and last core edges.
        const endpoint = i => {
            const vertex = j => mesh.position.clone().fromBufferAttribute(pos, j);
            const p = vertex(i).lerp(vertex(i + 1), 0.5).applyMatrix4(mesh.matrixWorld).project(camera);
            return { x: (p.x + 1) * width / 2, y: (p.y + 1) * height / 2 };
        };
        const a = endpoint(4), b = endpoint(42);
        const framed = [a, b].every(p => p.x >= 0 && p.x < width && p.y >= 0 && p.y < height);
        const red = [0, 0, 0];
        let flare = 0, flareArea = 0;
        const color = mesh.geometry.attributes.color;
        const near = (p, matches) => {
            let hits = 0;
            for (let y = Math.floor(p.y) - 1; y <= Math.floor(p.y) + 1; y++) {
                for (let x = Math.floor(p.x) - 1; x <= Math.floor(p.x) + 1; x++) {
                    if (x >= 0 && y >= 0 && x < width && y < height && matches(4 * (y * width + x))) hits++;
                }
            }
            return hits;
        };
        if (framed) {
            for (let q = 0; q < 3; q++) {
                const i = 4 + 12 * q;
                const source = Math.round(color.getX(i) * 255);
                for (let k = 1; k <= 5; k++) {
                    const t = (q + k / 6) / 4;
                    const p = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
                    if (near(p, offset => {
                        const gap = Math.abs(source - background[offset]);
                        return gap > 0 && gap - Math.abs(source - bytes[offset]) >= gap * color.getW(i) / 2;
                    })) red[q]++;
                }
            }
            // Vertices 48..59 are the flare's three rows (DesignatorBeamFx). The
            // colour roll is the same in both passes, so what differs is the flare.
            const px = i => {
                const p = mesh.position.clone().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).project(camera);
                return { x: (p.x + 1) * width / 2, y: (p.y + 1) * height / 2 };
            };
            const box = [];
            for (let i = 48; i < 60; i += 4) {
                const low = px(i), high = px(i + 3);
                flareArea += (high.x - low.x) * (high.y - low.y);
                box.push(low, high);
            }
            const xs = box.map(p => p.x), ys = box.map(p => p.y);
            for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(height - 1, Math.max(...ys)); y++) {
                for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(width - 1, Math.max(...xs)); x++) {
                    const i = 4 * (y * width + x);
                    const redder = (bytes[i] - beamOnly[i]) + (beamOnly[i + 1] - bytes[i + 1]) + (beamOnly[i + 2] - bytes[i + 2]);
                    if (redder >= 24) flare++;
                }
            }
        }
        return { count: 1, framed, a, b, red, flare, flareArea: Math.round(flareArea * 10) / 10 };
    }
});

/** At least half of the flare's drawn area changed towards red (beamFrame). */
const flareShows = ({ flare, flareArea }) => flareArea > 0 && flare >= flareArea / 2;

/** Everything the strike, its target and the renderer say at one instant. */
const strikeProbe = ([targetKey, missileType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const world = game.getWorld().getAllObjects();
    const cast = window.__e2eCast;
    const boris = cast.boris;
    const target = cast[targetKey];
    const manager = debug.renderableManager;
    const trait = boris?.airstrikeTrait;
    const entries = trait?.getPlanes?.() ?? [];
    const planes = world
        .filter((object) => object.name === 'BPLN' && object.isSpawned)
        .map((plane) => {
            const renderable = manager.getRenderableByGameObject(plane);
            const entry = entries.find((candidate) => candidate.obj === plane);
            const tasks = plane.unitOrderTrait.getTasks();
            return {
                id: plane.id, rx: plane.tile.rx, ry: plane.tile.ry, dx: plane.tile.dx, dy: plane.tile.dy,
                placeholder: !!renderable?.placeholder,
                retreating: entry ? entry.retreating : null,
                ammo: entry ? entry.ammo : null,
                // AC-19: a cancelled move brakes into a stop manoeuvre before
                // anything queued behind it starts.
                cancelling: tasks.some((task) => task.isCancelling()),
                speed: Math.hypot(plane.moveTrait.velocity.x, plane.moveTrait.velocity.z),
                // The destination of the move the plane is flying now, and how
                // far off it is (AC-18: where a retreat sends it; AC-19: the
                // last tile before it is where any flight slows).
                destination: (() => {
                    const move = entry?.flight?.children.find((child) => child.targetTile);
                    if (!move) return null;
                    const tile = move.targetTile;
                    const at = plane.position.getMapPosition();
                    return {
                        rx: tile.rx, ry: tile.ry, dx: tile.dx, dy: tile.dy,
                        leptons: Math.round(Math.hypot(at.x - (tile.rx + 0.5) * 256, at.y - (tile.ry + 0.5) * 256)),
                    };
                })(),
            };
        });
    const targetAlive = !!target && !target.isDestroyed && target.isSpawned;
    const renderable = targetAlive ? manager.getRenderableByGameObject(target) : undefined;
    const tinted = renderable
        ? !renderable.shpExtraLight.equals(renderable.baseShpExtraLight)
            || !renderable.vxlExtraLight.equals(renderable.baseVxlExtraLight)
        : null;
    const ring = world.some((object) => object.name === 'RING1');
    // The projectile the bombing run puts in the air (SPEC-AIR-31); the old
    // route -- a bare warhead detonated on the tile -- created no object at all.
    const missiles = world.filter((object) => object.name === missileType && object.isSpawned);
    return {
        tick: game.currentTick,
        borisAlive: !!boris && !boris.isDestroyed && boris.isSpawned,
        onMission: !!trait?.isOnMission(),
        dissolve: trait?.getTeamDissolveFrame() ?? null,
        strikeTarget: trait?.getTarget()?.id ?? null,
        targetAlive,
        hp: targetAlive ? target.healthTrait.getHitPoints() : null,
        marked: targetAlive ? !!target.airstrikeMark : null,
        tinted,
        planes: planes.length,
        planeIds: planes.map((plane) => plane.id),
        planeTiles: planes.map((plane) => `${plane.rx},${plane.ry}`),
        planeDxDy: planes.map((plane) => ({ dx: plane.dx, dy: plane.dy })),
        placeholders: planes.filter((plane) => plane.placeholder).length,
        retreating: planes.map((plane) => plane.retreating),
        ammo: planes.map((plane) => plane.ammo),
        cancelling: planes.map((plane) => plane.cancelling),
        speeds: planes.map((plane) => Number(plane.speed.toFixed(1))),
        destinations: planes.map((plane) => plane.destination),
        borisTarget: boris?.attackTrait?.currentTarget?.obj?.id ?? null,
        ring1: ring,
        missiles: missiles.length,
        missileIds: missiles.map((missile) => missile.id),
        sounds: window.__e2eAir.sounds.map((sound) => sound.soundId),
        spawns: window.__e2eAir.spawns.length,
    };
};

const COLUMNS = ['t', 'tick', 'borisAlive', 'onMission', 'dissolve', 'strikeTarget', 'hp', 'marked', 'tinted',
    'planes', 'planeIds', 'planeTiles', 'ammo', 'retreating', 'missiles', 'placeholders', 'sounds'];
/** Phase 5 adds what AC-19 and AC-20 are decided on. */
const COLUMNS_BREAK = [...COLUMNS.filter((column) => column !== 'placeholders' && column !== 'sounds'),
    'cancelling', 'speeds', 'borisTarget'];

/** Put a spawned object into the page-side cast so frameCast and the probe see it. */
const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    // The lane the planes fly is the CENTRE tile's row or column
    // (AirstrikeTrait reads `target.centerTile ?? target.tile`).
    const centre = object.centerTile ?? object.tile;
    return {
        key: name, id: object.id, name: object.name,
        tile: `${object.tile.rx},${object.tile.ry}`,
        centre: { rx: centre.rx, ry: centre.ry },
    };
}, [key, id]);

/**
 * The anchor `spawnCast` measured its offsets from, so buildings can share it,
 * and which way the map's centre lies from it: a start location sits near a
 * map edge, so a stage laid out toward the centre stays inside the playable
 * area (a target on an edge tile is in unexplored shroud forever) and the
 * camera can frame it without the edge clamp pushing someone off screen.
 */
const castAnchor = (page) => page.evaluate(() => {
    const game = window.__ra2debug.game;
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    const size = game.map.tiles.getMapSize();
    return {
        rx: anchor.tile.rx, ry: anchor.tile.ry,
        sx: anchor.tile.rx <= size.width / 2 ? 1 : -1,
        sy: anchor.tile.ry <= size.height / 2 ? 1 : -1,
    };
});

/** Spawn an enemy target building on the first of `tiles` that takes it. */
async function placeTarget(page, key, tiles, log) {
    let last = null;
    for (const tile of tiles) {
        last = await spawnOnTile(page, TARGET_TYPE, ObjectType.Building, tile, { house: 'enemy' });
        if (!last.error) {
            const member = await addToCast(page, key, last.id);
            log(`  ${key}: ${last.name}#${last.id} of ${last.house} at ${tile.rx},${tile.ry}, centre ${member.centre.rx},${member.centre.ry}`);
            return { ...last, tile, centre: member.centre };
        }
        log(`  ${key} refused at ${tile.rx},${tile.ry}: ${last.error}`);
    }
    throw new Error(`could not place ${key}: ${last?.error}`);
}

const castIds = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const ids = {};
    for (const [key, member] of Object.entries(cast)) {
        if (key !== 'game' && member?.id !== undefined) ids[key] = member.id;
    }
    return ids;
});

/** Is the cast member still a live object in the sim? */
const alive = (page, key) => page.evaluate((name) => {
    const member = window.__e2eCast[name];
    return !!member && !member.isDestroyed && member.isSpawned;
}, key);

const dropLog = (page) => page.evaluate(() => {
    const air = window.__e2eAir;
    const out = {
        sounds: air.sounds.slice(), spawns: air.spawns.slice(), hits: air.hits.slice(),
        missiles: air.missiles.slice(), fires: air.fires.slice(),
    };
    air.sounds.length = 0;
    air.spawns.length = 0;
    air.hits.length = 0;
    air.missiles.length = 0;
    air.fires.length = 0;
    return out;
});

/**
 * The map edge `AirstrikeTrait.chooseEntryPoint` picks: the one nearest the
 * owner's start location (`Player.startLocation` is an index into
 * `map.startingLocations`). Computed here from the same inputs so the
 * scenario asserts the rule, not the code.
 */
const expectedEdge = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const size = game.map.tiles.getMapSize();
    const start = game.map.startingLocations[debug.localPlayer.startLocation];
    const edges = [
        { edge: 'north', distance: start.y },
        { edge: 'south', distance: size.height - 1 - start.y },
        { edge: 'west', distance: start.x },
        { edge: 'east', distance: size.width - 1 - start.x },
    ];
    const nearest = edges.reduce((best, edge) => edge.distance < best.distance ? edge : best);
    return { start, size, edges, edge: nearest.edge };
});

/**
 * Two tiles of the lane a plane for `centre` flies, computed before any plane
 * exists so the framing can include them:
 *
 * - `spawn`: where the team appears. `AirstrikeTrait.computeFlightPath` walks
 *   the lane in from the edge point and takes the first tile inside the map's
 *   HARD bounds (`Map.isWithinHardBounds` on the tile's centre, in leptons) --
 *   the full map, border included.
 * - `entry`: the first lane tile inside the map's LOCAL size, the rectangle
 *   the camera can pan over (`WorldView.updatePanLimits` clamps the pan to
 *   `MapBounds.getLocalSize()`, in dx/dy tile units). A spawn tile in the
 *   border outside it can never be on screen, whatever the zoom: the pan
 *   clamp stops at the local edge before the border comes into view.
 *
 * `spawnInLocal` says which case this map is; the numbers are logged either
 * way so the framing verdict is checkable.
 */
const laneTiles = (page, centre, edge) => page.evaluate(([target, side]) => {
    const game = window.__ra2debug.game;
    const size = game.map.tiles.getMapSize();
    const local = game.map.mapBounds.getLocalSize();
    const inHardBounds = (rx, ry) => game.map.isWithinHardBounds({ x: (rx + 0.5) * 256, y: (ry + 0.5) * 256 });
    const inLocal = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry) ?? game.map.tiles.getPlaceholderTile(rx, ry);
        return tile.dx >= local.x && tile.dx < local.x + local.width
            && tile.dy >= local.y && tile.dy < local.y + local.height;
    };
    const step = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[side];
    let rx = side === 'west' ? 0 : side === 'east' ? size.width - 1 : target.rx;
    let ry = side === 'north' ? 0 : side === 'south' ? size.height - 1 : target.ry;
    let spawn = null;
    let entry = null;
    for (let i = 0; i < size.width + size.height && !(spawn && entry); i++) {
        if (!spawn && inHardBounds(rx, ry)) spawn = { rx, ry };
        if (!entry && inLocal(rx, ry)) entry = { rx, ry };
        rx += step[0];
        ry += step[1];
    }
    if (!spawn || !entry) throw new Error(`no lane tiles on the ${side} lane of ${target.rx},${target.ry}`);
    const spawnTile = game.map.tiles.getByMapCoords(spawn.rx, spawn.ry) ?? game.map.tiles.getPlaceholderTile(spawn.rx, spawn.ry);
    return {
        spawn, entry, local,
        spawnDxDy: { dx: spawnTile.dx, dy: spawnTile.dy },
        spawnInLocal: inLocal(spawn.rx, spawn.ry),
    };
}, [centre, edge]);

// Predict the return side independently of the trait from the entry lane.
const ownerEdge = ({ local, spawnDxDy: spawn }) => {
    const sideDistances = [
        spawn.dy - local.y,
        local.x + local.width - 1 - spawn.dx,
        local.y + local.height - 1 - spawn.dy,
        spawn.dx - local.x,
    ];
    const side = sideDistances.indexOf(Math.min(...sideDistances));
    const acrossSide = (tile) => {
        const inX = tile.dx >= local.x && tile.dx < local.x + local.width;
        const inY = tile.dy >= local.y && tile.dy < local.y + local.height;
        switch (side) {
            case 0: return inX && tile.dy >= local.y - 2 && tile.dy < local.y;
            case 2: return inX && tile.dy >= local.y + local.height && tile.dy < local.y + local.height + 2;
            case 3: return inY && tile.dx >= local.x - 2 && tile.dx < local.x;
            default: return inY && tile.dx >= local.x + local.width && tile.dx < local.x + local.width + 2;
        }
    };
    return { side, acrossSide };
};

/** Is `tile` inside the tile rectangle `frameCast` framed? */
const inFramedBox = (tile, box) =>
    tile.rx >= box.minRx && tile.rx <= box.maxRx && tile.ry >= box.minRy && tile.ry <= box.maxRy;

/**
 * Distance of a tile from a named map edge, and whether it lies beyond the
 * target toward it. There is no "is it on the target's lane" flag any more:
 * each plane's entry cell is fanned across the lane and its lane is drawn from
 * its own cell, so identity with the target's row or column is not a fact
 * about the engine -- `spreadOf` bounds the fan instead.
 */
const edgeCheck = (spawn, edge, size, target) => {
    switch (edge) {
        case 'north': return { distance: spawn.ry, beyond: spawn.ry < target.ry };
        case 'south': return { distance: size.height - 1 - spawn.ry, beyond: spawn.ry > target.ry };
        case 'west': return { distance: spawn.rx, beyond: spawn.rx < target.rx };
        default: return { distance: size.width - 1 - spawn.rx, beyond: spawn.rx > target.rx };
    }
};

/**
 * How far apart the team's spawn cells are, in tiles: the bounding box of the
 * spawn tiles, Chebyshev. Retail picks a cell per plane near the house's edge
 * point (`MapClass::NearByLocation` @0x56DC20 inside `SendAirstrikePlanes`
 * @0x65E850), so the team arrives spread rather than stacked, and the check is
 * on the spread's size, not on identity.
 */
const spreadOf = (spawns) => spawns.length < 2 ? 0 : Math.max(
    Math.max(...spawns.map((spawn) => spawn.rx)) - Math.min(...spawns.map((spawn) => spawn.rx)),
    Math.max(...spawns.map((spawn) => spawn.ry)) - Math.min(...spawns.map((spawn) => spawn.ry)),
);

/** Chebyshev tiles between a plane and the target. */
const tilesOut = (planeTile, target) => {
    const [rx, ry] = planeTile.split(',').map(Number);
    return Math.max(Math.abs(rx - target.rx), Math.abs(ry - target.ry));
};

/**
 * Per-plane series of the coordinate along the flight lane, sample by sample:
 * `{ id: [{ tick, v }] }`. The lane is the target's row or column
 * (`AirstrikeTrait.chooseEntryPoint`), so one coordinate carries the whole
 * question "is this plane still coming in, or going back out".
 */
const laneSeries = (rows, axis) => {
    const series = new Map();
    for (const row of rows) {
        row.planeIds.forEach((id, index) => {
            const [rx, ry] = row.planeTiles[index].split(',').map(Number);
            if (!series.has(id)) series.set(id, []);
            series.get(id).push({ tick: row.tick, v: axis === 'ry' ? ry : rx });
        });
    }
    return series;
};

/**
 * What one plane's lane coordinate did around `breakTick`: how many inbound
 * steps it took before, the first sample after the break whose step goes the
 * OTHER way, and where it ended up against where it was when the channel broke.
 * `sign` is the inbound direction along the lane (+1 from a north or west edge).
 */
const reversal = (points, breakTick, sign, excursionFromTick = breakTick) => {
    const before = points.filter((point) => point.tick <= breakTick);
    const after = points.filter((point) => point.tick > breakTick);
    let inboundSteps = 0;
    for (let i = 1; i < before.length; i++) {
        if (Math.sign(before[i].v - before[i - 1].v) === sign) inboundSteps++;
    }
    let reversedAt = null;
    let polls = null;
    for (let i = 1; i < after.length; i++) {
        if (Math.sign(after[i].v - after[i - 1].v) === -sign) {
            reversedAt = after[i].tick;
            polls = i;
            break;
        }
    }
    const breakV = before.length ? before[before.length - 1].v : null;
    const finalV = points[points.length - 1].v;
    // How far toward the target the plane still travelled before its heading
    // came round -- reported only, since the retreat turns the plane where it
    // is (SPEC-AIR-30/47). The baseline is the TEARDOWN tick, not the order
    // tick, because that is where the plane's retreat starts.
    const fromPoints = points.filter((point) => point.tick <= excursionFromTick);
    const fromV = fromPoints.length ? fromPoints[fromPoints.length - 1].v : breakV;
    const excursion = fromV === null
        ? null
        : Math.max(0, ...points.filter((point) => point.tick > excursionFromTick)
            .map((point) => (point.v - fromV) * sign));
    return {
        inboundSteps, reversedAt, polls, breakV, finalV, excursion, excursionFromV: fromV,
        // Negative = the plane ended nearer the edge it entered from.
        towardTarget: breakV === null ? null : (finalV - breakV) * sign,
        lastSeenTick: points[points.length - 1].tick,
    };
};

/** Order Boris onto `targetKey` and sample until the team has appeared. */
async function launch(page, targetKey, log) {
    const ids = await castIds(page);
    lastOrder.tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    await orderUnits(page, [ids.boris], OrderType.Attack, ids[targetKey]);
    const rows = await sample(page, strikeProbe, {
        every: POLL_MS, times: LAUNCH_POLLS, arg: [targetKey, MISSILE_TYPE],
        until: (row) => row.planes > 0,
    });
    const first = rows.find((row) => row.planes > 0);
    log(`  ${targetKey}: ${first ? `${first.planes} plane(s) up at tick ${first.tick}` : 'no plane appeared'} after ${rows.length} polls`);
    return rows;
}

/**
 * The tick numbers the retail timing audit reads, all at speed 6 (60 ticks/s).
 * Reported, never asserted: they are what the audit measures, and a bound on
 * any of them would be a guess until retail has been measured against them.
 *
 * The designation and the team spawn are the SAME tick by construction --
 * `Warhead::ApplyDamage` calls `startMission`, which spawns the team in the
 * same call -- so the spawn event's tick is where the laser landed. The flare's
 * own hit never reaches the damage log ([Flare] Damage=1 leaves the building's
 * hit points untouched), which is why the order tick is captured instead.
 *
 * `dissolve` is the tick `removeAircraft` emptied the team, i.e. the tick the
 * last plane left the map, and the next call is allowed at `dissolve +
 * recharge` (`AirstrikeTrait.canStartMission`).
 */
const timings = (dump, rows, recharge) => {
    const spawn = dump.spawns.length ? dump.spawns[0].tick : null;
    const firstByPlane = new Map();
    const shotsByPlane = new Map();
    for (const fire of dump.fires) {
        if (!firstByPlane.has(fire.shooter)) firstByPlane.set(fire.shooter, fire.tick);
        shotsByPlane.set(fire.shooter, [...(shotsByPlane.get(fire.shooter) ?? []), fire.tick]);
    }
    const releases = [...firstByPlane.entries()]
        .map(([shooter, tick]) => ({ shooter, tick })).sort((a, b) => a.tick - b.tick);
    const gapsBetweenPlanes = releases.slice(1).map((entry, index) => entry.tick - releases[index].tick);
    // Mission_Attack fires both missiles together. ROF delays the turn home.
    const burstGaps = [...shotsByPlane.values()]
        .map((ticks) => ticks.slice(1).map((tick, index) => tick - ticks[index]))
        .flat();
    const gone = rows[rows.length - 1]?.dissolve ?? null;
    return {
        orderTick: lastOrder.tick,
        designationTick: spawn,
        teamSpawnTick: spawn,
        firstReleaseTick: releases.length ? releases[0].tick : null,
        releasePerPlane: releases.map((entry) => entry.tick),
        gapsBetweenPlanes,
        burstGaps,
        firstImpactTick: dump.hits.find((hit) => hit.damage >= 100)?.tick ?? null,
        lastPlaneGoneTick: gone,
        recharge,
        nextCallAllowedTick: gone === null ? null : gone + recharge,
    };
};

/** One log line of `timings`, ticks first and the seconds they are worth. */
const reportTimings = (label, log, dump, rows, recharge) => {
    const timing = timings(dump, rows, recharge);
    log(`  timings ${label} (ticks at speed 6, ${TICKS_PER_SECOND} ticks/s): `
        + `order ${timing.orderTick} -> designation = team spawn ${timing.teamSpawnTick} `
        + `(+${timing.teamSpawnTick - timing.orderTick} ticks = ${seconds(timing.teamSpawnTick - timing.orderTick)} s); `
        + `first missile release ${timing.firstReleaseTick}`
        + (timing.firstReleaseTick === null ? ' (none -- the run never fired)'
            : ` (+${timing.firstReleaseTick - timing.teamSpawnTick} ticks = ${seconds(timing.firstReleaseTick - timing.teamSpawnTick)} s after the spawn)`)
        + `; release per plane ${JSON.stringify(timing.releasePerPlane)}, plane-to-plane gaps ${JSON.stringify(timing.gapsBetweenPlanes)} ticks, `
        + `same-plane burst gaps ${JSON.stringify(timing.burstGaps)} ticks; first impact ${timing.firstImpactTick}; `
        + `last plane off the map ${timing.lastPlaneGoneTick}; next call allowed ${timing.nextCallAllowedTick} `
        + `(recharge ${timing.recharge} ticks = ${seconds(timing.recharge)} s)`);
    return timing;
};

/** Keep sampling until the strike is over (not on mission, no plane left). */
const untilOver = (page, targetKey, polls = STRIKE_POLLS) => sample(page, strikeProbe, {
    every: POLL_MS, times: polls, arg: [targetKey, MISSILE_TYPE],
    until: (row, rows) => rows.length > 2 && !row.onMission && row.planes === 0,
});

/** Wait until the recharge has run out: dissolve + recharge <= tick. */
const untilReady = (page, targetKey, recharge) => sample(page, strikeProbe, {
    every: POLL_MS, times: 60, arg: [targetKey, MISSILE_TYPE],
    until: (row) => row.dissolve !== null && row.dissolve + recharge <= row.tick,
});

export async function run({ page, expect, table, section, log }) {
    await installLog(page);

    // ------------------------------------------------------------- the stage
    // The planes enter from the owner's edge, so the stage lies toward it: two
    // targets on one lane 9 tiles along the edge from the MCV, 15 and 21 tiles
    // in from the edge of the pannable map (the local size; the hard-bounds
    // border beyond it, where the team spawns, is 6-7 tiles wide on this map
    // and the camera can never show it), Boris 7 tiles to the side
    // (inside [Flare] Range=12 of both), so a retarget is a visible turn and
    // the whole visible flight -- 15 tiles of run-in, the release, the egress
    // past the second building -- fits one frame. Along the edge the stage is laid toward the map's centre
    // (`sx`/`sy` flip the quadrant), so it stays inside the playable area.
    const anchor = await castAnchor(page);
    const edge = await expectedEdge(page);
    log(`  owner start ${JSON.stringify(edge.start)} on a ${edge.size.width}x${edge.size.height} map -> nearest edge ${edge.edge}`);
    const laneIsColumn = edge.edge === 'north' || edge.edge === 'south';
    const laneOrigin = laneIsColumn
        ? { rx: anchor.rx + 9 * anchor.sx, ry: anchor.ry }
        : { rx: anchor.rx, ry: anchor.ry + 9 * anchor.sy };
    const laneEdge = await laneTiles(page, laneOrigin, edge.edge);
    const inward = edge.edge === 'north' || edge.edge === 'west' ? 1 : -1;
    /** `deep` tiles in from the pannable map's edge on the lane, `along` tiles from the anchor toward the centre along it. */
    const at = (deep, along) => laneIsColumn
        ? { rx: anchor.rx + along * anchor.sx, ry: laneEdge.entry.ry + inward * deep }
        : { rx: laneEdge.entry.rx + inward * deep, ry: anchor.ry + along * anchor.sy };
    // Larger rx + ry projects lower. Put Boris below target A for the
    // phase 1 flare check regardless of which edge the planes enter on.
    const alongSign = laneIsColumn ? anchor.sx : anchor.sy;
    const borisTile = at(18 + 2 * inward, 9 + 7 * alongSign);
    log(`  cast anchor tile ${anchor.rx},${anchor.ry}; stage toward the ${edge.edge} edge (pannable from ${laneEdge.entry.rx},${laneEdge.entry.ry} on the lane), along it toward the centre (${anchor.sx},${anchor.sy})`);
    // Boris first: `spawnCast` creates the page-side cast the targets join.
    const cast = await spawnCast(page, {
        boris: ['BORIS', ObjectType.Infantry, borisTile.rx - anchor.rx, borisTile.ry - anchor.ry],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    const tilesA = [at(15, 9), at(16, 9), at(15, 10), at(17, 9), at(16, 8), at(17, 10)];
    const tilesB = [at(21, 9), at(22, 9), at(21, 10), at(23, 9), at(22, 8), at(23, 10)];
    const targetA = await placeTarget(page, 'targetA', tilesA, log);
    const targetB = await placeTarget(page, 'targetB', tilesB, log);

    /**
     * Frame Boris, both targets and, per target lane, the spawn tile when the
     * camera can reach it, else the first lane tile it can: the planes are then
     * on screen from the first tick they are on the visible map. The extent is
     * logged with the spawn tile's dx/dy against the local size, so a spawn the
     * camera cannot reach is a stated number, not a waiver. The shroud comes off
     * the whole map first (`revealMap`), and `shroudOnScreen` counts what the
     * camera shows once the frame has settled (AC-23).
     */
    /** Move a lane tile `slack` tiles further in from the map's pannable edge. */
    const laneTileInward = (lane, slack) => laneIsColumn
        ? { rx: lane.entry.rx, ry: lane.entry.ry + inward * slack }
        : { rx: lane.entry.rx + inward * slack, ry: lane.entry.ry };

    const stageCamera = async (more = []) => {
        const lanes = {};
        const extraTiles = [...more];
        const frameLanes = [];
        // Only members that still exist: a destroyed target's cast entry keeps
        // its old id, and `addToCast` would throw looking it up ("Object with
        // id N doesn't exist"), while revealing and framing a dead building
        // would put a tile nobody can see in the box.
        const liveKeys = [];
        for (const key of ['boris', 'targetA', 'targetB']) {
            if (await alive(page, key)) liveKeys.push(key);
            else log(`  ${key} no longer exists; left out of the reveal and the frame`);
        }
        for (const key of liveKeys.filter((name) => name !== 'boris')) {
            const centre = (await addToCast(page, key, (await castIds(page))[key])).centre;
            const lane = await laneTiles(page, centre, edge.edge);
            lanes[key] = lane;
            const wanted = lane.spawnInLocal ? lane.spawn : lane.entry;
            if (!extraTiles.some((seen) => seen.rx === wanted.rx && seen.ry === wanted.ry)) extraTiles.push(wanted);
            // Leave room on both wings for the first samples of the turn.
            if (key === 'targetA') {
                for (const offset of [-4, 4]) {
                    extraTiles.push(laneIsColumn
                        ? { rx: centre.rx + offset, ry: centre.ry + inward * 4 }
                        : { rx: centre.rx + inward * 4, ry: centre.ry + offset });
                }
            }
            frameLanes.push({ lane, centre });
            log(`  ${key} lane: spawn ${lane.spawn.rx},${lane.spawn.ry} (dx/dy ${lane.spawnDxDy.dx},${lane.spawnDxDy.dy}; `
                + `local size x ${lane.local.x}..${lane.local.x + lane.local.width - 1}, y ${lane.local.y}..${lane.local.y + lane.local.height - 1}) `
                + `${lane.spawnInLocal ? 'is on the pannable map' : `is in the border the camera cannot pan to; first pannable lane tile ${lane.entry.rx},${lane.entry.ry}`}`);
        }
        await revealMap(page);
        const revealed = await revealCast(page, liveKeys, { extraTiles });
        /**
         * padding 0.7, not the old 0.5: the deeper stage needs the width, and
         * at 0.5 half the viewport went unused while the cast shrank.
         *
         * The near edge of the FRAMED box then steps inward from the map's
         * pannable edge until everyone is on screen. A box whose edge is the
         * map's own edge cannot be centred -- `setPan` clamps -- and the clamp
         * lands it exactly on the screen boundary at every zoom (measured on
         * the south-edge map: clamp x zoom 265/355/444 px against margins
         * 265/355/445 at zoom 1.33/1.13/0.93, i.e. zooming out does not buy a
         * single pixel there). One or two tiles of slack does buy it, and costs
         * nothing visually: the clamp pushes the camera AT the map edge, so the
         * edge the MiGs enter over stays on screen either way -- the slack only
         * stops the framing arithmetic from sitting on the knife edge.
         */
        let framed = null;
        for (const slack of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
            const tiles = extraTiles.map((tile) => tile);
            for (const { lane } of frameLanes) {
                const near = laneTileInward(lane, 0);
                const moved = laneTileInward(lane, slack);
                const index = tiles.findIndex((tile) => tile.rx === near.rx && tile.ry === near.ry);
                if (index >= 0) tiles[index] = moved;
            }
            framed = await frameCast(page, liveKeys, { padding: 0.7, extraTiles: tiles });
            log(`  framing with ${slack} tile(s) of edge slack: zoom ${framed.zoom.got.toFixed(2)}, `
                + `clamp ${JSON.stringify(framed.clampOffset)} vs margin ${JSON.stringify(framed.margin)} -> visible ${framed.visible}`);
            if (framed.visible) break;
        }
        const limits = await page.evaluate(() => window.__ra2debug.worldScene.cameraPan.getPanLimits());
        log(`  framing tiles ${JSON.stringify(extraTiles)}; revealed ${JSON.stringify(revealed.shrouded)}; framed ${JSON.stringify(framed)}; pan limits ${JSON.stringify(limits)}`);
        const screen = await shroudOnScreen(page);
        log(`  shroud on screen: ${screen.shrouded} of ${screen.onScreen} tiles (zoom ${screen.zoom.toFixed(2)}, pan ${JSON.stringify(screen.pan)})`);
        return { lanes, extraTiles, revealed, framed, screen };
    };
    let stage = await stageCamera();
    section('framing');
    expect(stage.revealed.clear, 'nobody sits in unexplored shroud, the lane tiles included', stage.revealed);
    expect(stage.framed.visible, 'Boris, both target tiles and the lane tiles are on screen', stage.framed);
    /** AC-23: the whole screen is out of the shroud, not just the cast. */
    const expectNoShroudOnScreen = (when) => expect(stage.screen.onScreen > 0 && stage.screen.shrouded === 0,
        `AC-23 no tile on screen is shrouded ${when} (${stage.screen.onScreen} tiles on screen)`, stage.screen);
    expectNoShroudOnScreen('before the action starts');
    await castSelect(page, 'boris');

    /**
     * Put `key` back if a strike destroyed it: on its own tile first (free
     * again by now), else a fallback -- which moves the stage, so the camera
     * is re-staged and must still hold everyone.
     */
    const ensureTarget = async (key, original, tiles) => {
        if (await alive(page, key)) return;
        log(`  ${key} was destroyed; a fresh one takes its tile`);
        const placed = await placeTarget(page, key, [original.tile, ...tiles], log);
        if (placed.tile.rx === original.tile.rx && placed.tile.ry === original.tile.ry) return;
        stage = await stageCamera();
        expect(stage.revealed.clear && stage.framed.visible, `the re-staged ${key} and everyone else are on screen`,
            { revealed: stage.revealed.shrouded, framed: stage.framed });
        expectNoShroudOnScreen(`after re-staging ${key}`);
    };

    /**
     * AC-21: each plane's first shot is released when it comes within the
     * weapon's Range of the target CELL's centre, measured flat: the release
     * check runs once a tick and the plane covers PLANE_SPEED_LEPTONS a tick,
     * so the first shot lies in (Range - one tick of flight, Range]. That
     * window is an ENGINE property: retail's Fighter loop re-tests on a
     * mission-control delay plus Random(0,2) frames
     * (`out/AircraftClass_Mission_Attack_0x417FE0.c:340-343,397-401,650-653`),
     * a known divergence recorded in SPEC-AIR-48; Range itself is retail's.
     * The round-3 engine released at a 2-tile ring and fails the lower bound
     * by ~2 tiles.
     */
    const expectReleaseAtRange = (label, dump, centre) => {
        const centreLeptons = { x: (centre.rx + 0.5) * 256, y: (centre.ry + 0.5) * 256 };
        const first = new Map();
        for (const fire of dump.fires) if (!first.has(fire.shooter)) first.set(fire.shooter, fire);
        const distances = [...first.values()].map((fire) => ({
            shooter: fire.shooter, tick: fire.tick,
            leptons: Number(Math.hypot(fire.x - centreLeptons.x, fire.y - centreLeptons.y).toFixed(1)),
        }));
        log(`  ${label}: first release per plane at ${JSON.stringify(distances)} leptons from the target cell centre (Range ${RELEASE_RANGE_LEPTONS})`);
        expect(distances.length > 0 && distances.every((entry) => entry.leptons <= RELEASE_RANGE_LEPTONS
            && entry.leptons > RELEASE_RANGE_LEPTONS - PLANE_SPEED_LEPTONS),
        `AC-21 every plane's first release falls within one tick of flight inside Range (${RELEASE_RANGE_LEPTONS - PLANE_SPEED_LEPTONS}..${RELEASE_RANGE_LEPTONS} leptons)`,
        { distances, centre: centreLeptons });
    };

    /**
     * Every plane is on camera (README: every asserted actor on screen): it
     * spawned on the lane tile the framing predicted, inside the framed box
     * when the camera can reach the spawn tile, and either way it was sampled
     * inside the box while flying in -- so the planes the numbers are about
     * are the planes the recording shows.
     */
    const expectSpawnsFramed = (targetKey, spawns, rows) => {
        const lane = stage.lanes[targetKey];
        const box = stage.framed.box;
        // Each plane gets its own cell near the edge point, so the check is
        // "near the predicted lane tile", not "on it" (see the SPEC-AIR-9 note
        // in phase 1). The prediction still has to be right about the edge and
        // roughly right about the cell, or the framing reasoning is void.
        const offLane = spawns.map((spawn) => ({
            ...spawn, off: Math.max(Math.abs(spawn.rx - lane.spawn.rx), Math.abs(spawn.ry - lane.spawn.ry)),
        }));
        expect(spawns.length > 0 && offLane.every((spawn) => spawn.off <= SPAWN_SPREAD_TILES),
            `every plane spawned within ${SPAWN_SPREAD_TILES} tiles of the predicted lane tile ${lane.spawn.rx},${lane.spawn.ry}`,
            { spawns: offLane, lane });
        if (lane.spawnInLocal) {
            expect(spawns.every((spawn) => inFramedBox(spawn, box)), 'every plane spawned inside the framed viewport', { spawns, box });
        } else {
            log(`  spawn tile ${lane.spawn.rx},${lane.spawn.ry} is in the unpannable border; the framed box starts at the lane's first pannable tile ${lane.entry.rx},${lane.entry.ry}`);
        }
        // Per PLANE, not per sample: a spread team means one plane can cross
        // the frame while another never does, and "somebody was on screen" is
        // not the rule the recording has to satisfy.
        const seenById = new Map();
        for (const row of rows) {
            row.planeIds.forEach((id, index) => {
                const [rx, ry] = row.planeTiles[index].split(',').map(Number);
                if (inFramedBox({ rx, ry }, box)) seenById.set(id, (seenById.get(id) ?? 0) + 1);
            });
        }
        const flown = [...new Set(rows.flatMap((row) => row.planeIds))];
        expect(flown.length > 0 && flown.every((id) => (seenById.get(id) ?? 0) > 0),
            'every plane was sampled inside the framed viewport on its way in',
            { samplesInBoxPerPlane: flown.map((id) => [id, seenById.get(id) ?? 0]), box });
    };

    await markAction(page, {
        caption: `Boris airstrike -- MiG cursor AC-2, AC-8, AC-21, AC-23 rookie strike: 2 MiGs bomb the building\nSecondaryFire AC-8: Boris holds the laser pose (body frames 401-408)\nthe MiGs enter from the owner's map edge (${edge.edge}); both missiles at Range (4 cells), then a turn home; no shroud on screen`,
    });

    // ------------------------------------------------------------- phase 1
    const hover = await hoverOnObject(page, targetA.id);
    const pointer = await pointerType(page);
    expect(hover.found && pointer === PointerType.PsychicReveal,
        'MiG cursor AC-2 Boris points at the enemy building with row 84', { hover, pointer });
    await castSelect(page, ['boris', 'targetA']);
    section('phase 1: rookie strike (AC-8, AC-11, AC-12; SPEC-AIR-6/8/9/10/17/18/20/61)');
    await page.evaluate(() => {
        const { boris, targetA } = window.__e2eCast;
        const air = window.__e2eAir;
        air.bodyFrames = [];
        const sample = () => {
            if (boris.airstrikeTrait.getTarget() === targetA && !targetA.isDestroyed) {
                const body = window.__ra2debug.renderableManager.getRenderableByGameObject(boris)?.shpRenderable;
                air.bodyFrames.push(body?.getFrame() ?? -1);
            }
            air.bodyRequest = requestAnimationFrame(sample);
        };
        air.bodyRequest = requestAnimationFrame(sample);
    });
    let strike1, frames;
    try {
        const launched1 = await launch(page, 'targetA', log);
        await caption(page, 'Designation AC-7: red beam from Boris to the marked building');
        const painting = await page.evaluate(beamFrame);
        expect(painting.count === 1 && painting.framed && painting.red.every(n => n >= 3),
            'AC-7 both ends framed and at least half the predicted red change along each of the first three quarters', painting);
        expect(painting.b?.y > painting.a?.y && flareShows(painting),
            'AC-6 target A is above Boris and at least half of the flare\'s area turns red over the building',
            { ...painting, margin: painting.flare - painting.flareArea / 2 });
        await caption(page, 'AC-5: two missiles per MiG in one tick\nWatch both planes turn over the building and head back to their entry side');
        const run1 = await sample(page, strikeProbe, {
            every: FAST_POLL_MS, times: FAST_POLLS, arg: ['targetA', MISSILE_TYPE],
            until: (row, rows) => rows.length > 2 && !row.onMission && row.planes === 0,
        });
        strike1 = [...launched1, ...run1];
    } finally {
        frames = await page.evaluate(() => {
            cancelAnimationFrame(window.__e2eAir.bodyRequest);
            return window.__e2eAir.bodyFrames;
        });
    }
    expect(frames.length > 1 && frames.every(frame => frame >= 401 && frame <= 408),
        'SecondaryFire AC-8: Boris holds body frame 401-408 while painting',
        { samples: frames.length, frames: [...new Set(frames)] });
    table('  the rookie strike on targetA', strike1, COLUMNS);
    const log1 = await dropLog(page);
    log(`  sounds ${JSON.stringify(log1.sounds)}; spawns ${JSON.stringify(log1.spawns)}`);

    const seen1 = strike1.filter((row) => row.planes > 0);
    const maxPlanes1 = Math.max(0, ...strike1.map((row) => row.planes));
    expect(maxPlanes1 === 2 && log1.spawns.length === 2, 'a rookie Boris sends exactly 2 BPLN',
        { maxPlanes: maxPlanes1, spawned: log1.spawns.length, ids: log1.spawns.map((spawn) => spawn.id) });
    expect(seen1.every((row) => row.placeholders === 0), 'no plane is drawn as a placeholder (the BPLN voxel loaded)',
        { placeholders: seen1.map((row) => row.placeholders) });
    const edges1 = log1.spawns.map((spawn) => ({ ...spawn, ...edgeCheck(spawn, edge.edge, edge.size, targetA.centre) }));
    // Per plane, not one shared tile: retail calls `MapClass::NearByLocation`
    // (@0x56DC20) once per plane inside `HouseClass::SendAirstrikePlanes`
    // (@0x65E850), so each MiG gets its own cell near the house's edge point
    // and the team arrives spread. What SPEC-AIR-9 fixes is the EDGE and the
    // side of the target it lies on; the cell along that edge is the engine's
    // to choose, so the assertion is the edge plus a bounded spread.
    expect(edges1.every((spawn) => spawn.distance <= 8 && spawn.beyond),
        `both planes spawn on the ${edge.edge} edge, beyond the target`,
        { edge: edge.edge, spawns: edges1, targetCentre: targetA.centre });
    expect(spreadOf(log1.spawns) <= SPAWN_SPREAD_TILES,
        `and within ${SPAWN_SPREAD_TILES} tiles of each other along it`,
        { spread: spreadOf(log1.spawns), spawns: log1.spawns });
    expectSpawnsFramed('targetA', log1.spawns, strike1);
    const marked1 = strike1.filter((row) => row.marked === true);
    expect(marked1.length > 0, 'the target carries the airstrike mark while the strike is on it',
        { markedPolls: marked1.length });
    expect(marked1.every((row) => row.tinted === true), 'and its extra light differs from the base light while marked',
        { tinted: marked1.map((row) => row.tinted) });
    const hpBefore1 = strike1[0].hp;
    const hpAfter1 = strike1[strike1.length - 1].hp;
    // A Maverick3 is the only thing that hits for hundreds: the flare is
    // [Flare] Damage=1, and Boris' own AKM (which he turns on the second
    // building once the first is gone) lands for single digits.
    const missiles1 = log1.hits.filter((hit) => hit.name === TARGET_TYPE && hit.target === targetA.id && hit.damage >= 100);
    log(`  hits on targetA ${JSON.stringify(log1.hits)}`);
    expect(missiles1.length >= 2 && missiles1.every((hit) => hit.damage === EXPECTED_HIT),
        `every Maverick3 hit takes ${EXPECTED_HIT} hp (750 at 50 % vs concrete), at least one per plane`,
        { hpBefore: hpBefore1, hpAfter: hpAfter1, missiles: missiles1 });
    expect(missiles1.length <= 4 && missiles1[missiles1.length - 1].hp === 0,
        'two planes x Burst 2 is the ceiling, and the target is destroyed by them',
        { missiles: missiles1.length, hpAfterLast: missiles1[missiles1.length - 1].hp });
    const last1 = strike1[strike1.length - 1];
    const firstPlaneRow = strike1.find((row) => row.planes > 0);
    const lastPlaneRow = [...strike1].reverse().find((row) => row.planes > 0);
    expect(last1.planes === 0 && !last1.onMission, 'every plane left the map and the strike is over',
        { planes: last1.planes, onMission: last1.onMission, tick: last1.tick });
    expect(last1.dissolve !== null && last1.dissolve >= lastPlaneRow.tick,
        'teamDissolveFrame is stamped only after the last plane is gone (SPEC-AIR-10)',
        { dissolve: last1.dissolve, lastPlaneSeenTick: lastPlaneRow.tick });
    expect(last1.marked !== true, 'the mark is cleared when the strike ends', { marked: last1.marked, targetAlive: last1.targetAlive });
    expect(log1.sounds.some((sound) => sound.soundId === 'MIGMove'), 'MIGMove played on launch (SPEC-AIR-8)',
        { sounds: log1.sounds });
    expect(strike1.every((row) => !row.ring1), 'no RING1 object exists at any sample (SPEC-AIR-18)');
    expectReleaseAtRange('rookie strike', log1, targetA.centre);
    const timing1 = reportTimings('rookie strike', log, log1, strike1, ROOKIE_RECHARGE);
    expect(timing1.burstGaps.length === 2 && timing1.burstGaps.every(gap => gap === 0)
        && log1.spawns.every(({ id }) => log1.fires.filter(fire => fire.shooter === id).length === 2),
        'each MiG fires both missiles in the same tick', { fires: log1.fires });
    const home1 = ownerEdge(stage.lanes.targetA);
    const turns1 = log1.spawns.map(({ id }) => {
        const row = seen1.find(row => row.retreating[row.planeIds.indexOf(id)]);
        if (!row) return { id };
        const index = row.planeIds.indexOf(id);
        const [rx, ry] = row.planeTiles[index].split(',').map(Number);
        return { id, tick: row.tick, rx, ry, destination: row.destinations[index] };
    });
    expect(turns1.length === 2 && turns1.every(turn => turn.destination && home1.acrossSide(turn.destination)),
        'AC-5 both MiGs leave for cells just outside the owner edge', { side: home1.side, turns1 });
    expect(turns1.every(turn => inFramedBox(turn, stage.framed.box)),
        'both MiGs are in frame at the turn', { turns1, box: stage.framed.box });
    const flight1 = last1.tick - firstPlaneRow.tick;
    log(`  rookie strike: planes first seen tick ${firstPlaneRow.tick}, over at tick ${last1.tick} `
        + `(${flight1} ticks = ${seconds(flight1)} s at speed 6); dissolve stamped ${last1.dissolve}`);

    // ------------------------------------------------------------- phase 2
    // Promoted before any later phase: every phase after the first is elite,
    // so its recharge is ELITE_RECHARGE and its team is four.
    const promoted = await page.evaluate(() => {
        const cast = window.__e2eCast;
        cast.boris.veteranTrait.promote(2, cast.game);
        return { elite: cast.boris.veteranTrait.isElite() };
    });
    if (PHASES.has(2)) {
    section('phase 2: elite strike (AC-9; SPEC-AIR-6/11)');
    await caption(page, 'Boris airstrike -- AC-9 elite strike: 4 MiGs\nBoris promoted to elite, recharge 50 ticks');
    expect(promoted.elite, 'Boris is elite after the promotion', promoted);
    const ready2 = await untilReady(page, 'targetA', ELITE_RECHARGE);
    log(`  recharge: dissolve ${ready2[ready2.length - 1].dissolve}, ready at tick ${ready2[ready2.length - 1].tick}`);
    await ensureTarget('targetA', targetA, tilesA);
    await castSelect(page, ['boris', 'targetA']);
    // Keep this disposable target alive through all eight Maverick3 hits.
    await page.evaluate(() => {
        const health = window.__e2eCast.targetA.healthTrait;
        health.maxHitPoints = 10000;
        health.health = 100;
    });
    await page.evaluate(() => {
        const { boris } = window.__e2eCast;
        const trait = boris.airstrikeTrait;
        const retreat = trait.retreatPlane;
        const turns = window.__e2eAir.turns = [];
        trait.retreatPlane = function (plane, game) {
            retreat.call(this, plane, game);
            turns.push({ id: plane.obj.id, tick: game.currentTick });
        };
    });
    const launched2 = await launch(page, 'targetA', log);
    const strike2 = [...launched2, ...(await untilOver(page, 'targetA'))];
    table('  the elite strike on targetA', strike2, COLUMNS);
    const log2 = await dropLog(page);
    log(`  sounds ${JSON.stringify(log2.sounds)}; spawns ${JSON.stringify(log2.spawns)}`);
    const maxPlanes2 = Math.max(0, ...strike2.map((row) => row.planes));
    expect(maxPlanes2 === 4 && log2.spawns.length === 4, 'an elite Boris sends exactly 4 BPLN',
        { maxPlanes: maxPlanes2, spawned: log2.spawns.length, ids: log2.spawns.map((spawn) => spawn.id) });
    const edges2 = log2.spawns.map((spawn) => ({ ...spawn, ...edgeCheck(spawn, edge.edge, edge.size, targetA.centre) }));
    expect(edges2.every((spawn) => spawn.distance <= 8 && spawn.beyond),
        `all four spawn on the ${edge.edge} edge`, { edge: edge.edge, spawns: edges2 });
    expect(spreadOf(log2.spawns) <= SPAWN_SPREAD_TILES,
        `and the four cells lie within ${SPAWN_SPREAD_TILES} tiles of each other`,
        { spread: spreadOf(log2.spawns), spawns: log2.spawns });
    expectSpawnsFramed('targetA', log2.spawns, strike2);
    const last2 = strike2[strike2.length - 1];
    expect(last2.planes === 0 && !last2.onMission && last2.dissolve > last1.dissolve,
        'the elite strike ends and re-stamps the clock', { dissolve: last2.dissolve, previous: last1.dissolve });
    expect(log2.sounds.some((sound) => sound.soundId === 'MIGMove'), 'MIGMove played again', { sounds: log2.sounds });
    reportTimings('elite strike', log, log2, strike2, ELITE_RECHARGE);
    // The target outlives this strike, so nothing but the planes' own clock turns them.
    const home2 = ownerEdge(stage.lanes.targetA);
    const turns2 = (await page.evaluate(() => {
        delete window.__e2eCast.boris.airstrikeTrait.retreatPlane;
        return window.__e2eAir.turns;
    })).map(({ id, tick }) => {
        const row = strike2.find((row) => row.retreating[row.planeIds.indexOf(id)]);
        return { id, after: tick - log2.fires.find((fire) => fire.shooter === id)?.tick,
            destination: row?.destinations[row.planeIds.indexOf(id)] };
    });
    log(`  turn home, ticks after the volley: ${JSON.stringify(turns2)}`);
    expect(turns2.length === 4 && turns2.every(({ after }) => after >= 25 && after <= 27),
        '5.5ay AC-3 every MiG turns home 25-27 ticks after its volley', turns2);
    expect(turns2.every(({ destination }) => destination && home2.acrossSide(destination)),
        "5.5ay AC-5 and heads for a cell just outside the owner's edge", turns2);

    await caption(page, 'Designation AC-4: all four MiGs spent their ammo, the beam stays');
    const held = await page.evaluate(beamFrame);
    const spent = new Set(strike2.flatMap(row => row.planeIds.filter((id, i) => row.ammo[i] === 0)));
    expect(spent.size === 4 && last2.targetAlive && last2.strikeTarget === (await castIds(page)).targetA
        && held.count === 1 && held.framed && held.red.every(n => n >= 3) && (held.b.y <= held.a.y || flareShows(held)),
        'AC-4 the surviving building still has its beam after the team leaves', { spent: [...spent], held, last2 });
    await page.evaluate(() => {
        const { game, targetA } = window.__e2eCast;
        if (!targetA.isDestroyed) game.destroyObject(targetA, undefined, true);
    });

    } else log('  phase 2 skipped (E2E_AIR_PHASES)');

    // ------------------------------------------------------------- phase 3
    if (PHASES.has(3)) {
    section('phase 3: retarget in flight (AC-10; SPEC-AIR-13/19)');
    await caption(page, 'Boris airstrike -- AC-10 retarget in flight\nBoris switches to the second building; the same MiGs turn onto it');
    await untilReady(page, 'targetA', ELITE_RECHARGE);
    await ensureTarget('targetA', targetA, tilesA);
    await ensureTarget('targetB', targetB, tilesB);
    await castSelect(page, ['boris', 'targetA', 'targetB']);
    const launched3 = await launch(page, 'targetA', log);
    // One more sample after the spawn (~12 ticks; the target is only ~9 tiles
    // in from the spawn tile on this stage): it proves the planes were still
    // out of drop range when the order changed, and the retarget lands inside
    // the ~120-tick stop window in which a further re-point once threw
    // (Task.cancel on the queued flight; closed in AirstrikeTrait.flyTo).
    const settle3 = await sample(page, strikeProbe, { every: POLL_MS, times: 1, arg: ['targetA', MISSILE_TYPE] });
    const before3 = settle3[settle3.length - 1];
    const outAtRetarget = before3.planeTiles.map((tile) => tilesOut(tile, targetA.centre));
    const idsBefore = before3.planeIds.slice();
    const ids3 = await castIds(page);
    await orderUnits(page, [ids3.boris], OrderType.Attack, ids3.targetB);
    const retarget3 = await sample(page, strikeProbe, {
        every: POLL_MS, times: STRIKE_POLLS, arg: ['targetB', MISSILE_TYPE],
        until: (row, rows) => rows.length > 2 && !row.onMission && row.planes === 0,
    });
    const strike3 = [...launched3, ...settle3, ...retarget3];
    table('  the strike re-pointed from targetA to targetB', strike3, COLUMNS);
    const log3 = await dropLog(page);
    log(`  sounds ${JSON.stringify(log3.sounds)}; spawns ${JSON.stringify(log3.spawns)}`);
    const markA3 = await page.evaluate(() => {
        const target = window.__e2eCast.targetA;
        return { alive: !!target && !target.isDestroyed && target.isSpawned, marked: !!target?.airstrikeMark };
    });
    expect(outAtRetarget.every((distance) => distance >= 5), 'the planes were still at least 5 tiles out (drop range is 2) when Boris switched target',
        { tilesOut: outAtRetarget, planeTiles: before3.planeTiles, targetCentre: targetA.centre });
    const repointed = retarget3.find((row) => row.strikeTarget === ids3.targetB);
    expect(!!repointed, 'the strike now flies at targetB', { strikeTargets: retarget3.map((row) => row.strikeTarget).slice(0, 12) });
    expect(repointed.planeIds.length === idsBefore.length && repointed.planeIds.every((id) => idsBefore.includes(id)),
        'the same plane objects continue -- no second team', { before: idsBefore, after: repointed.planeIds });
    expect(log3.spawns.length === 4, 'exactly one team was spawned for the whole phase', { spawned: log3.spawns.length });
    expectSpawnsFramed('targetA', log3.spawns, strike3);
    expect(retarget3.some((row) => row.marked === true && row.tinted === true), 'the mark (and its tint) moved to targetB',
        { marked: retarget3.map((row) => row.marked).slice(0, 12) });
    expect(!markA3.marked, "targetA's mark is cleared", markA3);
    const missilesB = log3.hits.filter((hit) => hit.damage >= 100 && hit.target === ids3.targetB);
    const missilesA = log3.hits.filter((hit) => hit.damage >= 100 && hit.target === ids3.targetA);
    log(`  hits ${JSON.stringify(log3.hits)}`);
    expect(missilesB.length >= 1 && missilesA.length === 0, 'the re-pointed planes hit targetB and never targetA',
        { onB: missilesB.length, onA: missilesA.length, hpSeriesB: [...new Set(retarget3.map((row) => row.hp))] });
    // The planes may still gain speed when the order changes: measure from the first sample at cruise.
    const cruise3 = PLANE_SPEED_LEPTONS;
    const atCruise3 = retarget3.findIndex((row) => row.speeds.length > 0 && row.speeds.every((speed) => speed >= cruise3 * 0.99));
    const min3 = Math.min(...retarget3.slice(Math.max(atCruise3, 0)).flatMap((row) => row.speeds));
    log(`  slowest sample after the re-aim: ${min3} of cruise ${cruise3}`);
    expect(atCruise3 >= 0 && atCruise3 <= 2 && min3 >= cruise3 * 0.99,
        '5.5bd AC-2 a re-aimed MiG never slows down: over the new target, in the turn home, up to the map edge',
        { cruise: cruise3, atCruise: atCruise3, minimum: min3, samples: retarget3.length });

    } else log('  phase 3 skipped (E2E_AIR_PHASES)');

    // ------------------------------------------------------------- phase 4
    if (PHASES.has(4)) {
    section('phase 4: designator dies in flight (AC-12; SPEC-AIR-22/23)');
    await caption(page, 'Boris airstrike -- AC-12 Boris lost in flight\nthe MiGs are sent home; MIGMissionAborted');
    await untilReady(page, 'targetA', ELITE_RECHARGE);
    await ensureTarget('targetA', targetA, tilesA);
    await castSelect(page, ['boris', 'targetA']);
    const launched4 = await launch(page, 'targetA', log);
    // Boris dies once every plane has been on camera: since round 4 the
    // retreat turns a plane where it is (SPEC-AIR-47), so a plane still in the
    // unpannable border at the kill never comes into the frame at all. The
    // release is 4 tiles from the target and a small window frames only ~6
    // tiles, so the leading planes may have fired by then; the rest may not.
    const box4 = stage.framed.box;
    const inFrame4 = (rows) => {
        const seen = new Set();
        for (const row of rows) {
            row.planeIds.forEach((id, index) => {
                const [rx, ry] = row.planeTiles[index].split(',').map(Number);
                if (inFramedBox({ rx, ry }, box4)) seen.add(id);
            });
        }
        return seen;
    };
    const approach4 = await sample(page, strikeProbe, {
        every: APPROACH_POLL_MS, times: 30, arg: ['targetA', MISSILE_TYPE],
        until: (row, rows) => row.planes > 0 && inFrame4([...launched4, ...rows]).size >= row.planes,
    });
    launched4.push(...approach4);
    const gone = await page.evaluate((missileType) => {
        const cast = window.__e2eCast;
        const game = cast.game;
        const boris = cast.boris;
        // Hold the trait's own plane entries: the teardown empties the list.
        const entries = boris.airstrikeTrait.getPlanes().slice();
        const tick = game.currentTick;
        const inFlight = game.getWorld().getAllObjects()
            .filter((object) => object.name === missileType && object.isSpawned).map((object) => object.id);
        // Killed, not unspawned: retail's InvalidatePointer runs for the
        // designator's death, and a death is what the recording shows.
        game.destroyObject(boris, undefined, false);
        return {
            tick, inFlight,
            retreating: entries.map((entry) => entry.retreating),
            planes: entries.map((entry) => entry.obj.id),
            onMission: boris.airstrikeTrait.isOnMission(),
            dissolve: boris.airstrikeTrait.getTeamDissolveFrame(),
            target: boris.airstrikeTrait.getTarget()?.id ?? null,
        };
    }, MISSILE_TYPE);
    log(`  Boris killed at tick ${gone.tick}: ${JSON.stringify(gone)}`);
    const after4 = await sample(page, strikeProbe, {
        every: POLL_MS, times: STRIKE_POLLS, arg: ['targetA', MISSILE_TYPE],
        until: (row) => row.planes === 0,
    });
    await caption(page, 'Designation AC-4: Boris died, the beam disappears');
    const dead = await page.evaluate(beamFrame);
    expect(dead.count === 0, 'AC-4 no beam after Boris dies', dead);
    const strike4 = [...launched4, ...after4];
    table('  the strike after Boris is gone', strike4, COLUMNS);
    const log4 = await dropLog(page);
    log(`  sounds ${JSON.stringify(log4.sounds)}`);
    expect(gone.planes.length === 4 && gone.retreating.every((flag) => flag === true),
        'every plane of the team is retreating the moment Boris is gone', gone);
    expect(!gone.onMission && gone.dissolve === gone.tick && gone.target === null,
        'the strike is torn down and the clock stamped at that tick', gone);
    expect(log4.sounds.some((sound) => sound.soundId === 'MIGMissionAborted'), 'MIGMissionAborted played (SPEC-AIR-23)',
        { sounds: log4.sounds });
    const missiles4 = log4.hits.filter((hit) => hit.name === TARGET_TYPE && hit.damage >= 100);
    const landed4 = log4.hits.filter((hit) => hit.name === TARGET_TYPE && hit.damage >= 100 && hit.tick < gone.tick).length;
    const released4 = [...new Set(after4.flatMap((row) => row.missileIds))].filter((id) => !gone.inFlight.includes(id));
    expect(landed4 === 0 && gone.inFlight.length < gone.planes.length * 2,
        'at least one plane still holds its missiles when Boris dies', { inFlight: gone.inFlight, landed: landed4 });
    expect(released4.length === 0 && missiles4.length <= gone.inFlight.length,
        'no plane releases a missile after Boris is gone; only the ones already in the air land',
        { inFlight: gone.inFlight, released: released4, hits: log4.hits });
    const last4 = strike4[strike4.length - 1];
    expect(last4.planes === 0, 'the planes leave the map', { planes: last4.planes, tick: last4.tick });
    expectSpawnsFramed('targetA', log4.spawns, strike4);

    } else log('  phase 4 skipped (E2E_AIR_PHASES)');

    // ------------------------------------------------------------- phase 5
    /**
     * Phase 4 kills the designator, so anything after it stages a fresh elite
     * Boris on the same tile (already revealed and inside the framed box) and
     * skips the recharge wait: a new `AirstrikeTrait` has no dissolve frame,
     * and `untilReady` would poll its full budget waiting for one.
     */
    const ensureBoris = async () => {
        if (await alive(page, 'boris')) return false;
        log('  the designator is gone (phase 4); a fresh elite Boris takes his tile');
        const respawned = await spawnCast(page, {
            boris: ['BORIS', ObjectType.Infantry, borisTile.rx - anchor.rx, borisTile.ry - anchor.ry],
        }, { merge: true });
        const elite = await page.evaluate(() => {
            const cast = window.__e2eCast;
            cast.boris.veteranTrait.promote(2, cast.game);
            return cast.boris.veteranTrait.isElite();
        });
        log(`  fresh designator ${JSON.stringify(respawned)}, elite ${elite}`);
        expect(elite, 'the fresh designator is elite too (4 planes, recharge 50)', { elite, respawned });
        return true;
    };

    if (PHASES.has(5)) {
    section('phase 5: the channel breaks, every MiG turns for the owner edge (AC-14, AC-18, AC-19, AC-20; SPEC-AIR-27/30/47)');
    await caption(page, 'Boris airstrike -- AC-14, AC-18 the channel breaks\nBoris is ordered to walk away while the MiGs are still inbound');
    const fresh5 = await ensureBoris();
    if (!fresh5) await untilReady(page, 'targetA', ELITE_RECHARGE);
    // Both targets, even though this phase only strikes targetA: a target the
    // earlier phases destroyed would otherwise drop out of the frame, and the
    // camera would jump to a tighter box in the middle of the recording.
    await ensureTarget('targetA', targetA, tilesA);
    await ensureTarget('targetB', targetB, tilesB);
    // One tile along the edge toward the target lane: the Move order is
    // what drops Boris' target and breaks the laser channel. The tile is inside
    // the box that was framed at the start, so re-staging with it in the extra
    // tiles recomputes the SAME zoom and pan -- the camera does not move, and
    // `clear`/`visible` are re-asserted for the tile Boris will stand on.
    const moveTile = at(18 + 2 * inward, 9 + 6 * alongSign);
    stage = await stageCamera([moveTile]);
    expect(stage.revealed.clear, "Boris' destination tile is out of the shroud with everyone else", stage.revealed);
    expect(stage.framed.visible, "and the frame still holds the whole cast plus that tile", stage.framed);
    expectNoShroudOnScreen('after re-staging for phase 5');
    expect(inFramedBox(moveTile, stage.framed.box), 'the tile Boris walks to is inside the framed box',
        { moveTile, box: stage.framed.box });
    await castSelect(page, ['boris', 'targetA']);
    const launched5 = await launch(page, 'targetA', log);
    // Fly in until every plane is on the visible map but none is inside
    // BREAK_MIN_TILES, so nothing has begun its run when the channel goes.
    const approach5 = await sample(page, strikeProbe, {
        every: APPROACH_POLL_MS, times: 20, arg: ['targetA', MISSILE_TYPE],
        until: (row) => row.planes > 0
            && row.planeTiles.every((tile) => tilesOut(tile, targetA.centre) <= BREAK_MAX_TILES),
    });
    const before5 = approach5[approach5.length - 1];
    const outAtBreak = before5.planeTiles.map((tile) => tilesOut(tile, targetA.centre));
    expect(before5.planes > 0 && outAtBreak.every((distance) => distance >= BREAK_MIN_TILES),
        `every plane is still at least ${BREAK_MIN_TILES} tiles out when the channel breaks -- clear of the release range (4)`,
        { tilesOut: outAtBreak, planeTiles: before5.planeTiles, targetCentre: targetA.centre });
    expect(before5.marked === true && before5.retreating.every((flag) => flag === false),
        'the target is still marked and no plane is retreating yet', before5);
    const cruise5 = PLANE_SPEED_LEPTONS;
    log(`  plane speeds before the break ${JSON.stringify(before5.speeds)} leptons a tick ([BPLN] Speed=16 -> ${PLANE_SPEED_LEPTONS})`);
    const ids5 = await castIds(page);
    // Weapons stay ON: if Boris re-acquired the abandoned building on his
    // own, `canStartMission`'s `target !== this.target` clause would re-point
    // the very planes this phase watches leave (AC-20). NAPSYA is
    // `Insignificant=yes` with no `ThreatPosed`, which SPEC-TGT-6 keeps out of
    // every passive scan.
    // Every target Boris takes from here on is logged with the call site that
    // set it, so a red AC-20 names the path that re-acquired the building.
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        const trait = cast.boris.attackTrait;
        const own = trait.setCurrentTarget;
        window.__e2eBorisTargets = [];
        trait.setCurrentTarget = function (obj, target, game) {
            window.__e2eBorisTargets.push({
                tick: cast.game.currentTick, target: target?.obj?.id ?? null, name: target?.obj?.name ?? null,
                from: (new Error().stack ?? '').split(String.fromCharCode(10)).slice(2, 6).map((line) => line.trim()),
            });
            return own.call(this, obj, target, game);
        };
        return true;
    });
    await orderUnits(page, [ids5.boris], OrderType.Move, moveTile.rx, moveTile.ry);
    const broke5 = await page.evaluate(() => {
        const cast = window.__e2eCast;
        return {
            tick: cast.game.currentTick,
            borisTile: `${cast.boris.tile.rx},${cast.boris.tile.ry}`,
            hp: cast.targetA.healthTrait.getHitPoints(),
            borisArmed: !cast.boris.attackTrait.isDisabled?.(),
        };
    });
    log(`  Move order issued at tick ${broke5.tick} to ${moveTile.rx},${moveTile.ry}; ${JSON.stringify(broke5)}`);
    await caption(page, 'AC-18, AC-19, AC-20 channel broken: Boris walked away, weapons on\nevery MiG turns where it is for the owner edge; no stop, no return to the building');
    // The turn is sampled at FAST_POLL_MS (~0.6 tiles of travel per poll, not
    // ~2), then the egress off the map goes back on the phases' own grid.
    const turn5 = await sample(page, strikeProbe, {
        every: FAST_POLL_MS, times: 80, arg: ['targetA', MISSILE_TYPE],
        until: (row) => row.planes === 0,
    });
    const egress5 = await sample(page, strikeProbe, {
        every: POLL_MS, times: STRIKE_POLLS, arg: ['targetA', MISSILE_TYPE],
        until: (row, rows) => rows.length > 2 && row.planes === 0,
    });
    await caption(page, 'Designation AC-4: moving Boris clears the target and beam');
    const cleared = await page.evaluate(beamFrame);
    expect(cleared.count === 0, 'AC-4 no beam after the target clears', cleared);
    const after5 = [...turn5, ...egress5];
    const strike5 = [...launched5, ...approach5, ...after5];
    table('  the strike after the channel broke', strike5, COLUMNS_BREAK);
    const log5 = await dropLog(page);
    log(`  sounds ${JSON.stringify(log5.sounds)}; hits ${JSON.stringify(log5.hits)}; fires ${JSON.stringify(log5.fires)}`);
    const borisAfter = await page.evaluate(() => {
        const boris = window.__e2eCast.boris;
        return {
            rx: boris.tile.rx, ry: boris.tile.ry,
            target: boris.attackTrait.currentTarget?.obj?.id ?? null,
            armed: !boris.attackTrait.isDisabled?.(),
        };
    });
    log(`  Boris ended at ${borisAfter.rx},${borisAfter.ry} (ordered to ${moveTile.rx},${moveTile.ry}), target ${borisAfter.target}, armed ${borisAfter.armed}`);
    const borisTargets5 = await page.evaluate(() => {
        const cast = window.__e2eCast;
        delete cast.boris.attackTrait.setCurrentTarget;
        const out = window.__e2eBorisTargets;
        delete window.__e2eBorisTargets;
        return out;
    });
    log(`  targets Boris took after the break order: ${JSON.stringify(borisTargets5)}`);
    expect(inFramedBox(borisAfter, stage.framed.box), 'Boris walked to a tile inside the framed box',
        { borisAfter, box: stage.framed.box });

    const axis5 = laneIsColumn ? 'ry' : 'rx';
    const series5 = laneSeries(strike5, axis5);
    // The tick the teardown ran on: the mark clears in the same `clearTarget`
    // call that sends the planes home.
    const unmarked5 = after5.find((row) => row.marked !== true);
    expect(!!unmarked5, 'the mark is cleared when the channel breaks',
        { marked: after5.map((row) => row.marked).slice(0, 12) });
    const teardownTick = unmarked5 ? unmarked5.tick : broke5.tick;
    log(`  mark cleared at tick ${teardownTick}, ${teardownTick - broke5.tick} ticks after the break order`);
    const afterTeardown = after5.filter((row) => row.tick >= teardownTick && row.planes > 0);
    /**
     * AC-20: Boris has his weapons the whole time. The abandoned building takes
     * no missile, the strike never takes it back as its target, and every
     * plane stays retreating until it is gone -- `resetTarget` would lift the
     * flag on a re-pointed plane.
     */
    const repointed5 = afterTeardown.filter((row) => row.strikeTarget !== null || row.retreating.some((flag) => flag !== true));
    expect(broke5.borisArmed && repointed5.length === 0,
        'AC-20 with Boris armed, no plane is re-pointed at the building: no strike target, every plane retreating, at every sample',
        { borisArmed: broke5.borisArmed, repointed: repointed5.map((row) => ({ tick: row.tick, strikeTarget: row.strikeTarget, retreating: row.retreating })).slice(0, 8) });
    const missiles5 = log5.hits.filter((hit) => hit.name === TARGET_TYPE && hit.tick > broke5.tick && hit.damage >= 100);
    expect(missiles5.length === 0, 'AC-20 the abandoned target takes no missile after the break',
        { breakTick: broke5.tick, hits: log5.hits });
    const hpAfterBreak = [...new Set(after5.map((row) => row.hp))];
    expect(hpAfterBreak.length === 1 && hpAfterBreak[0] === broke5.hp,
        'AC-20 and its hit points never move from the break onward',
        { atBreak: broke5.hp, series: hpAfterBreak });
    const turns = [...series5.entries()].map(([id, points]) => ({ id, ...reversal(points, broke5.tick, inward, teardownTick) }));
    log(`  lane axis ${axis5}, inbound sign ${inward}; per plane (reported) ${JSON.stringify(turns)}`);
    expect(turns.length > 0 && turns.every((turn) => turn.inboundSteps > 0),
        'every plane was flying INTO the map before the break', { turns });
    /**
     * AC-18: every plane is sent to a cell just outside the usable area
     * (`MapBounds.getLocalSize()`, retail's VisibleRect) across the side the
     * team came in over -- the side nearest the lane's spawn cell, computed
     * here from the lane the framing predicted, not read off the trait. Retail
     * draws that cell anywhere along the side (PickCellOnEdge @0x4AA440), so a
     * plane near the side may fly along it rather than straight back; the
     * lane-axis numbers above are reported, not asserted.
     */
    const local5 = stage.lanes.targetA.local;
    const spawn5 = stage.lanes.targetA.spawnDxDy;
    const { side: side5, acrossSide } = ownerEdge(stage.lanes.targetA);
    const firstAfter5 = afterTeardown[0];
    const destinations5 = firstAfter5 ? firstAfter5.planeIds.map((id, index) => ({ id, ...firstAfter5.destinations[index] })) : [];
    log(`  entry side ${['top', 'right', 'bottom', 'left'][side5]} (spawn dx/dy ${JSON.stringify(spawn5)}, local ${JSON.stringify(local5)}); `
        + `retreat destinations ${JSON.stringify(destinations5)}`);
    expect(destinations5.length > 0 && destinations5.every((destination) => destination.dx !== undefined && acrossSide(destination)),
        `AC-18 on the first sample after the teardown every plane flies to a cell just outside the usable area across the side it came in over (${['top', 'right', 'bottom', 'left'][side5]})`,
        { side: side5, local: local5, destinations: destinations5 });
    const distanceInside = ({ dx, dy }) => [dy - local5.y, local5.x + local5.width - dx, local5.y + local5.height - dy, dx - local5.x][side5];
    const endings5 = turns.map((turn) => {
        const rows = afterTeardown.filter((row) => row.planeIds.includes(turn.id));
        const lastRow = rows[rows.length - 1];
        const index = lastRow ? lastRow.planeIds.indexOf(turn.id) : -1;
        // One poll of flight (12 ticks at cruise is 2 tiles) can lie between the last sample and the edge.
        const inside = index >= 0 ? distanceInside(lastRow.planeDxDy[index]) : null;
        return { id: turn.id, lastTick: lastRow?.tick ?? null, inside,
            offDestination: index >= 0 ? lastRow.destinations[index]?.leptons ?? null : null };
    });
    expect(endings5.every((ending) => ending.offDestination !== null && (ending.offDestination <= 3 * 256 || ending.inside <= 6)),
        'AC-18 and every plane was last seen within 3 tiles of that cell, or of the edge it circles over (5.5bd AC-3)',
        { endings: endings5 });
    /**
     * AC-19, the live half (the unit test over real MoveTask ticks is the
     * other): from the teardown on, no plane has a cancelling task -- the
     * retreat re-targets the running move instead of cancelling it -- and no
     * plane brakes. A cancelled move flies WingedLocomotor's cancel branch,
     * which heads for the plane's own tile and slows into it.
     */
    expect(afterTeardown.length > 0 && afterTeardown.every((row) => row.cancelling.every((flag) => flag === false)),
        'AC-19 no plane has a cancelled (stop-manoeuvre) task at any sample after the teardown',
        { cancelling: afterTeardown.map((row) => ({ tick: row.tick, cancelling: row.cancelling })).slice(0, 12) });
    // FlyBy: no exception near the retreat cell, nor for one inside the turning circle.
    const cruiseSpeeds5 = afterTeardown.flatMap((row) => row.speeds);
    const minSpeed5 = Math.min(...cruiseSpeeds5);
    expect(cruiseSpeeds5.length > 0 && minSpeed5 >= cruise5 * 0.99,
        `AC-19, 5.5bd AC-3 and no plane slows below cruise (${cruise5}) on its way out -- the minimum was ${minSpeed5}`,
        { cruise: cruise5, samples: cruiseSpeeds5.length, minimum: minSpeed5 });
    const last5 = strike5[strike5.length - 1];
    expect(last5.planes === 0 && !last5.onMission, 'every plane left the map and the strike is over',
        { planes: last5.planes, onMission: last5.onMission, tick: last5.tick });
    expect(last5.dissolve !== null && last5.dissolve >= turns.reduce((latest, turn) => Math.max(latest, turn.lastSeenTick), 0),
        'the recharge clock is stamped once the last plane is gone (SPEC-AIR-10)',
        { dissolve: last5.dissolve, lastPlaneSeen: turns.map((turn) => turn.lastSeenTick) });
    expect(borisAfter.target !== targetA.id, 'Boris himself did not take the abandoned building back as his target',
        { borisTarget: borisAfter.target, targetA: targetA.id });
    log(`  inward excursion from the teardown tick (tiles along the lane; reported, not bounded: retail turns the plane where it is): `
        + `${JSON.stringify(turns.map((turn) => ({ id: turn.id, excursion: turn.excursion, reverseTicks: turn.reversedAt === null ? null : turn.reversedAt - broke5.tick })))}`);
    reportTimings('broken channel', log, log5, strike5, ELITE_RECHARGE);
    log(`  break order at tick ${broke5.tick}, ${broke5.tick - (log5.spawns[0]?.tick ?? broke5.tick)} ticks after the team spawned`);
    const flight5 = last5.tick - broke5.tick;
    log(`  broken channel: break at tick ${broke5.tick}, last plane gone at tick ${last5.tick} `
        + `(${flight5} ticks = ${seconds(flight5)} s at speed 6); reversal took `
        + `${JSON.stringify(turns.map((turn) => (turn.reversedAt === null ? null : turn.reversedAt - broke5.tick)))} ticks per plane`);

    } else log('  phase 5 skipped (E2E_AIR_PHASES)');

    // ------------------------------------------------------------- phase 6
    if (PHASES.has(6)) {
    section('phase 6: the run fires a real missile (AC-16; SPEC-AIR-31)');
    await caption(page, 'Boris airstrike -- AC-16, AC-22 the MiGs fire a real missile\nAirToGroundMissile from PrimaryFireFLH=25,100,0, Maverick3 WeaponFire, 375 hp per hit');
    const fresh6 = await ensureBoris();
    if (!fresh6) await untilReady(page, 'targetA', ELITE_RECHARGE);
    await ensureTarget('targetA', targetA, tilesA);
    await ensureTarget('targetB', targetB, tilesB);
    await castSelect(page, ['boris', 'targetA']);
    // The target cell the release distance is measured to, read while the
    // building still stands (the run destroys it).
    const centre6 = (await addToCast(page, 'targetA', (await castIds(page)).targetA)).centre;
    const launched6 = await launch(page, 'targetA', log);
    // FAST_POLL_MS, not POLL_MS: the projectile has to be caught in the air.
    const run6 = await sample(page, strikeProbe, {
        every: FAST_POLL_MS, times: FAST_POLLS, arg: ['targetA', MISSILE_TYPE],
        until: (row, rows) => rows.length > 2 && !row.onMission && row.planes === 0,
    });
    const strike6 = [...launched6, ...run6];
    table('  the bombing run, sampled every 60 ms', strike6, COLUMNS);
    const log6 = await dropLog(page);
    log(`  missiles spawned ${JSON.stringify(log6.missiles)}; fires ${JSON.stringify(log6.fires)}; hits ${JSON.stringify(log6.hits)}`);
    const inTheAir = strike6.filter((row) => row.missiles > 0);
    expect(inTheAir.length > 0, `a live ${MISSILE_TYPE} was on the map on at least one sample of the run`,
        {
            samplesWithMissile: inTheAir.length,
            maxAtOnce: Math.max(0, ...strike6.map((row) => row.missiles)),
            ticks: inTheAir.map((row) => row.tick),
            ids: inTheAir.map((row) => row.missileIds),
            spawnedOnTheBus: log6.missiles.length,
        });
    const fires6 = log6.fires.filter((fire) => fire.weapon === STRIKE_WEAPON);
    expect(fires6.length > 0, `a WeaponFire event named ${STRIKE_WEAPON} came off a BPLN (Report=MigAttack hangs off it)`,
        { fires: log6.fires });
    const hits6 = log6.hits.filter((hit) => hit.name === TARGET_TYPE && hit.damage >= 100);
    expect(hits6.length >= 2 && hits6.every((hit) => hit.damage === EXPECTED_HIT),
        `every hit still takes ${EXPECTED_HIT} hp (750 at 50 % vs concrete)`,
        { hits: hits6, fires: fires6.length, missiles: log6.missiles.length });
    expect(fires6.length >= hits6.length, 'every hit is preceded by a fire event -- no damage without a shot',
        { fires: fires6.length, hits: hits6.length });
    /**
     * AC-22: each missile appears at the plane's position plus PrimaryFireFLH
     * rotated by the plane's heading. The heading is read off the plane's
     * velocity (it flies straight through its run), not off the facing code
     * the muzzle uses, so the check is the rule and not the implementation.
     */
    const flh6 = log6.missiles.filter((missile) => missile.firer?.name === 'BPLN').map((missile) => {
        const dx = missile.at.x - missile.firer.at.x;
        const dz = missile.at.z - missile.firer.at.z;
        const speed = Math.hypot(missile.firer.velocity.x, missile.firer.velocity.z);
        const hx = missile.firer.velocity.x / speed;
        const hz = missile.firer.velocity.z / speed;
        return {
            id: missile.id, tick: missile.tick, speed: Number(speed.toFixed(2)),
            forward: Number((dx * hx + dz * hz).toFixed(1)),
            lateral: Number((dx * -hz + dz * hx).toFixed(1)),
            height: Number((missile.at.y - missile.firer.at.y).toFixed(1)),
        };
    });
    log(`  missile spawn offsets in the plane's heading frame (leptons): ${JSON.stringify(flh6)}`);
    expect(flh6.length > 0 && flh6.every((entry) => entry.speed > 0
        && Math.abs(entry.forward - FIRE_FLH.forward) <= FLH_TOLERANCE_LEPTONS
        && Math.abs(Math.abs(entry.lateral) - FIRE_FLH.lateral) <= FLH_TOLERANCE_LEPTONS),
    `AC-22 every missile spawns ${FIRE_FLH.forward} leptons ahead of the plane and ${FIRE_FLH.lateral} to one side (PrimaryFireFLH=25,100,0, `
        + `within ${FLH_TOLERANCE_LEPTONS})`, { offsets: flh6 });
    expectReleaseAtRange('bombing run', log6, centre6);
    reportTimings('bombing run', log, log6, strike6, ELITE_RECHARGE);
    const firstFire = fires6[0];
    const firstHit = hits6[0];
    log(`  first Maverick3 fire at tick ${firstFire.tick}, first missile spawned at tick ${log6.missiles[0]?.tick}, `
        + `first hit at tick ${firstHit.tick} (${firstHit.tick - firstFire.tick} ticks = ${seconds(firstHit.tick - firstFire.tick)} s of flight at speed 6)`);

    } else log('  phase 6 skipped (E2E_AIR_PHASES)');

    // ------------------------------------------------------------- cleanup
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        const game = cast.game;
        for (const key of ['targetA', 'targetB']) {
            const target = cast[key];
            if (target && !target.isDestroyed && target.isSpawned) game.destroyObject(target, undefined, true);
        }
        for (const plane of game.getWorld().getAllObjects().filter((object) => object.name === 'BPLN' && object.isSpawned)) {
            game.unspawnObject(plane);
        }
        // Boris survives when phase 4 is skipped; the log's three bus handlers
        // would otherwise outlive the scenario.
        const boris = cast.boris;
        if (boris && !boris.isDestroyed && boris.isSpawned) game.unspawnObject(boris);
        for (const unsubscribe of window.__e2eAir?.unsubscribers ?? []) unsubscribe();
        delete window.__e2eAir;
        return true;
    });
}
