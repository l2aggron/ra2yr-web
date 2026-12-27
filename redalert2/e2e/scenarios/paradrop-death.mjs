// A man killed on the parachute explodes (yr-paradrop-death-explode AC-5, AC-6, AC-2;
// kflow/specs/infantry-death.md SPEC-INFD-13).
//
// Retail (InfantryClass::ReceiveDamage @0x517FA0, InfantryClass_ReceiveDamage_0x517FA0.c:184-202):
// an infantryman in the Paradrop stance dies as InfDeath=3 whatever the warhead:
// [General] InfantryExplode (S_BANG34) is drawn where he hangs, with no death
// sequence and no corpse. His parachute is detached on the same tick.
// InfDeath=8 emits one VirusCloud1 particle immediately, without the 18-tick wait, and draws no VIRUSD.
//
// One flat open area at speed 6 (60 ticks/s). Two enemy GIs hang on parachutes
// (Paradrop stance, raised, ParadropTask falling):
//   a) killed by a direct hit of an own GI's rifle warhead (no shot is fired);
//   b) killed by a direct hit of an own Virus's warhead (InfDeath=8).
//
// Run:  python scripts/e2e/e2e-run.py paradrop-death -- bun run e2e paradrop-death
import { ObjectType, spawnCast, markAction, caption, frameCast, revealCast } from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';

export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'A paradropper killed by gunfire or by the Virus: S_BANG34 at his position, no corpse sequence, '
    + 'the parachute detached on the death tick (AC-5, AC-6; Virus: one particle, no VIRUSD)';

const POLL_MS = 100;
const TICKS_PER_SECOND = 60;
const W = 9;
const H = 5;
const START_ELEVATION = 14;
const HANG_TICKS = 20;
// Height levels above the ground that the framing must include: the man hangs
// at START_ELEVATION and the parachute one level above him (Infantry.ts:366),
// plus the canopy's own sprite.
const FRAME_LEVELS = 16;

const seconds = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;

/** Nearest flat, empty, passable W x H block to the start. */
const findArea = (page) => page.evaluate(([w, h]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    const foot = game.rules.getObject('E1', 3).speedType;
    const ok = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return !!tile && game.map.getObjectsOnTile(tile).length === 0
            && game.map.terrain.getPassableSpeed(tile, foot, true, false) > 0;
    };
    let best = null;
    for (let dx = -90; dx <= 90; dx++) {
        for (let dy = -90; dy <= 90; dy++) {
            const score = Math.max(Math.abs(dx), Math.abs(dy));
            if (score < 3 || (best && score >= best.score)) continue;
            const x0 = anchor.tile.rx + dx;
            const y0 = anchor.tile.ry + dy;
            const first = game.map.tiles.getByMapCoords(x0, y0);
            if (!first) continue;
            let clear = true;
            for (let i = 0; i < w && clear; i++) {
                for (let j = 0; j < h && clear; j++) {
                    clear = ok(x0 + i, y0 + j) && game.map.tiles.getByMapCoords(x0 + i, y0 + j).z === first.z;
                }
            }
            if (clear) best = { x0, y0, score };
        }
    }
    if (!best) throw new Error(`no flat empty ${w}x${h} area near the start`);
    return best;
}, [W, H]);

async function waitTicks(page, since, ticks) {
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (tick - since >= ticks) return tick;
    }
}

/**
 * Tap the gas trait (particles and VIRUSD plays) and the renderable manager
 * (every PARACH, S_BANG34 and VIRUSD anim, kept by index). `window.__pdWorld`
 * reads a renderable's world position, or null once it hangs in no scene.
 */
