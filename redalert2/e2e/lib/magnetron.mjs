// One row of the sim state the Magnetron scenarios build their tables from:
// the victim's health, elevation, fate and cell membership, the hold link,
// where the Magnetron's turret is pointing, and the Magnetron's veterancy.
//
// The cast is `window.__e2eCast` (lib/game.mjs `spawnCast`) with a `lifter` and
// a `victim`; the sim objects never cross the bridge.

import * as THREE from 'three';

export const magnetronState = (page) => page.evaluate(() => {
    const { lifter, victim, game } = window.__e2eCast;
    const occupation = game.map.tileOccupation;
    return {
        t: game.currentTick,
        // A destroyed victim keeps its handle: Game.destroyObject ends in
        // obj.dispose(), but GameObject.dispose() only disposes the traits and
        // empties the tick cache -- isSpawned, isDestroyed, tile and position
        // stay readable, so the probe survives the kill; the health trait reads
        // 0 then, and `dead` says which of the two it is.
        hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
        dead: !victim.isSpawned || !!victim.isDestroyed,
        // The landing cell's terrain, for the fate the drop decides by it.
        land: victim.tile.landType,
        elev: +victim.position.tileElevation.toFixed(3),
        zone: victim.zone,
        held: !!victim.magnetizedTrait?.isActive(),
        beam: victim.magnetizedTrait?.getLifter()?.id ?? null,
        // The hold must not evict the victim from its cell: Warhead.detonate
        // collects victims from the raw per-cell set, so a lifted tank that is
        // in no cell is unreachable by every warhead in the game.
        inCell: occupation.getObjectsOnTile(victim.tile).includes(victim),
        inGroundLayer: occupation.getGroundObjectsOnTile(victim.tile).includes(victim),
        vic: [victim.tile.rx, victim.tile.ry],
        lift: [lifter.tile.rx, lifter.tile.ry],
        turret: +(lifter.turretTrait?.facing ?? -1).toFixed(1),
        hull: +lifter.direction.toFixed(1),
        target: lifter.attackTrait?.currentTarget?.obj?.id ?? null,
        magnetronVictim: lifter.magnetronVictim?.id ?? null,
        tasks: lifter.unitOrderTrait.getTasks().length,
        // The Magnetron's own record: a drop that kills a hostile is its kill.
        // `xp` is VeteranTrait's private field, read raw for the table.
        xp: lifter.veteranTrait?.xp ?? null,
        vet: lifter.veteranLevel,
    };
});

/** Shortest angular distance between two facings, in degrees. */
export const arc = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Watch the pull from inside the page and Stop the Magnetron on the FIRST
 * sample that has the victim held over a foundation cell of the cast member
 * `overKey` (a building's cells are its whole foundation) at elevation above
 * `minElev` -- the watch and the Stop run in one evaluate, so no bridge
 * round-trip sits between seeing the crossing and ending it. Samples every
 * ~15 ms (about one tick at speed 6); returns the sample that fired (`stopped`,
 * null when `maxMs` ran out or the victim died first), the last `keep`
 * samples, how many were taken, and the cells the victim was seen over -- the
 * geometry a failure line needs.
 */
export const stopWhenOver = (page, overKey, { maxMs = 30_000, keep = 10, minElev = 2 } = {}) =>
    page.evaluate(async ([key, budget, tail, floor]) => {
        const { lifter, victim, game } = window.__e2eCast;
        const under = window.__e2eCast[key];
        if (!under) throw new Error(`stopWhenOver: no cast member '${key}'`);
        const foundation = under.getFoundation?.() ?? { width: 1, height: 1 };
        const cells = new Set();
        for (let dx = 0; dx < (foundation.width ?? 1); dx++) {
            for (let dy = 0; dy < (foundation.height ?? 1); dy++) {
                cells.add(`${under.tile.rx + dx},${under.tile.ry + dy}`);
            }
        }
        const read = () => ({
            t: game.currentTick,
            held: !!victim.magnetizedTrait?.isActive(),
            elev: +victim.position.tileElevation.toFixed(3),
            vic: [victim.tile.rx, victim.tile.ry],
            lift: [lifter.tile.rx, lifter.tile.ry],
            hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
            dead: !victim.isSpawned || !!victim.isDestroyed,
            over: cells.has(`${victim.tile.rx},${victim.tile.ry}`),
        });
        const recent = [];
        const seen = new Set();
        let taken = 0;
        const started = performance.now();
        while (performance.now() - started < budget) {
            const state = read();
            taken++;
            seen.add(state.vic.join(','));
            recent.push(state);
            if (recent.length > tail) recent.shift();
            if (state.dead) break;
            if (state.held && state.over && state.elev > floor) {
                lifter.unitOrderTrait.cancelAllTasks();
                return { stopped: state, recent, taken, seen: [...seen], cells: [...cells] };
            }
            await new Promise((resolve) => setTimeout(resolve, 15));
        }
        return { stopped: null, recent, taken, seen: [...seen], cells: [...cells] };
    }, [overKey, maxMs, keep, minElev]);

/** Add an already-spawned object (a `spawnOnTile` building) to the page-side cast. */
export const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
    return {
        key: name, id: object.id, name: object.name, owner: object.owner?.name,
        tile: { rx: object.tile.rx, ry: object.tile.ry },
        foundation: { width: foundation.width, height: foundation.height },
    };
}, [key, id]);

