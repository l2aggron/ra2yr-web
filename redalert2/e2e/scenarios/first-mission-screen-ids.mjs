// AC-28, game speed 6. Stage the waypoint and an infantry slot independently
// of campaign production and the reinforcements owned by row 1.7.
import { ObjectType, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'First mission screen actions — input lock, camera, infantry tab and cameo flash (AC-28)';

export async function run({ page, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(speed.lobbySpeed === 6, 'AC-28 game speed 6', speed);
    await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const anchor = localPlayer.getOwnedObjects().find(obj => obj.isUnit?.() && obj.isSpawned);
        window.__e2eCast = { game, anchor };
    });
    const reveal = await revealCast(page);
    const framing = await frameCast(page, null, { maxZoom: 1 });
    expect(reveal.clear, 'AC-28 anchor out of shroud', reveal);
    expect(framing.visible, 'AC-28 anchor in viewport', framing);
    await markAction(page, { caption: 'First mission — input locked and camera moving — AC-28' });
    const motion = await page.evaluate(async wanted => {
        const { TriggerExecutorFactory } = await import('/src/game/trigger/TriggerExecutorFactory.ts');
        const { game, worldInteraction, worldScene } = window.__ra2debug;
        const { rx, ry } = window.__e2eCast.anchor.tile;
        const camera = worldScene.cameraPan;
        const target = camera.getPan();
        const limits = camera.getPanLimits();
        const dx = target.x - limits.x >= 80 ? -80 : 80;
        camera.setPan({ x: target.x + dx, y: target.y });
        const start = camera.getPan();
        const factory = new TriggerExecutorFactory();
        window.__screenAction = (type, value = '0', last = 0) => {
            const params = [type === 115 ? 9 : 0, value, '0', '0', '0', '0', last];
            factory.create({ type, params }, {}).execute(game);
        };
        const fire = window.__screenAction;
        const tick = game.currentTick;
        fire(46);
        const blocked = !document.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }));
        const hidden = !worldInteraction.pointer.userPointerVisible;
        game.map.mapFile.waypoints.unshift({ number: 78, rx, ry });
        try {
            fire(48, '3', 78);
        } finally {
            game.map.mapFile.waypoints.shift();
        }
        const samples = [];
        await new Promise(resolve => {
            const read = () => {
                const elapsed = game.currentTick - tick;
                const pan = camera.getPan();
                samples.push({ elapsed, ...pan });
                if (elapsed >= 35 || samples.length >= 600) {
                    worldScene.onBeforeCameraUpdate.unsubscribe(read);
                    resolve();
                }
            };
            worldScene.onBeforeCameraUpdate.subscribe(read);
        });
        fire(47);
        const released = document.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }));
        return { start, target, wanted, limits, blocked, hidden, released, samples };
    }, framing.wantedPan);
    const { start, target, samples } = motion;
    expect(motion.blocked && motion.hidden && motion.released, 'AC-28 lock and release', motion);
    const linear = samples.every(({ elapsed, x, y }) => {
        const progress = Math.min(1, elapsed * 0.03);
        const clamp = (v, min, size) => Math.max(min, Math.min(min + size, Math.round(v)));
        const { limits, wanted } = motion;
        return x === clamp(start.x + (wanted.x - start.x) * progress, limits.x, limits.width)
            && y === clamp(start.y + (wanted.y - start.y) * progress, limits.y, limits.height);
    });
    expect(linear && start.x !== target.x && samples.some(s => s.elapsed > 0 && s.elapsed < 34)
        && samples.at(-1).x === target.x, 'AC-28 speed 3 reaches the anchor in 34 ticks', motion);
    await caption(page, 'First mission — switch to infantry and flash LUNR for 90 ticks — AC-28');
    const flash = await page.evaluate(async infantry => {
        const { game, gameScreen } = window.__ra2debug;
        const sidebar = gameScreen.sidebarModel;
        const card = gameScreen.hud.sidebarCard;
        const tab = sidebar.tabs[2];
        const before = sidebar.activeTabId;
        const rules = game.rules.getObject('LUNR', infantry);
        const cameo = game.art.getObject('LUNR', infantry).cameo;
        const item = { target: { type: 0, rules }, cameo, disabled: false, quantity: 0, progress: 0, status: 0 };
        tab.items.unshift(item);
        tab.needsUpdate = true;
        const first = game.currentTick;
        try {
            window.__screenAction(114, '2');
            const selected = sidebar.activeTabId;
            window.__screenAction(115, 'LUNR', 90);
            const samples = [];
            const frames = card.getUiObject().onFrame;
            await new Promise(resolve => {
                const read = () => {
                    const tick = game.currentTick;
                    const dark = card.flashOverlays[0].get3DObject().visible;
                    samples.push({ tick, dark });
                    if (tick - first >= 110 || samples.length >= 1200) {
                        frames.unsubscribe(read);
                        resolve();
                    }
                };
                frames.subscribe(read);
            });
            return { before, selected, first, samples };
        } finally {
            const index = tab.items.indexOf(item);
            if (index >= 0) tab.items.splice(index, 1);
            tab.needsUpdate = true;
            sidebar.activeTabId = before;
            delete window.__screenAction;
        }
    }, ObjectType.Infantry);
    expect(flash.before !== 2 && flash.selected === 2, 'AC-28 action 114 selected infantry', flash);
    const matches = flash.samples.every(({ tick, dark }) => dark === (tick < flash.first + 90 && tick % 16 > 8));
    expect(matches && flash.samples.some(s => s.dark)
        && flash.samples.some(s => s.tick >= flash.first + 90 && s.tick % 16 > 8),
        'AC-28 action 115 darkens only on the specified frames', flash);
    log('Camera 34 ticks (' + (34 / speed.ticksPerSecond).toFixed(2)
        + ' s), flash 90 ticks (' + (90 / speed.ticksPerSecond).toFixed(2) + ' s)');
}