const installTaps = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const state = { singles: [], plays: [], anims: [] };
    window.__pd = state;
    window.__pdRenderables = [];
    window.__pdWorld = (renderable) => {
        const object = renderable.get3DObject();
        if (!object.parent) return null;
        object.updateWorldMatrix(true, false);
        const v = new object.position.constructor();
        object.getWorldPosition(v);
        return { x: v.x, y: v.y, z: v.z };
    };
    const gas = game.gasCloudTrait;
    const single = gas.spawnParticleOf.bind(gas);
    gas.spawnParticleOf = (name, tile, world) => {
        state.singles.push({ tick: game.currentTick, name });
        return single(name, tile, world);
    };
    const play = gas.playAnimation.bind(gas);
    gas.playAnimation = (name, ...rest) => {
        state.plays.push({ tick: game.currentTick, name });
        return play(name, ...rest);
    };
    const manager = debug.renderableManager;
    const createAnim = manager.createAnim.bind(manager);
    manager.createAnim = (anim, ...rest) => {
        const renderable = createAnim(anim, ...rest);
        const name = String(anim);
        if (['PARACH', 'S_BANG34', 'VIRUSD'].includes(name)) {
            state.anims.push({ tick: game.currentTick, name, index: window.__pdRenderables.length });
            window.__pdRenderables.push(renderable);
        }
        return renderable;
    };
    return game.speed.value * 15;
});

/** Every tapped renderable with its world position (null: out of the scene). */
const renderables = (page) => page.evaluate(() => window.__pdRenderables
    .map((renderable, index) => ({ index, name: window.__pd.anims[index].name, pos: window.__pdWorld(renderable) })));

/**
 * Screen position of each hanging man and his parachute, in viewport pixels,
 * and whether it lies inside the viewport.
 */
const castOnScreen = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const scene = debug.worldScene;
    const camera = scene.camera;
    camera.updateMatrixWorld(true);
    const { width, height } = scene.viewport;
    const px = (pos) => {
        const v = new camera.position.constructor(pos.x, pos.y, pos.z).project(camera);
        const x = (v.x + 1) / 2 * width;
        const y = (1 - v.y) / 2 * height;
        return { x: Math.round(x), y: Math.round(y), inside: x >= 0 && y >= 0 && x <= width && y <= height };
    };
    const rows = [];
    for (const key of ['a', 'b']) {
        const unit = window.__e2eCast[key];
        if (!unit.isSpawned) continue;
        const renderable = debug.renderableManager.getRenderableByGameObject(unit);
        const man = renderable && window.__pdWorld(renderable);
        if (man) rows.push({ key: `${key}:man`, ...px(man) });
    }
    window.__pdRenderables.forEach((renderable, index) => {
        if (window.__pd.anims[index].name !== 'PARACH') return;
        const chute = window.__pdWorld(renderable);
        if (chute) rows.push({ key: `chute#${index}`, ...px(chute) });
    });
    return { viewport: { width, height }, zoom: scene.cameraZoom.getZoom(), rows };
});

/** Kill cast member `key` with the primary weapon's warhead of cast member `by`. */
const killWith = (page, key, by) => page.evaluate(([victimKey, shooterKey]) => {
    const cast = window.__e2eCast;
    const victim = cast[victimKey];
    const shooter = cast[shooterKey];
    const info = { obj: shooter, player: shooter.owner, weapon: shooter.primaryWeapon };
    // The men keep falling (~3-4 world units a tick), so the parachutes are read
    // in this same call, on the tick of the kill, not one round trip earlier.
    const chutes = window.__pdRenderables.map((renderable) => window.__pdWorld(renderable));
    shooter.primaryWeapon.warhead.inflictDamage(Number.POSITIVE_INFINITY, victim, info, cast.game, true);
    return { tick: cast.game.currentTick, infDeathType: victim.infDeathType, warheadInfDeath: shooter.primaryWeapon.warhead.rules.infDeath, chutes };
}, [key, by]);