/**
 * A building's hit points and the landing arithmetic the sim would apply to it:
 * [CombatDamage] FallingDamageMultiplier and CurrentStrengthDamage read from the
 * rules, never hard-coded.
 */
export const buildingState = (page, key) => page.evaluate((name) => {
    const { game } = window.__e2eCast;
    const building = window.__e2eCast[name];
    const combat = game.rules.combatDamage;
    return {
        t: game.currentTick,
        id: building.id,
        name: building.name,
        strength: building.rules.strength,
        hp: building.isDestroyed ? 0 : building.healthTrait.getHitPoints(),
        dead: !building.isSpawned || !!building.isDestroyed,
        at: [building.tile.rx, building.tile.ry],
        multiplier: combat.fallingDamageMultiplier,
        currentStrengthDamage: combat.currentStrengthDamage,
        crushWarhead: combat.crushWarhead,
    };
}, key);

/**
 * Record every hit and every heal a building takes, in-page, from now on:
 * wraps `healthTrait.inflictDamage(amount, source, world)` and
 * `healBy(amount, source, world)` (HealthTrait.ts) on the cast member `key`
 * and pushes `{ amount, tick, source }` onto
 * `window.__buildingDamage[key].hits` / `.heals` before calling through, so
 * several spied buildings keep separate records. Why an event and not an hp
 * diff: the AI house repairs its damaged building (AutoRepairTrait, 8 hp a
 * step), so an hp read a bridge poll after the touchdown is the landing minus
 * however many repair steps have run -- measured 2026-09-05 as 750 -> 368 for
 * a 400-hp drop. The hit itself is one number that no repair can blur.
 */
export const spyBuildingDamage = (page, key) => page.evaluate((name) => {
    const building = window.__e2eCast[name];
    if (!building) throw new Error(`spyBuildingDamage: no cast member '${name}'`);
    const game = window.__e2eCast.game;
    const health = building.healthTrait;
    const hits = [];
    const heals = [];
    window.__buildingDamage = { ...(window.__buildingDamage ?? {}), [name]: { hits, heals } };
    // A landing hit arrives with the Magnetron's attack-source record
    // ({ player, weapon, obj }), a repair heal with the building itself.
    const label = (source) => source?.name ?? source?.rules?.name ?? source?.obj?.name
        ?? (source ? String(source) : 'none');
    const inflict = health.inflictDamage;
    const heal = health.healBy;
    health.inflictDamage = function (amount, source, world) {
        hits.push({ amount, tick: game.currentTick, source: label(source) });
        return inflict.call(this, amount, source, world);
    };
    health.healBy = function (amount, source, world) {
        heals.push({ amount, tick: game.currentTick, source: label(source) });
        return heal.call(this, amount, source, world);
    };
    return { key: name, id: building.id, tick: game.currentTick };
}, key);

/** The hits and heals `spyBuildingDamage` has recorded for cast member `key` so far. */
export const buildingHits = (page, key) => page.evaluate((name) => {
    const record = window.__buildingDamage?.[name];
    if (!record) throw new Error(`buildingHits: cast member '${name}' was never spied (spyBuildingDamage first)`);
    return { hits: [...record.hits], heals: [...record.heals] };
}, key);

