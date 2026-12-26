import {
    ObjectType, OrderType, spawnCast, castAttack, orderUnitsAtTile, castSelect,
    revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'An Armor crate protects both houses and a power plant, and a Firepower crate doubles a Tesla Coil';

export async function run({ page, config, expect }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'game speed 6', speed);

    const anchor = await page.evaluate(vehicle => {
        const { game, localPlayer } = window.__ra2debug;
        const { map } = game;
        const track = game.rules.getObject('HTNK', vehicle).speedType;
        const start = localPlayer.getOwnedObjects().find(o => o.isUnit() && o.isSpawned).tile;
        const distance = t => Math.max(Math.abs(t.rx - start.rx), Math.abs(t.ry - start.ry));
        const offsets = [[0, 0], [0, -1], [0, 2], [-2, 0], [0, -4], [1, 0], [2, 0], [1, 1], [2, 1], [0, 1], [-3, 1], [2, -1], [1, -1]];
        const spot = map.tiles.getAll().filter(t => distance(t) >= 14)
            .sort((a, b) => distance(a) - distance(b) || a.rx - b.rx || a.ry - b.ry)
            .find(t => offsets.every(([x, y]) => {
                const cell = map.tiles.getByMapCoords(t.rx + x, t.ry + y);
                return cell && map.mapBounds.isWithinBounds(cell) && cell.z === t.z && !cell.rampType &&
                    !map.tileOccupation.getObjectsOnTile(cell).length &&
                    map.terrain.getPassableSpeed(cell, track, false, false) > 0;
            }));
        if (!spot) throw new Error('No flat clearing for the crate and power plant');
        return { rx: spot.rx, ry: spot.ry };
    }, ObjectType.Vehicle);
    const cast = await spawnCast(page, {
        picker: ['ENGINEER', ObjectType.Infantry, 0, -1],
        friendly: ['MTNK', ObjectType.Vehicle, 0, 2],
        enemy: ['HTNK', ObjectType.Vehicle, -2, 0, 'enemy'],
        outside: ['MTNK', ObjectType.Vehicle, 0, -4],
        plant: ['GAPOWR', ObjectType.Building, 1, 0],
    }, { anchor, freeze: ['friendly', 'enemy', 'outside'] });
    const armor = await page.evaluate(({ rx, ry }) => {
        const { game } = window.__e2eCast;
        const bonus = game.rules.powerups.powerups.find(p => p.type === 0 /* PowerupType.Armor */);
        if (!game.crateGeneratorTrait.spawnCrateAt(game.map.tiles.getByMapCoords(rx, ry), bonus, game)) {
            throw new Error('Could not place Armor crate');
        }
        return bonus.data;
    }, anchor);
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    expect(revealed.clear && !framed.shrouded.length && framed.visible, 'cast visible and clear', framed);
    await castSelect(page, 'picker');
    await markAction(page, { caption: 'AC-5: The engineer will take Armor beside two rival tanks and a power plant.' });
    await orderUnitsAtTile(page, [cast.picker[0]], OrderType.Move, anchor);
    await page.waitForFunction(() => window.__e2eCast.picker.crateBonuses.armor !== 1, null, { timeout: 8000 });
    const values = await page.evaluate(() => {
        const cast = window.__e2eCast;
        return Object.fromEntries(['picker', 'friendly', 'enemy', 'plant', 'outside'].map(key =>
            [key, cast[key].crateBonuses.armor]));
    });
    expect(armor > 1 && ['picker', 'friendly', 'enemy', 'plant'].every(key => values[key] === armor),
        'AC-5 both houses and the plant gain Armor', values);
    expect(values.outside === 1, 'AC-5 the distant tank stays unprotected', values);
    await caption(page, 'AC-5: Both nearby tanks and the plant gained Armor. The distant tank did not.');
    await page.waitForTimeout(1200);
    await castSelect(page, 'plant');
    await caption(page, 'AC-7: Damage taken. The Rhino fires at the armoured power plant.');
    const hits = key => page.evaluate(watched => {
        const { game, [watched]: obj } = window.__e2eCast;
        const log = window.__e2eHits = [];
        let last = obj.healthTrait.getHitPoints();
        game.events.subscribe(() => {
            const now = obj.healthTrait.getHitPoints();
            if (now < last) log.push(last - now);
            last = now;
        });
    }, key);
    const waitHits = count => page.waitForFunction(n => window.__e2eHits.length >= n, count, { timeout: 15000 });
    const plain = await page.evaluate(() => {
        const { enemy, plant } = window.__e2eCast;
        enemy.attackTrait.setDisabled(false);
        const { rules, warhead } = enemy.primaryWeapon;
        return rules.damage * warhead.versesAgainst(plant);
    });
    await hits('plant');
    await castAttack(page, 'enemy', 'plant');
    await waitHits(1);
    const [lost] = await page.evaluate(() => window.__e2eHits);
    expect(lost === Math.floor(plain / armor) && lost < Math.floor(plain),
        'AC-7 a fired Rhino shell does less to the armoured plant', { plain, armor, lost });
    await caption(page, `AC-7: The shell took ${lost} HP. Without Armor it would take ${Math.floor(plain)} HP.`);
    await page.waitForTimeout(1500);

    // Second arm: damage dealt. The Tesla Coil comes after the Armor crate, so it carries no bonus yet.
    await page.evaluate(() => {
        const { game, enemy, friendly, outside } = window.__e2eCast;
        for (const unit of [enemy, friendly, outside]) game.unspawnObject(unit);
    });
    await spawnCast(page, {
        coil: ['TESLA', ObjectType.Building, 0, 1],
        target: ['APOC', ObjectType.Vehicle, -3, 1, 'enemy'],
    }, { anchor, merge: true, freeze: ['target'] });
    await hits('target');
    await castSelect(page, 'target');
    await caption(page, 'AC-7: Damage dealt. The Tesla Coil fires without a bonus.');
    await waitHits(1);
    const firepower = await page.evaluate(({ rx, ry }) => {
        const { game, target } = window.__e2eCast;
        target.healthTrait.health = 100;
        const bonus = game.rules.powerups.powerups.find(p => p.type === 1 /* PowerupType.Firepower */);
        if (!game.crateGeneratorTrait.spawnCrateAt(game.map.tiles.getByMapCoords(rx, ry - 1), bonus, game)) {
            throw new Error('Could not place Firepower crate');
        }
        return bonus.data;
    }, anchor);
    await caption(page, 'AC-7: A Grizzly takes a Firepower crate next to the coil.');
    const [before] = await page.evaluate(() => window.__e2eHits);
    // Only an armed picker may take Firepower (SPEC-CRATE-9), so a tank takes it.
    await spawnCast(page, { taker: ['MTNK', ObjectType.Vehicle, 2, -1] }, { anchor, merge: true });
    const taker = await page.evaluate(() => {
        window.__e2eCast.taker.attackTrait.setDisabled(true);
        return window.__e2eCast.taker.id;
    });
    await orderUnitsAtTile(page, [taker], OrderType.Move, { rx: anchor.rx, ry: anchor.ry - 1 });
    await page.waitForFunction(() => window.__e2eCast.coil.crateBonuses.firepower !== 1, null, { timeout: 8000 });
    const seen = await page.evaluate(() => {
        window.__e2eCast.target.healthTrait.health = 100;
        return window.__e2eHits.length;
    });
    await waitHits(seen + 1);
    const after = await page.evaluate(() => Math.max(...window.__e2eHits));
    expect(firepower > 1 && Math.abs(after - before * firepower) <= firepower,
        'AC-7 the coil bolt does more after Firepower', { before, firepower, after });
    await caption(page, `AC-7: One bolt took ${before} HP before the crate and ${after} HP after it.`);
    await page.waitForTimeout(1500);
}
