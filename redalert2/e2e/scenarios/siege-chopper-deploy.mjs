import { toSkirmish } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, spawnCast, orderUnits, revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';

export const description = 'Siege Chopper deploys and folds on command with one body and shadow per frame';
export const boot = 'menu';
export const consoleFilter = /error|uncaught/i;

export async function run({ page, expect, config, log }) {
    const speed = await toSkirmish(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6', speed);
    const anchor = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const origin = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) {
            const t = game.map.tiles.getByMapCoords(origin.rx + x, origin.ry + y);
            if (t && !t.rampType && [0, 1, 4, 6].includes(t.landType)
                && !game.map.tileOccupation.getObjectsOnTile(t).length) return { rx: t.rx, ry: t.ry };
        }
        throw new Error('No clear landing site near the starting units');
    });
    const { chopper } = await spawnCast(page, { chopper: ['SCHP', ObjectType.Vehicle, 0, 0] }, { anchor });
    // It hovers like any chopper in play. The flight south leaves it a quarter turn off DeployDir.
    await orderUnits(page, [chopper[0]], OrderType.Move, anchor.rx, anchor.ry + 2);
    await page.waitForFunction(() => {
        const unit = window.__e2eCast.chopper;
        return unit.zone === 1 && !unit.unitOrderTrait.hasTasks() && unit.moveTrait.isIdle();
    }, null, { timeout: 45000 });
    const reveal = await revealCast(page, ['chopper']);
    const frame = await frameCast(page, ['chopper']);
    expect(reveal.clear && frame.visible && !frame.shrouded.length, 'Chopper in frame', frame);
    await markAction(page);
    // Sample after each vehicle update, before the shared batches collect visible meshes.
    await page.evaluate(() => {
        const unit = window.__e2eCast.chopper;
        const v = window.__ra2debug.renderableManager.getRenderableByGameObject(unit);
        const update = v.update;
        const samples = window.deployFrames = [];
        v.update = function (...args) {
            update.apply(this, args);
            const visible = new Set();
            v.get3DObject().traverseVisible(o => visible.add(o));
            const anim = v.deployAnim?.mainObj;
            const state = unit.deployerTrait.debugGetState();
            const reverse = state.undeploying;
            const running = reverse || state.deploying;
            const body = visible.has(v.mainVxl);
            const alternate = visible.has(v.harvesterAltVxl);
            const shadow = visible.has(v.get3DObject().getObjectByName('airborne_shadow'));
            const sprite = visible.has(anim?.getShapeMesh());
            const shade = visible.has(anim?.getShadowMesh());
            const step = Math.floor(((reverse ? 81 : 90) - state.transitionTicksRemaining) / 9);
            const expected = reverse ? Math.max(0, 10 - step) : Math.min(10, step);
            const color = anim?.getFrame();
            const ok = running
                ? v.deployAnim?.palette.hash === v.palette.hash && !visible.has(v.mainObj) && !body && !alternate && !shadow && sprite && shade
                    && color === expected && anim.shadowRenderable?.builder?.getFrame() === color + 11
                : body !== alternate && alternate === state.deployed && shadow
                    && !v.get3DObject().getObjectByName('anim_SCHPDEPL');
            samples.push({ tick: window.__ra2debug.game.currentTick, direction: unit.direction, running, reverse, deployed: state.deployed, body, alternate, shadow, sprite, shade, color, ok });
        };
        window.stopDeployProbe = () => { v.update = update; };
    });
    try {
        for (const reverse of [false, true]) {
            await caption(page, reverse
                ? 'AC-2/6 | Fold on command\nThe gun retracts and the flight body returns'
                : 'AC-1/3 | Deploy\nIt turns south-east on the way down, then unfolds in its own colours');
            await page.evaluate(() => { window.deployFrames.length = 0; });
            await orderUnits(page, [chopper[0]], OrderType.DeploySelected);
            await page.waitForFunction(rev => {
                const last = window.deployFrames.at(-1);
                return last && !last.running && last.deployed !== rev;
            }, reverse, { timeout: 45000 });
            const result = await page.evaluate(() => {
                const samples = window.deployFrames;
                const active = samples.filter(s => s.running);
                return { count: samples.length, bad: samples.find(s => !s.ok),
                    colors: [...new Set(active.map(s => s.color))], first: active[0], last: samples.at(-1),
                    ticks: active.length && samples.at(-1).tick - active[0].tick };
            });
            log(JSON.stringify(result));
            expect(result.first?.reverse === reverse && result.colors.length >= 8 && !result.bad,
                'AC-3/4/7 every frame shows one body in the unit palette and its shadow through ' + (reverse ? 'undeploy' : 'deploy'), result);
            if (!reverse) expect(result.first.direction === 270,
                'SPEC-DEP-12 the chopper lands facing east, the side the animation is drawn from', result.first.direction);
            const drawn = await page.evaluate(() => {
                const v = window.__ra2debug.renderableManager.getRenderableByGameObject(window.__e2eCast.chopper);
                const visible = new Set();
                v.get3DObject().traverseVisible(o => visible.add(o));
                const voxel = name => v.voxels.get(name) ?? v.voxels.get(name.toUpperCase().replace('.VXL', '.vxl'));
                // The flying hull carries its gun: retail has no schptur.vxl.
                const names = ['schp.vxl', 'schptur.vxl', 'schd.vxl', 'schdtur.vxl'];
                return names.filter(name => voxel(name)
                    && v.vxlBuilders.some(b => b.vxlFile === voxel(name) && visible.has(b.object)));
            });
            expect(drawn.join() === (reverse ? 'schp.vxl' : 'schd.vxl,schdtur.vxl'),
                `yr-simple-deployer-retail AC-20 the ${reverse ? 'folded' : 'deployed'} hull and turret come from ${reverse ? 'SCHP' : 'SCHD'}`, drawn);
            // The first sample can come a few ticks after the start, the last one after the end.
            expect(Math.abs(result.ticks - (reverse ? 81 : 90)) <= 8,
                `SPEC-DEP-3 the transition runs for ${reverse ? 81 : 90} ticks`, result.ticks);
            await page.waitForTimeout(750);
        }
    } finally {
        await page.evaluate(() => { window.stopDeployProbe(); delete window.stopDeployProbe; delete window.deployFrames; });
    }
}