/**
 * The blending constants the band's material must carry, imported from the same
 * `three` package the app is bundled from (`redalert2/node_modules/three`,
 * resolved here node-side) rather than mirrored as numbers, so a renumbering
 * upstream cannot desync the check -- the rule `lib/game.mjs` follows for the
 * engine's own enums. Retail's magnetic wave multiplies the background it
 * covers -- dst * src + dst * 1 -- which is CustomBlending with DstColor/One
 * (MagneticWaveFx.createObject).
 */
export const BLEND = {
    custom: THREE.CustomBlending,
    add: THREE.AddEquation,
    dstColor: THREE.DstColorFactor,
    one: THREE.OneFactor,
};

/**
 * Every magnetic wave the world scene currently holds, ONE ROW PER BAND.
 *
 * A band is a `MagneticWaveFx` renderable in `worldScene.getChildren()`, not a
 * mesh: `MagneticWaveFx.createObject` draws the same quad TWICE out of one
 * group named `fx_magwave` (the pair applies retail's gain, which a single
 * dst * (1 + s) pass cannot reach), so counting meshes counts every band
 * double. The renderable is what carries the animation state as well --
 * `getProgress()`, `getPhase()`, `getEndpoints()` -- and reaching it through
 * the scene graph is impossible, the group holds no back-reference.
 *
 * Since round 7 the count is `=== 1` per firer, never `>= 1`: the registry
 * (`MagnetronWave.ts`) refuses a second wave while the firer's first one lives,
 * retracting included, and the band is a LINK that stands for the whole attack
 * instead of a per-shot flash. The old `MagnetBeamPlugin` band is gone.
 *
 * `ending` comes from the fx's own flag (a TypeScript `private` is a plain
 * runtime property, and the scenarios run against the un-minified dev server);
 * `tail > 0` is the fallback, and it is the same fact one frame later.
 *
 * `color` stays in the row and is now `null` by design: the shader has no
 * `uColor` uniform any more -- retail's wave has no colour of its own and never
 * reads MagnaBeamColor (SPEC-MAG-75). MagnaBeamColor is still reported, so a
 * regression that re-introduces a tint is visible in the same table.
 */
const readBeams = () => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const scene = debug.worldScene;
    // A MagneticWaveFx by shape: the three read-only accessors it alone has.
    const isWave = (child) => !!child
        && typeof child.getProgress === 'function'
        && typeof child.getPhase === 'function'
        && typeof child.getEndpoints === 'function';
    const bands = (scene?.getChildren?.() ?? []).filter(isWave);
    const round = (vector) => vector
        ? [+vector.x.toFixed(1), +vector.y.toFixed(1), +vector.z.toFixed(1)]
        : null;
    const waves = bands.map((fx) => {
        const group = fx.get3DObject?.();
        const mesh = group?.children?.[0];
        const material = mesh?.material ?? null;
        const progress = fx.getProgress();
        const endpoints = fx.getEndpoints();
        // Retail's argument order (SPEC-MAG-91): near is the target of a vehicle
        // and the muzzle otherwise; the band grows from it.
        const near = endpoints?.near ?? null;
        const far = endpoints?.far ?? null;
        const span = near && far
            ? Math.round(Math.hypot(far.x - near.x, far.y - near.y, far.z - near.z))
            : null;
        return {
            uuid: group?.uuid ?? null,
            visible: group ? group.visible : false,
            // The group is the band; two meshes share one geometry and material.
            meshes: group?.children?.length ?? 0,
            named: group?.name ?? null,
            head: +progress.head.toFixed(3),
            tail: +progress.tail.toFixed(3),
            ending: typeof fx.ending === 'boolean' ? fx.ending : progress.tail > 0,
            phase: +fx.getPhase().toFixed(1),
            blending: material?.blending ?? null,
            blendSrc: material?.blendSrc ?? null,
            blendDst: material?.blendDst ?? null,
            blendEquation: material?.blendEquation ?? null,
            depthHeight: material?.uniforms?.uDepthHeight?.value ?? null,
            color: material?.uniforms?.uColor?.value
                ? { ...material.uniforms.uColor.value }
                : null,
            near: round(near),
            far: round(far),
            length: span,
        };
    });
    return {
        t: game.currentTick,
        waves,
        // The scene-graph count of `fx_magwave` GROUPS, as a cross-check on the
        // renderable count above: they must agree once every band has had a
        // frame to build its object.
        groups: (() => {
            let found = 0;
            const walk = (object) => {
                if (object.name === 'fx_magwave') found++;
                object.children?.forEach(walk);
            };
            const root = debug.worldScene?.scene ?? null;
            if (root) walk(root);
            return found;
        })(),
        magnaBeamColor: [...game.rules.audioVisual.magnaBeamColor],
    };
};

