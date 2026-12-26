import {
    EventType, ObjectType, spawnCast, castAttack, markAction, revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'An unselected Apocalypse draws a dashed target laser for 15 ticks after firing';

export async function run({ page, config, expect, table }) {
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'Game speed 6 runs at 60 ticks per second', speed);
    await spawnCast(page, {
        attacker: ['APOC', ObjectType.Vehicle, 0, 6],
        victim: ['NACNST', ObjectType.Building, 5, 6, 'enemy'],
    }, { freeze: ['attacker'] });
    const revealed = await revealCast(page);
    const framed = await frameCast(page, null, { maxZoom: 1 });
    expect(revealed.clear && framed.visible && !framed.shrouded.length,
        'Both actors are in frame and clear of the shroud', { revealed, framed });
    await markAction(page, {
        caption: 'AC-1 AC-5: Watch the unselected Apocalypse fire with Target Lines off.\nAC-8 AC-9: The palette 8 dots change places every tick.',
    });
    await page.evaluate(fire => {
        const debug = window.__ra2debug;
        const { attacker, game } = window.__e2eCast;
        const option = debug.gameScreen.playerUi.worldInteractionFactory.generalOptions.targetLines;
        const previous = option.value;
        option.value = false;
        debug.unitSelection.deselectAll();
        let shot;
        const off = game.events.subscribe(event => {
            if (event.type === fire && event.gameObject === attacker) shot = game.currentTick;
        });
        const rows = [];
        // WorldScene dispatches after all renderables have updated for this tick.
        const sample = () => {
            const tick = game.currentTick;
            if (shot === undefined || rows.at(-1)?.tick === tick) return;
            const lines = debug.targetLaserLines;
            const laser = lines.lasers.get(attacker);
            const u = laser?.material.uniforms;
            rows.push({
                tick, shot, age: tick - shot,
                visible: !!laser?.root.visible && lines.get3DObject().visible,
                selected: debug.unitSelection.getSelectedUnits().includes(attacker),
                enabled: option.value,
                colour: u?.color.value.toArray().reduce((hex, v) => (hex << 8) | Math.round(v * 255), 0),
                caps: laser?.root.children.slice(1).map(cap => cap.material.color.getHex()),
                dashOffset: u?.dashOffset.value, period: u?.dashArray.value, dashed: u?.useDash.value,
            });
        };
        debug.worldScene.onCameraUpdate.subscribe(sample);
        window.__e2eCast.laserSeen = () => rows.some(row => row.age >= 15);
        window.__e2eCast.finishLaser = () => {
            debug.worldScene.onCameraUpdate.unsubscribe(sample);
            off();
            option.value = previous;
            return { rows, colour: debug.theater.ovlPalette.getColorAsHex(8) };
        };
        // `freeze` stops both, and the yard is out of range until the tank has driven a little.
        attacker.moveTrait.setDisabled(false);
        attacker.attackTrait.setDisabled(false);
    }, EventType.WeaponFire);
    let result;
    try {
        await castAttack(page, 'attacker', 'victim');
        // Counted in ticks: on a busy machine two seconds passed before the turret had turned (2026-12-26).
        await page.waitForFunction(() => window.__e2eCast.laserSeen(), null, { timeout: 90000 });
    } finally {
        result = await page.evaluate(() => window.__e2eCast.finishLaser());
    }
    const { rows, colour } = result;
    const up = rows.filter(row => row.visible);
    table('TargetLaser after each shot', rows.slice(0, 35), ['tick', 'shot', 'age', 'visible', 'colour', 'dashOffset']);
    expect(up.length > 0 && rows.some(row => row.age >= 15) &&
        rows.every(row => row.visible === (row.age < 15)),
        'AC-1 Each rendered tick follows the 15-tick window from the latest shot', rows);
    expect(up.length > 0 && up.every(row => !row.selected && !row.enabled),
        'AC-5 No selection or Target Lines option is needed', up);
    expect(new Set(up.map(row => row.tick % 2)).size === 2 &&
        up.every(row => row.dashed === 1 && row.period > 0 &&
            Math.floor(row.dashOffset / (row.period / 2)) === (row.tick + 1) % 2),
        'AC-8 Only even ticks shift the dash by one pixel', up);
    expect(up.length > 0 && up.every(row => row.colour === colour &&
        row.caps.length === 2 && row.caps.every(cap => cap === colour)),
        'AC-9 Line and both caps match theater palette index 8', { colour, up });
    await caption(page, 'AC-1 AC-5 AC-8 AC-9: The dotted line disappears 15 ticks after the last shot.');
}
