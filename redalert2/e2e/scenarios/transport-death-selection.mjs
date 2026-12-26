import { gameSpeedState } from '../lib/browser.mjs';
import {
    ObjectType, spawnCast, boardTransport, castSelect, revealCast, frameCast, caption, captionOff,
} from '../lib/game.mjs';

export const description = 'AC-6 and AC-7 | Only the selected Battle Fortress passes selection to its GIs';

export async function run({ page, expect, config, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6', speed);
    await caption(page, 'AC-6 / AC-7 | Two GIs board each Battle Fortress');
    const cast = await spawnCast(page, {
        left: ['BFRT', ObjectType.Vehicle, -3, 3],
        right: ['BFRT', ObjectType.Vehicle, 3, -3],
        a: ['E1', ObjectType.Infantry, -4, 3],
        b: ['E1', ObjectType.Infantry, -3, 4],
        c: ['E1', ObjectType.Infantry, 4, -3],
        d: ['E1', ObjectType.Infantry, 3, -4],
    });
    const revealed = await revealCast(page);
    const framed = await frameCast(page, null, { padding: 0.7 });
    expect(revealed.clear && framed.visible, 'Both crews are visible and clear of shroud', { revealed, framed });
    for (const [key, crew] of [['left', ['a', 'b']], ['right', ['c', 'd']]]) {
        for (const gi of crew) await boardTransport(page, gi, key, { log });
        const loaded = await page.evaluate(([name, men]) => {
            const actors = window.__e2eCast;
            const passengers = actors[name].transportTrait.units;
            return passengers.length === 2 && men.every(id => passengers.includes(actors[id]) && !actors[id].isSpawned);
        }, [key, crew]);
        expect(loaded, 'Both assigned GIs are inside the ' + key + ' Fortress');
    }

    const selected = await castSelect(page, 'left');
    expect(selected.length === 1 && selected[0] === cast.left[0], 'Only the first Fortress is selected', selected);
    const hit = key => page.evaluate(name => {
        const target = window.__e2eCast[name];
        target.primaryWeapon.warhead.inflictDamage(target.healthTrait.getHitPoints(), target, undefined,
            window.__ra2debug.game, true);
        return target.isDestroyed;
    }, key);
    const read = () => page.evaluate(() => {
        const cast = window.__e2eCast;
        return {
            outside: [cast.a, cast.b, cast.c, cast.d].filter(unit =>
                unit.isSpawned && !unit.isDestroyed && !unit.limboData).map(unit => unit.id),
            selected: window.__ra2debug.unitSelection.getSelectedUnits().map(unit => unit.id),
        };
    });

    await caption(page, 'AC-6 | Destroy the selected Fortress on the left');
    await page.waitForTimeout(1000);
    expect(await hit('left'), 'AC-6 The first Fortress took lethal damage');
    await page.waitForTimeout(1000);
    const first = await read();
    expect(first.outside.length === 2 && first.selected.length === 2 &&
        [cast.a[0], cast.b[0]].every(id => first.outside.includes(id) && first.selected.includes(id)),
        'AC-6 Both GIs stand outside and are selected', first);

    await caption(page, 'AC-7 | Destroy the unselected Fortress on the right\nOnly the first two GIs should stay selected');
    await page.waitForTimeout(1000);
    expect(await hit('right'), 'AC-7 The second Fortress took lethal damage');
    await page.waitForTimeout(1000);
    const second = await read();
    expect(second.outside.length === 4 && second.selected.length === 2 &&
        first.selected.every(id => second.selected.includes(id)) &&
        [cast.c[0], cast.d[0]].every(id => !second.selected.includes(id)),
        'AC-7 Both new survivors stand outside and the selection is unchanged', second);
    await page.waitForTimeout(1000);
    await captionOff(page);
}