/**
 * One reading of the bands, right now. Playwright serialises the probe and runs
 * it in the page; `beamCountPerTick` re-creates the same source inside its own
 * loop, so the two share one implementation instead of two copies drifting
 * apart.
 */
export const beamState = (page) => page.evaluate(readBeams);

/**
 * Sample the bands ONE ROW PER GAME TICK, entirely in-page (like
 * `stopWhenOver`): a bridge round-trip per tick cannot keep up with 60 ticks/s
 * at speed 6, and the count assertion is about every tick, not about every
 * quarter second. Wrap update while observing, including ticks in a single render frame.
 *
 * A row is `{ tick, count, groups, head, tail, ending, phase, near, far }` -- the state of
 * the FIRST band (there must never be a second) and the scene-graph group count
 * next to the renderable count, so a row that disagrees says which side moved.
 * `phase` is the fx's WaveEC, which is the ripple's phase: it walks down one a
 * frame and is reset 20 -> 64, so a building attack can show the ripple
 * advancing without reading a pixel.
 *
 * `waitFor` ms is how long the loop may wait for the FIRST band before it
 * starts counting: an attack order on a target out of weapon range spends
 * seconds driving into range, and a series that began at the order would be
 * mostly empty rows. The first row is then the tick the band appeared -- the
 * tick "the first 40 of the pull" is counted from -- and an attack that never
 * drew one comes back as an empty series the scenario fails on. `limit` ms
 * bounds the rest of the wall clock, so a run whose ticks stop advancing ends
 * as a short series rather than a hang.
 *
 * The function is handed to the page as source and rebuilt there by both
 * `beamCountPerTick` and `attackAndSample`, so the two share one loop.
 */
export const sampleBeams = async (read, game, wanted, waitFor, limit, scene) => {
    const rows = [];
    const update = game.update;
    const afterRender = scene?.onAfterRender;
    let timer;
    try {
        await new Promise((resolve, reject) => {
            timer = setTimeout(resolve, waitFor || limit);
            const record = () => {
                try {
                    const state = read();
                    const first = state.waves[0];
                    if (!rows.length && waitFor) {
                        if (!first) return;
                        clearTimeout(timer);
                        timer = setTimeout(resolve, limit);
                    }
                    rows.push({
                        tick: state.t, count: state.waves.length, groups: state.groups,
                        head: first?.head ?? null, tail: first?.tail ?? null,
                        ending: first?.ending ?? null, phase: first?.phase ?? null,
                        near: first?.near ?? null, far: first?.far ?? null,
                    });
                    if (state.t - rows[0].tick >= wanted) resolve();
                } catch (error) {
                    reject(error);
                }
            };
            // A render may follow several ticks. Pin its count to the last tick it drew.
            if (scene) scene.onAfterRender = function (...args) {
                afterRender.apply(this, args);
                const row = rows.at(-1);
                if (!row || row.tick !== game.currentTick) return;
                try {
                    const groups = read().groups;
                    // Preserve any mismatch even if another render draws the same tick.
                    if (row.renderedGroups === undefined || groups !== row.count) row.renderedGroups = groups;
                } catch (error) {
                    reject(error);
                }
            };
            game.update = function (...args) {
                const result = update.apply(this, args);
                if (rows.at(-1)?.tick !== game.currentTick
                    && (!rows.length || game.currentTick - rows[0].tick <= wanted)) record();
                return result;
            };
            record();
        });
    } finally {
        clearTimeout(timer);
        game.update = update;
        if (scene) scene.onAfterRender = afterRender;
    }
    return rows;
};

/** `sampleBeams` for `ticks` ticks starting now. */
export const beamCountPerTick = (page, ticks, { maxMs = 0, waitMs = 0 } = {}) => page.evaluate(
    async ([probe, loop, wanted, budget, waitFor]) => {
        const read = new Function(`return (${probe})`)();
        const sample = new Function(`return (${loop})`)();
        return sample(read, window.__ra2debug.game, wanted, waitFor, budget || wanted * 25 + 2000, window.__ra2debug.worldScene.scene);
    },
    [readBeams.toString(), sampleBeams.toString(), ticks, maxMs, waitMs],
);