export async function run({ page, expect, section, log }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const area = await findArea(page);
    const { x0, y0 } = area;
    log(`  area ${W}x${H} from ${x0},${y0}`);
    const tps = await installTaps(page);
    expect(tps === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', { tps });

    section('staging two paratroopers on parachutes');
    const cast = await spawnCast(page, {
        gi: ['E1', ObjectType.Infantry, 0, 2],
        virus: ['VIRUS', ObjectType.Infantry, 0, 3],
        a: ['E1', ObjectType.Infantry, 4, 1, 'enemy'],
        b: ['E1', ObjectType.Infantry, 7, 3, 'enemy'],
    }, { anchor: { rx: x0, ry: y0 }, freeze: ['gi', 'virus'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const dropped = await page.evaluate(async ([elevation]) => {
        const cast = window.__e2eCast;
        const { ParadropTask } = await import('/src/game/gameobject/task/ParadropTask.ts');
        const { StanceType } = await import('/src/game/gameobject/infantry/StanceType.ts');
        for (const key of ['a', 'b']) {
            const unit = cast[key];
            unit.unitOrderTrait.cancelAllTasks();
            unit.stance = StanceType.Paradrop;
            unit.position.tileElevation = elevation;
            unit.unitOrderTrait.addTask(new ParadropTask(cast.game).setCancellable(false));
        }
        return { paradrop: StanceType.Paradrop, a: cast.a.stance, b: cast.b.stance, elevation: cast.a.tileElevation };
    }, [START_ELEVATION]);
    log(`  paradroppers ${JSON.stringify(dropped)}`);
    expect(dropped.a === dropped.paradrop && dropped.b === dropped.paradrop, 'setup: both enemy GIs are in the Paradrop stance', dropped);
    const corners = [{ rx: x0, ry: y0 }, { rx: x0 + W - 1, ry: y0 + H - 1 }];
    const revealed = await revealCast(page, null, { extraTiles: corners });
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    // ceiling: frameCast (e2e/lib/game.mjs:718-722, 744, 757) builds its box from
    // ground tiles and ignores tileElevation, so a man hanging 14 levels up is
    // above the viewport while `visible` is true. A point h levels up projects
    // like the tile (rx - h/2, ry - h/2) (one level = one tile's 15 px vertical
    // step, IsoCoords.ts:46), so the raised tiles below widen the box by hand and
    // castOnScreen checks the real screen positions. Upgrade path: frameCast takes
    // unit.tileElevation (and an extra height for overlays) into its box.
    const lift = FRAME_LEVELS / 2;
    const raised = [{ rx: x0 + 4 - lift, ry: y0 + 1 - lift }, { rx: x0 + 7 - lift, ry: y0 + 3 - lift }];
    const framed = await frameCast(page, null, { extraTiles: [...corners, ...raised] });
    expect(framed.visible, 'every actor is inside the viewport', framed);
    await markAction(page, { caption: 'paradrop-death AC-5 / AC-6\ntwo GIs hang on parachutes; each is killed by a direct warhead hit\n(left: GI rifle warhead, right: Virus warhead)' });
    const start = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const hungUntil = await waitTicks(page, start, HANG_TICKS);
    log(`  hung ${hungUntil - start} ticks (${seconds(hungUntil - start)}) from tick ${start}`);
    const hanging = await page.evaluate(() => ({ a: window.__e2eCast.a.stance, b: window.__e2eCast.b.stance, elevation: window.__e2eCast.a.tileElevation }));
    expect(hanging.a === dropped.paradrop && hanging.b === dropped.paradrop && hanging.elevation > 0,
        'both are still hanging in mid-air 20 ticks later', hanging);
    const chutes = (await renderables(page)).filter((r) => r.name === 'PARACH');
    log(`  parachutes before the kills ${JSON.stringify(chutes)}`);
    expect(chutes.length === 2 && chutes.every((c) => c.pos), 'two parachute renderables hang in the scene', chutes);

    const tileHeight = await page.evaluate(async () => (await import('/src/game/Coords.ts')).Coords.tileHeightToWorld(1));
    for (const [key, shooter, label, ac] of [
        ['a', 'gi', "a direct hit of the GI's rifle warhead", 'AC-5 / AC-6'],
        ['b', 'virus', 'a direct hit of the Virus warhead (InfDeath=8)', 'AC-6 / AC-2'],
    ]) {
        section(`${ac} - the paradropper is killed by ${label}`);
        await caption(page, `paradrop-death ${ac}\nthe paradropper is killed by ${label}:\nS_BANG34 at his position, the parachute drops`);
        const screen = await castOnScreen(page);
        log(`  ${key}: on screen at the kill (zoom ${screen.zoom.toFixed(2)}, viewport ${screen.viewport.width}x${screen.viewport.height}) ${JSON.stringify(screen.rows)}`);
        expect(screen.rows.some((r) => r.key === `${key}:man`) && screen.rows.every((r) => r.inside),
            `${ac}: every hanging man and parachute is inside the viewport at the kill`, screen);
        const before = await renderables(page);
        const death = await killWith(page, key, shooter);
        const sampled = await waitTicks(page, death.tick, 3);
        const after = await renderables(page);
        log(`  ${key}: killed on tick ${death.tick} (${seconds(death.tick - start)} after the action began); sampled ${sampled - death.tick} ticks (${seconds(sampled - death.tick)}) later`);
        const anims = await page.evaluate((tick) => window.__pd.anims.filter((a) => a.tick >= tick), death.tick);
        const state = await page.evaluate((tick) => ({
            singles: window.__pd.singles.filter((s) => s.tick >= tick), plays: window.__pd.plays.filter((p) => p.tick >= tick),
        }), death.tick);
        log(`  ${key}: ${JSON.stringify(death)}; new anims ${JSON.stringify(anims)}; ${JSON.stringify(state)}`);
        expect(death.infDeathType === 3, `${ac}: the victim died InfDeath 3 (ExplodeAlt) whatever the warhead (${label}, InfDeath ${death.warheadInfDeath})`, death);
        const bang = anims.filter((a) => a.name === 'S_BANG34');
        expect(bang.length === 1 && bang[0].tick - death.tick <= 1, `${ac}: S_BANG34 is drawn once on the death tick`, anims);
        const bangPos = after.find((r) => r.index === bang[0].index)?.pos;
        expect(!!bangPos, `${ac}: the S_BANG34 renderable hangs in the scene`, { bang });
        const detached = before.filter((r) => r.name === 'PARACH' && r.pos && !after.find((x) => x.index === r.index).pos);
        expect(detached.length === 1, `AC-6: exactly one parachute has left the scene ${sampled - death.tick} ticks after the death (${label})`, { before, after });
        const offset = Math.hypot(bangPos.x - detached[0].pos.x, bangPos.z - detached[0].pos.z);
        log(`  ${key}: explosion ${offset.toFixed(2)} world units from the parachute's old spot; y ${bangPos.y.toFixed(1)} (chute ${detached[0].pos.y.toFixed(1)})`);
        expect(offset < 1, `${ac}: S_BANG34 is where the paradropper hung (horizontal offset ${offset.toFixed(2)})`, { bangPos, chute: detached[0].pos });
        const chuteAtKill = death.chutes[detached[0].index];
        const wantY = chuteAtKill.y - tileHeight;
        expect(Math.abs(bangPos.y - wantY) < 1,
            `${ac}: the explosion is drawn at the paradropper's height, one level under the chute at the kill (y ${bangPos.y.toFixed(1)}, want ${wantY.toFixed(1)})`,
            { bangPos, chuteAtKill, tileHeight });
        expect(anims.every((a) => a.name !== 'VIRUSD'), `${ac}: no VIRUSD is drawn`, anims);
        if (key === 'b') {
            expect(state.singles.length === 1 && state.plays.length === 0,
                'AC-2: InfDeath=8 emits exactly one particle and plays no VIRUSD in the simulation', state);
        }
        await page.waitForTimeout(1200);
    }
}
