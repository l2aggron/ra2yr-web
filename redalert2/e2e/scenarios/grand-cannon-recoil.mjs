import { ObjectType, spawnCast, revealCast, frameCast, castAttack, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Grand Cannon barrel recoils 8 model units (48 leptons) and returns in 46 ticks';

export async function run({ page, config, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6 runs at 60 ticks per second', speed);

    const anchor = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const home = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        const worker = game.getConstructionWorker(localPlayer);
        const fits = (name, tile) => tile && worker.canPlaceAt(name, tile, {
            normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true,
        });
        for (let radius = 5; radius <= 40; radius++) {
            for (let dx = -radius; dx <= radius; dx++) {
                for (const dy of [-radius, radius]) {
                    const rx = home.rx + dx, ry = home.ry + dy;
                    const tile = (x, y) => game.map.tiles.getByMapCoords(rx + x, ry + y);
                    if (fits('GTGCAN', tile(0, 0)) && fits('GAPOWR', tile(-4, 0))
                        && fits('GAPOWR', tile(5, -5)) && tile(0, 0).z === tile(5, -5).z) return { rx, ry };
                }
            }
        }
        throw new Error('No building sites for the cannon and power plants');
    });
    await spawnCast(page, {
        power: ['GAPOWR', ObjectType.Building, -4, 0],
        gun: ['GTGCAN', ObjectType.Building, 0, 0],
    }, { anchor });
    await page.waitForFunction(() => {
        const { gun } = window.__e2eCast;
        return gun.buildStatus === 1 && !gun.attackTrait.isDisabled();
    }, null, { timeout: 30000 });
    const revealed = await revealCast(page, ['gun'], { extraTiles: [{ rx: anchor.rx + 5, ry: anchor.ry - 5 }] });
    const framed = await frameCast(page, ['gun'], { maxZoom: 4 });
    expect(revealed.clear && framed.visible && !framed.shrouded.length, 'Cannon visible and revealed', framed);
    await markAction(page, { caption: 'Grand Cannon | Watch the barrel slide back as the gun fires.' });

    await page.evaluate(() => {
        const cast = window.__e2eCast;
        const { game, gun } = cast;
        const view = window.__ra2debug.worldView.renderableManager.getRenderableByGameObject(gun);
        // Several ticks can share one frame. Sample the same renderer on isolated
        // mesh roots each tick and check the actual barrel on every drawn frame.
        const probe = Object.assign(Object.create(view), {
            barrel: view.barrel.clone(false), turretBody: view.turretBody.clone(false),
        });
        const tick = game.update, draw = view.update;
        cast.samples = [];
        cast.frames = [];
        game.update = function (...args) {
            const result = tick.apply(this, args);
            const age = game.currentTick - 1 - gun.lastFireTick;
            if (gun.lastFireTick >= 0 && age >= 1 && age <= 46) {
                probe.updateTurretRecoil();
                cast.samples.push({ age, z: probe.barrel.position.z });
            }
            return result;
        };
        view.update = function (...args) {
            const result = draw.apply(this, args);
            const age = game.currentTick - 1 - gun.lastFireTick;
            if (gun.lastFireTick >= 0 && age >= 1 && age <= 46) cast.frames.push({ age, z: view.barrel.position.z });
            return result;
        };
        cast.restore = () => { game.update = tick; view.update = draw; };
    });
    try {
        await spawnCast(page, { target: ['GAPOWR', ObjectType.Building, 5, -5, 'enemy'] }, { anchor, merge: true });
        await castAttack(page, 'gun', 'target');
        await page.waitForFunction(() => window.__e2eCast.samples.length >= 46, null, { timeout: 20000 });
        const { samples, frames } = await page.evaluate(() => {
            const { samples, frames } = window.__e2eCast;
            return { samples, frames };
        });
        log(JSON.stringify({ samples, frames }));
        expect(Math.abs(Math.max(...samples.map(s => s.z)) - 48.27) < 0.01, 'Peak travel is 8 model units, 48.27 leptons', samples);
        expect(samples.length === 46 && samples.every(({ age, z }, i) =>
            age === i + 1 && (age === 46 ? z === 0 : z > 0)), 'First return to rest at tick 46', samples);
        expect(frames.some(f => f.z > 0) && frames.every(f => f.z === samples[f.age - 1]?.z),
            'The visible barrel follows the tick samples', frames);
        await caption(page, 'Grand Cannon | 3 ticks back, 3 held, 40 to return.');
    } finally {
        await page.evaluate(() => window.__e2eCast.restore());
    }
}