/**
 * Force-fire cast member `who` at cast member `target` AND sample the bands in
 * that same evaluate, so no bridge round-trip sits between the order and the
 * first row.
 *
 * Why one call: measured 2026-09-07 -- ordering the attack from one evaluate
 * and starting the sampler from the next put the first row 31 frames after the
 * shot, with `head` already at 1. The opening frames are exactly the window the
 * two-band regression lived in (the per-shot wave and the hold plugin overlapped
 * for ~40 frames), so a criterion about them cannot be measured across a round
 * trip.
 *
 * `weapon: 'primary'` forces the primary the way `lib/game.mjs` `castAttack`
 * does -- right for the Magnetron against a vehicle (MagneticBeam, the lift).
 * `weapon: 'versus'` takes the sim's own pick (`AttackTrait.selectWeaponVersus`),
 * which against a building is the Magnetron's secondary, MagneShake; forcing the
 * primary there would fire the lift beam at something that cannot be lifted.
 *
 * Returns `{ attack, rows }`: the weapon as the game loaded it (ROF, Damage,
 * Verses against this target and the hit that follows from them -- never
 * hard-coded), and the per-tick series `sampleBeams` collected.
 */
export const attackAndSample = (page, who, target, ticks,
    { weapon = 'primary', waitMs = 0, maxMs = 0 } = {}) => page.evaluate(
    async ([names, probe, loop, wanted, budget, waitFor]) => {
        const read = new Function(`return (${probe})`)();
        const sample = new Function(`return (${loop})`)();
        const cast = window.__e2eCast;
        const game = cast.game;
        const attacker = cast[names.who];
        const victim = cast[names.target];
        if (!attacker || !victim) {
            throw new Error(`attackAndSample: no cast member '${names.who}' / '${names.target}'`);
        }
        const chosen = names.weapon === 'versus'
            ? (attacker.attackTrait.selectWeaponVersus(attacker, victim, game)
                ?? attacker.secondaryWeapon ?? attacker.primaryWeapon)
            : attacker.primaryWeapon;
        if (!chosen) throw new Error(`attackAndSample: '${names.who}' has no ${names.weapon} weapon`);
        attacker.unitOrderTrait.cancelAllTasks();
        attacker.unitOrderTrait.addTask(attacker.attackTrait.createAttackTask(
            game, victim, victim.tile, chosen, { force: true }));
        const rules = chosen.rules;
        // Warhead.computeDamage: what the health trait records is
        // floor(Damage x Verses vs the target's armour). `chosen.rof` is the
        // effective cooldown (veterancy, an occupied building), `rules.rof` the
        // ini key -- shot spacing is the first, the table prints both.
        const verses = chosen.warhead.versesAgainst(victim);
        const attack = {
            weapon: rules.name,
            rof: chosen.rof,
            rulesRof: rules.rof,
            damage: rules.damage,
            verses,
            expectedHit: Math.floor(rules.damage * verses),
            armor: victim.rules?.armor ?? null,
            isMagBeam: !!rules.isMagBeam,
            warhead: rules.warhead,
            range: chosen.range,
            primary: attacker.primaryWeapon?.rules?.name ?? null,
            secondary: attacker.secondaryWeapon?.rules?.name ?? null,
            tick: game.currentTick,
        };
        const rows = await sample(read, game, wanted, waitFor, budget || wanted * 25 + 2000, window.__ra2debug.worldScene.scene);
        return { attack, rows };
    },
    [{ who, target, weapon }, readBeams.toString(), sampleBeams.toString(), ticks, maxMs, waitMs],
);

/**
 * Stop cast member `who` and sample the bands in ONE evaluate. The retraction
 * lasts 20 frames, so a bridge round trip between the order and the sampler can
 * miss it, and a deadline counted from the first sampled row is not counted
 * from the Stop. Returns `{ stopTick, bandsAtStop, atStop, rows }`; `atStop` is
 * the world position of every cast member on the tick of the Stop, which the
 * frozen ends of the retracting band are compared against.
 */
