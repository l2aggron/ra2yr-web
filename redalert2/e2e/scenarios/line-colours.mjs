// SPEC-TLINE-9, AC-5. Only the foreground dash changes between the two renders.
import { ObjectType, spawnCast, castSelect, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'A selected War Factory draws its rally dashes in the owner colour (AC-5)';

export async function run({ page, config, expect, section }) {
    section('AC-5: a War Factory and its rally point');
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6', speed);
    const cast = await spawnCast(page, { factory: ['GAWEAP', ObjectType.Building, 6, 6, 'local', 5] });
    const rally = await page.evaluate(() => {
        const { factory, game } = window.__e2eCast;
        // Extend the line beyond the factory sprite.
        const tile = game.map.tiles.getByMapCoords(factory.tile.rx + 8, factory.tile.ry + 2);
        if (!tile) throw new Error('No tile beyond the factory exit');
        factory.rallyTrait.changeRallyPoint(tile, factory, game);
        const { rx, ry } = factory.rallyTrait.getRallyPoint();
        return { rx, ry };
    });
    const bounds = { extraTiles: [rally] };
    const revealed = await revealCast(page, null, bounds);
    const framed = await frameCast(page, null, bounds);
    expect(revealed.clear, 'the factory and rally point are out of the shroud', revealed);
    expect(framed.visible, 'both ends are in frame', framed);
    await markAction(page, { caption: 'AC-5: Select the War Factory to show its rally line' });
    const selected = await castSelect(page, 'factory');
    expect(selected.includes(cast.factory[0]), 'the factory is selected', selected);
    await caption(page, 'AC-5: Compare a lit dash with the factory owner colour');
    await page.waitForFunction(() => {
        const debug = window.__ra2debug;
        const building = debug.renderableManager.getRenderableByGameObject(window.__e2eCast.factory);
        const fx = building.pipOverlay.rallyLine;
        return fx.get3DObject()?.visible && fx.visible && !fx.needsUpdate;
    });

    const sample = await page.evaluate(() => {
        const { renderer, worldScene, renderableManager } = window.__ra2debug;
        const { factory } = window.__e2eCast;
        const fx = renderableManager.getRenderableByGameObject(factory).pipOverlay.rallyLine;
        const line = fx.get3DObject().getObjectByName('fx_rallypoint');
        if (!line.visible) throw new Error('Rally foreground is hidden');
        const hex = factory.owner.color.asHex();
        const owner = [hex >> 16 & 255, hex >> 8 & 255, hex & 255];
        const gl = renderer.renderer.getContext();
        const vp = worldScene.viewport;
        const ratio = renderer.pixelRatio;
        const project = (pos) => {
            const p = pos.clone().project(worldScene.camera);
            return [(vp.x + (1 + p.x) * vp.width / 2) * ratio,
                gl.drawingBufferHeight - (vp.y + (1 - p.y) * vp.height / 2) * ratio];
        };
        worldScene.camera.updateMatrixWorld(true);
        const [ax, ay] = project(fx.sourcePos);
        const [bx, by] = project(fx.targetPos);
        const x = Math.floor(Math.min(ax, bx)) - 2;
        const y = Math.floor(Math.min(ay, by)) - 2;
        const w = Math.ceil(Math.abs(ax - bx)) + 5;
        const h = Math.ceil(Math.abs(ay - by)) + 5;
        const read = () => {
            renderer.render();
            const pixels = new Uint8Array(w * h * 4);
            gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        };
        let bare;
        try {
            line.visible = false;
            bare = read();
        } finally {
            line.visible = true;
        }
        const lit = read();
        // Sample the most common changed RGB so edge coverage cannot pick the result.
        const counts = new Map();
        let hits = 0;
        let rgb = null;
        for (let i = 0; i < lit.length; i += 4) {
            if (lit[i] === bare[i] && lit[i + 1] === bare[i + 1] && lit[i + 2] === bare[i + 2]) continue;
            const key = (lit[i] << 16) | (lit[i + 1] << 8) | lit[i + 2];
            const count = (counts.get(key) ?? 0) + 1;
            counts.set(key, count);
            if (count > hits) {
                hits = count;
                rgb = [lit[i], lit[i + 1], lit[i + 2]];
            }
        }
        return { owner, rgb, hits };
    });
    expect(sample.hits > 0 && sample.rgb.every((v, i) => Math.abs(v - sample.owner[i]) <= 3),
        'AC-5: a lit rally dash matches the owner within 3 per channel', sample);
    // Hold the line on screen: the check alone takes less than a second of the recording.
    await page.waitForTimeout(2500);
}
