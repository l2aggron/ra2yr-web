import { ObjectType, spawnOnTile, orFail, markAction, caption, frameCast, revealCast, castAttack, castFreeze } from '../lib/game.mjs';
import { addToCast } from '../lib/magnetron.mjs';
import { toSkirmish } from '../lib/browser.mjs';

export const boot = 'menu';
export const description = 'AC-7 Prism beam widths and RGB rows at speed 6, solo tower, supported tower and Prism Tank';

function expectedRows(hex, width, supportBeam) {
    const normalize = rgb => rgb.map(c => 240 * c / Math.hypot(...rgb));
    const house = [hex >> 16, (hex >> 8) & 255, hex & 255];
    const full = hex ? normalize(normalize(house).map(c => c < 96 ? 0 : c))
        .map(c => Math.min(255, Math.trunc(c))) : [255, 255, 255];
    const center = supportBeam ? full : full.map(c => c >> 1);
    const factors = width === 11 ? [1, 2, 1, .5, .25, .125] : [1, .5, .25, .125];
    return Array.from({ length: width }, (_, i) => {
        const rgb = center.map(c => Math.floor(c * factors[Math.abs(i - (width >> 1))]));
        return [...(Math.max(...rgb) < 8 ? [0, 0, 0] : rgb), 255];
    }).flat();
}

export async function run({ page, expect, log }) {
    const speed = await toSkirmish(page, { speed: 6, startPos: 1, map: process.env.E2E_MAP ?? 'bayopigs.map' });
    expect(speed.ticksPerSecond === 60, 'Speed 6 runs at 60 ticks per second', speed);
    const { x, y, house } = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        window.__e2eCast = { game };
        const anchor = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        const foot = game.rules.getObject('E1', 3).speedType;
        for (let r = 12; r < 90; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dy = -r; dy <= r; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const x = anchor.rx + dx, y = anchor.ry + dy;
                    const origin = game.map.tiles.getByMapCoords(x, y);
                    if (!origin) continue;
                    let clear = true;
                    for (let i = 0; i < 14 && clear; i++) {
                        for (let j = 0; j < 5 && clear; j++) {
                            const t = game.map.tiles.getByMapCoords(x + i, y + j);
                            clear = t && t.z === origin.z && !game.map.getObjectsOnTile(t).length
                                && game.map.terrain.getPassableSpeed(t, foot, false, false) > 0;
                        }
                    }
                    if (clear) return { x, y, house: localPlayer.color.asHex() };
                }
            }
        }
        throw new Error('No level 14 by 5 clearing for the prism range');
    });
    const place = async (key, name, dx, dy, owner = 'local') => {
        const type = name === 'SREF' || name === 'HTNK' ? ObjectType.Vehicle : ObjectType.Building;
        const result = await spawnOnTile(page, name, type, { rx: x + dx, ry: y + dy }, { house: owner });
        await addToCast(page, key, orFail(result, name).id);
    };
    await place('power', 'GAPOWR', 10, 3);
    await place('target', 'GACNST', 0, 0, 'enemy');
    await page.waitForFunction(() => ['power', 'target'].every(k => window.__e2eCast[k].buildStatus === 1));
    const extraTiles = [{ rx: x + 13, ry: y + 1 }, { rx: x + 7, ry: y + 4 }];
    expect((await revealCast(page, null, { extraTiles })).clear, 'Range is revealed');
    expect((await frameCast(page, null, { extraTiles })).visible, 'Range fits the viewport');

    async function watch() {
        await page.evaluate(() => {
            const { scene, camera } = window.__ra2debug.worldScene;
            const seen = new Set();
            scene.traverse(o => { if (o.name === 'fx_laser') seen.add(o.uuid); });
            const beams = window.__prismBeams = [];
            function sample() {
                if (window.__prismBeams !== beams) return;
                scene.traverse(o => {
                    if (o.name !== 'fx_laser' || seen.has(o.uuid)) return;
                    seen.add(o.uuid);
                    const u = o.material.uniforms;
                    const image = u.map.value?.image;
                    beams.push({
                        tick: window.__ra2debug.game.currentTick, width: u.lineWidth.value / (2 * camera.zoom),
                        mapped: u.useMap.value, tint: u.color.value.getHex(),
                        rows: image ? Array.from(image.data) : [],
                    });
                });
                requestAnimationFrame(sample);
            }
            sample();
        });
    }
    async function check(key, widths, target = 'target') {
        await castAttack(page, key, target);
        await page.waitForFunction(n => window.__prismBeams.length >= n, widths.length, { timeout: 15000 });
        await castFreeze(page, key);
        const beams = await page.evaluate(() => {
            const result = window.__prismBeams;
            delete window.__prismBeams;
            return result;
        });
        log(JSON.stringify(beams));
        if (target === 'rhino') {
            expect(beams.filter(b => b.width === 5).length === 1 && beams.every(b => widths.includes(b.width)),
                'One tank beam and 3 px fragments', beams);
        } else {
            expect(beams.length === widths.length, 'One mesh per beam', beams);
        }
        for (const width of widths) {
            const beam = beams.find(b => b.width === width);
            const support = widths.length === 2 && width === 7;
            const rows = expectedRows(house, width, support);
            expect(!!beam, `${key} has a ${width} px beam`, beams);
            expect(beam?.mapped === 1 && beam.tint === 0xffffff && beam.rows.length === rows.length
                && rows.every((v, i) => v === beam.rows[i]), `All colours across ${width} px match`, { beam, rows });
        }
    }

    await markAction(page, { caption: 'Solo Prism Tower fires a 7 px beam at the Construction Yard' });
    await watch();
    await place('tower', 'ATESLA', 8, 1);
    await page.waitForFunction(() => window.__e2eCast.tower.buildStatus === 1);
    await check('tower', [7]);

    await caption(page, 'A 7 px support beam feeds the tower. Its shot widens to 11 px.');
    await place('support', 'ATESLA', 13, 1);
    await page.waitForFunction(() => {
        const { tower, support } = window.__e2eCast;
        return support.buildStatus === 1 && !support.attackTrait.isDisabled() && !tower.attackTrait.isOnCooldown(tower);
    });
    await watch();
    await page.evaluate(() => window.__e2eCast.tower.attackTrait.setDisabled(false));
    await check('tower', [7, 11]);
    await castFreeze(page, 'support');

    await caption(page, 'Prism Tank fires a 5 px beam at the same Construction Yard');
    await watch();
    await place('tank', 'SREF', 7, 4);
    await check('tank', [5]);

    await caption(page, 'A hit on a Rhino splits into 3 px fragments');
    // A frozen tower takes new targets again, and both would shoot the Rhino before the tank does.
    await page.evaluate(() => {
        const { game, tower, support } = window.__e2eCast;
        for (const building of [tower, support]) game.unspawnObject(building);
    });
    await place('rhino', 'HTNK', 3, 4, 'enemy');
    await castFreeze(page, 'rhino');
    await watch();
    await page.evaluate(() => window.__e2eCast.tank.attackTrait.setDisabled(false));
    await check('tank', [5, 3], 'rhino');
}