export const stopAndSample = (page, who, ticks, { maxMs = 0 } = {}) => page.evaluate(
    async ([name, probe, loop, wanted, budget]) => {
        const read = new Function(`return (${probe})`)();
        const sample = new Function(`return (${loop})`)();
        const cast = window.__e2eCast;
        const bandsAtStop = read().waves.length;
        const stopTick = cast.game.currentTick;
        const atStop = Object.fromEntries(Object.entries(cast)
            .filter(([key, member]) => key !== 'game' && member?.position)
            .map(([key, member]) => {
                const p = member.position.worldPosition;
                return [key, [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)]];
            }));
        cast[name].unitOrderTrait.cancelAllTasks();
        const rows = await sample(read, cast.game, wanted, 0, budget || wanted * 25 + 2000);
        return { stopTick, bandsAtStop, atStop, rows };
    },
    [who, readBeams.toString(), sampleBeams.toString(), ticks, maxMs],
);

/**
 * In-page. What the band does to the pixels of the cast members `keys`, read in
 * ONE page task, so no tick runs between the renders.
 *
 * Per subject: `mask` = pixels the subject paints (band hidden, subject shown
 * against hidden); `covered` = mask pixels the band's quad reaches with its
 * depth test off; `scaled` = covered pixels the band really changes. `low` and
 * `high` repeat the read with the depth plane forced below and above the
 * subject, and show that the plane is what decides. `ground` is the same read
 * on covered pixels that no cast member paints.
 *
 * The verdict reads the subject's mask eroded by ONE pixel, 8-connected. The
 * canvas is multisampled (`Renderer.ts`, `antialias: true`, no render target),
 * so only a pixel the silhouette crosses can mix the hull with the ground behind
 * it, and the band rightly scales the ground's samples. A straight edge that
 * crosses a pixel leaves the neighbour across the clipped corner fully outside,
 * so one 8-connected step removes every mixed pixel and no more. `full` and
 * `wide` (no erosion, two steps) are reported next to it, so a verdict that
 * depends on the width is visible.
 */
