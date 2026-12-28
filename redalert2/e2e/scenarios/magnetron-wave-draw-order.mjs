// SPEC-MAG-90, speed 6. E2E_DISABLE_MAGNETIC_WAVE_ORDER=1 leaves both
// victims unmarked in the stencil buffer, so the first beam brightens the climber.
// E2E_PIXEL_SCALE=1 with E2E_DSF=1.25 draws the world through the exact zoom picture (SPEC-PX-28).
import { ObjectType, spawnCast, revealCast, frameCast, markAction, caption, orFail } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { attackAndSample, bandPixelProbe } from '../lib/magnetron.mjs';

export const description = 'AC-7: a later climbing MCV covers the first magnetic wave below its depth plane';

// The second MCV starts halfway along the first beam in ground coordinates.
// Read the frame in which its body crosses the projected beam centre line.
// Waiting and reading in one page task keeps a browser round trip from missing it.
const crossing = (page) => page.evaluate(async (source) => {
    const probe = new Function(`return (${source})`)();
    const debug = window.__ra2debug;
    const { game, high, climbing } = window.__e2eCast;
    const scene = debug.worldScene;
    const start = game.currentTick;
    const deadline = performance.now() + 10000;
    const position = climbing.position.worldPosition;
    const ground = position.y;
    const key = (point) => Math.round(point.x + point.z);
    while (performance.now() < deadline && game.currentTick - start < 170) {
        await new Promise(requestAnimationFrame);
        if (!climbing.magnetizedTrait.isLifted() || position.y <= ground) continue;
        const waves = scene.getChildren().filter((child) => typeof child.getEndpoints === 'function');
        if (waves.length !== 2) continue;
        const first = waves.find((fx) => fx.getEndpoints().near.distanceTo(high.position.worldPosition) < 1);
        if (!first) continue;
        const second = waves.find((fx) => fx !== first);
        const { near, far } = first.getEndpoints();
        const a = near.clone().project(scene.camera);
        const b = far.clone().project(scene.camera);
        const body = position.clone().setY(position.y + 60).project(scene.camera);
        const along = (body.x - a.x) / (b.x - a.x);
        if (!(along > 0 && along < 1) || body.y < a.y + along * (b.y - a.y)) continue;

        // Remove the other beam and the projected ground shadow from the mask.
        // The first beam keeps its actual depth and stencil tests for the verdict.
        const other = second.get3DObject();
        const root = debug.renderableManager.getRenderableByGameObject(climbing).get3DObject();
        const shadow = root.getObjectByName('airborne_shadow');
        const visible = shadow?.visible;
        const otherVisible = other.visible;
        try {
            other.visible = false;
            if (shadow) shadow.visible = false;
            const pixels = probe([['climbing'], 900, first.get3DObject()]);
            if (pixels.error) return pixels;
            return {
                tick: game.currentTick, ticks: game.currentTick - start,
                seconds: (game.currentTick - start) / 60,
                held: Number(high.magnetizedTrait.isLifted() && climbing.magnetizedTrait.isLifted()),
                nearKey: key(near), bodyKey: key(position), plane: pixels.plane,
                climb: position.y - ground, height: climbing.rules.jumpjetHeight,
                ...pixels.subjects.climbing,
            };
        } finally {
            other.visible = otherVisible;
            if (shadow) shadow.visible = visible;
            debug.renderer.render();
        }
    }
    return { error: `no crossing in ${game.currentTick - start} ticks` };
}, bandPixelProbe.toString());

export async function run({ page, config, expect, table }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'speed 6 runs at 60 ticks per second', speed);
    await spawnCast(page, {
        high: ['AMCV', ObjectType.Vehicle, 0, 6],
        first: ['TELE', ObjectType.Vehicle, 8, 8],
        climbing: ['AMCV', ObjectType.Vehicle, 4, 7],
        second: ['TELE', ObjectType.Vehicle, 4, 1],
    });
    const disabled = process.env.E2E_DISABLE_MAGNETIC_WAVE_ORDER === '1';
    const ground = await page.evaluate((red) => {
        window.__ra2debug.disableMagneticWaveOrder = red;
        const { high, climbing, first } = window.__e2eCast;
        // No free pull destination keeps both victims over their starting tiles.
        for (const unit of [high, climbing]) unit.magnetizedTrait.findPullDestination = () => undefined;
        return [high, climbing, first].map((unit) => unit.position.worldPosition.y);
    }, disabled);
    expect(new Set(ground).size === 1, 'the first beam and its crossing start on level ground', ground);
    const scaled = process.env.E2E_PIXEL_SCALE === '1';
    if (scaled) {
        await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.pixelScale.value = 1; });
        await page.waitForTimeout(800);
        const zoom = await page.evaluate(() => ({
            exact: window.__ra2debug.renderer.constructor.exactZoom,
            ratio: window.__ra2debug.renderer.pixelRatio,
        }));
        expect(zoom.exact && zoom.ratio === 1.25, 'the world is drawn at the exact zoom off the pixel grid', zoom);
    }
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    expect(revealed.clear, 'all four actors are out of the shroud', revealed);
    expect(framed.visible, 'all four actors are visible', framed);
    await markAction(page, { caption: 'magnetron-wave-draw-order\nAC-7: the first MCV rises to cruise height' });
    const lift = await attackAndSample(page, 'first', 'high', 120, { waitMs: 25000, maxMs: 15000 });
    expect(lift.attack.isMagBeam && lift.rows.at(-1)?.head === 1, 'the first wave is fully extended', lift.attack);
    await caption(page, 'magnetron-wave-draw-order\nAC-7: the second MCV crosses the beam without changing colour');
    await attackAndSample(page, 'second', 'climbing', 1);
    const result = orFail(await crossing(page), 'measure the crossing');
    table('AC-7 at speed 6', [result], ['tick', 'ticks', 'seconds', 'nearKey', 'bodyKey', 'plane', 'y',
        'climb', 'height', 'mask', 'covered', 'scaled', 'wideCovered', 'wideScaled']);
    expect(result.held === 1 && result.climb > 0 && result.climb < result.height && result.y < result.plane,
        'the second victim is climbing below the first plane', result);
    expect(result.bodyKey > result.nearKey, 'the second victim has a later Air key than the first wave', result);
    expect(result.covered >= 24 && result.wideCovered >= 24, 'the beam crosses the interior at both mask widths', result);
    // The exact zoom filter reads up to two picture pixels per axis, so it moves the hull's mixed
    // edge one pixel further in: there the verdict is the mask eroded by two.
    expect((scaled || result.scaled === 0) && result.wideScaled === 0, 'AC-7: no interior pixel changes', result);
}