export const bandPixelProbe = ([keys, margin, selectedBand]) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const canvasHeight = three.domElement.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;
    const groups = [];
    worldScene.scene.traverse((object) => { if (object.name === 'fx_magwave' && (!selectedBand || selectedBand === object)) groups.push(object); });
    if (groups.length !== 1) return { error: `expected one band, found ${groups.length}` };
    const band = groups[0];
    const material = band.children[0].material;
    const plane = material.uniforms.uDepthHeight;
    if (!plane) return { error: 'the band has no depth plane uniform' };
    const subjects = keys.map((key) => {
        const object = debug.renderableManager.getRenderableByGameObject(cast[key])?.get3DObject();
        if (!object) throw new Error(`bandPixelProbe: no 3D object for cast member '${key}'`);
        const ndc = cast[key].position.worldPosition.clone().project(worldScene.camera);
        return { key, object, y: cast[key].position.worldPosition.y, baseRow: (ndc.y + 1) / 2 * rect.height };
    });
    const actors = Object.entries(cast)
        .filter(([key, member]) => key !== 'game' && member?.position)
        .map(([, member]) => debug.renderableManager.getRenderableByGameObject(member)?.get3DObject())
        .filter(Boolean);
    const batches = worldScene.meshBatchManager;
    if (!batches?.updateMeshes) throw new Error('bandPixelProbe: no meshBatchManager.updateMeshes');
    const once = () => {
        worldScene.scene.updateMatrixWorld(false);
        batches.updateMeshes(worldScene.camera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        // The game's own path: in Scaled it goes through the exact zoom picture.
        debug.renderer.renderScene(worldScene);
        three.setScissorTest(false);
    };
    // The first draw after a toggle can show the previous batch state.
    const draw = () => {
        once();
        once();
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const differs = (a, b, i) => Math.max(
        Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 3;
    const savedPlane = plane.value;
    const savedDepthTest = material.depthTest;
    const savedStencil = material.stencilWrite;
    const savedOrder = band.renderOrder;
    const result = { plane: +savedPlane.toFixed(1), subjects: {} };
    try {
        const full = draw();
        // The coverage control includes hulls normally masked by stencil or depth.
        band.renderOrder = 999994;
        material.depthTest = false;
        material.stencilWrite = false;
        const cover = draw();
        band.renderOrder = savedOrder;
        material.depthTest = savedDepthTest;
        material.stencilWrite = savedStencil;
        band.visible = false;
        const bare = draw();
        const masks = new Map();
        const anyMask = new Uint8Array(bare.length / 4);
        for (const actor of actors) actor.visible = false;
        const noActors = draw();
        for (const actor of actors) actor.visible = true;
        for (let i = 0; i < bare.length; i += 4) {
            if (differs(bare, noActors, i)) anyMask[i / 4] = 1;
        }
        for (const subject of subjects) {
            subject.object.visible = false;
            const without = draw();
            subject.object.visible = true;
            const mask = new Uint8Array(bare.length / 4);
            for (let i = 0; i < bare.length; i += 4) {
                if (differs(bare, without, i)) mask[i / 4] = 1;
            }
            const erode = (from) => {
                const out = new Uint8Array(from.length);
                const w = rect.width;
                for (let n = w; n < from.length - w; n++) {
                    if (n % w === 0 || n % w === w - 1) continue;
                    out[n] = from[n] & from[n - 1] & from[n + 1] & from[n - w] & from[n + w]
                        & from[n - w - 1] & from[n - w + 1] & from[n + w - 1] & from[n + w + 1];
                }
                return out;
            };
            const one = erode(mask);
            masks.set(subject.key, { full: mask, one, two: erode(one) });
        }
        band.visible = true;
        // A pixel too dark for the gain to move it decides nothing.
        const coveredAt = (i) => differs(cover, bare, i);
        const share = (frame, mask, baseRow = 0) => {
            let covered = 0;
            let scaled = 0;
            let lowest = Infinity;
            let highest = -Infinity;
            for (let i = 0; i < bare.length; i += 4) {
                if (!mask(i / 4) || !coveredAt(i)) continue;
                covered++;
                if (differs(frame, bare, i)) {
                    scaled++;
                    const above = Math.floor(i / 4 / rect.width) - baseRow;
                    lowest = Math.min(lowest, above);
                    highest = Math.max(highest, above);
                }
            }
            return {
                covered, scaled, share: covered ? +(scaled / covered).toFixed(3) : null,
                // Device rows of the scaled pixels above the subject's own position.
                rows: scaled ? `${Math.round(lowest)}..${Math.round(highest)}` : '-',
            };
        };
        for (const subject of subjects) {
            const widths = masks.get(subject.key);
            const mask = widths.one;
            const reading = share(full, (n) => mask[n], subject.baseRow);
            const line = ({ covered, scaled, rows }) => `${scaled}/${covered} @${rows}`;
            const fullMask = share(full, (n) => widths.full[n], subject.baseRow);
            const wideMask = share(full, (n) => widths.two[n], subject.baseRow);
            let painted = 0;
            for (const flag of mask) painted += flag;
            plane.value = subject.y - margin;
            const low = share(draw(), (n) => mask[n]);
            plane.value = subject.y + margin;
            const high = share(draw(), (n) => mask[n]);
            plane.value = savedPlane;
            result.subjects[subject.key] = {
                y: +subject.y.toFixed(1), mask: painted, ...reading, low: low.share, high: high.share,
                full: line(fullMask), wide: line(wideMask), wideScaled: wideMask.scaled,
                wideCovered: wideMask.covered, wideShare: wideMask.share,
            };
        }
        result.ground = share(full, (n) => !anyMask[n]);
    } finally {
        band.renderOrder = savedOrder;
        plane.value = savedPlane;
        material.depthTest = savedDepthTest;
        material.stencilWrite = savedStencil;
        band.visible = true;
        for (const actor of actors) actor.visible = true;
        batches.updateMeshes(worldScene.camera);
        three.setScissorTest(false);
        debug.renderer.render();
    }
    return result;
};

/** `bandPixelProbe` on the cast members `keys`; `margin` is in world height. */
export const bandPixels = (page, keys, margin = 900) => page.evaluate(bandPixelProbe, [keys, margin]);

/** One line for a table cell: `8, 8, 2 by <source>` or `none`. */
export const healsLine = (heals) => heals.length
    ? `${heals.map((h) => h.amount).join(', ')} by ${[...new Set(heals.map((h) => h.source))].join('/')}`
    : 'none';

export function beamGroups(rows) {
    let firstGroupTick;
    for (const row of rows) {
        if (row.groups > row.count || (firstGroupTick !== undefined && row.groups !== row.count)
            || (row.renderedGroups !== undefined && row.renderedGroups !== row.count)) {
            return { firstGroupTick, bad: row };
        }
        if (row.groups || row.renderedGroups) firstGroupTick ??= row.tick;
    }
    return firstGroupTick === undefined ? { bad: 'no group appeared' } : { firstGroupTick };
}
