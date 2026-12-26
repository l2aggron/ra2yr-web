import {
    ObjectType, OrderType, spawnCast, orderUnitsAtTile, castSelect,
    revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'An Armor crate protects both houses and reduces damage to a power plant';

export async function run({ page, config, expect }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'game speed 6', speed);

    const anchor = await page.evaluate(vehicle => {
        const { game, localPlayer } = window.__ra2debug;
        const { map } = game;
        const track = game.rules.getObject('HTNK', vehicle).speedType;
        const start = localPlayer.getOwnedObjects().find(o => o.isUnit() && o.isSpawned).tile;
        const distance = t => Math.max(Math.abs(t.rx - start.rx), Math.abs(t.ry - start.ry));
        const offsets = [[0, 0], [0, -1], [0, 2], [-2, 0], [0, -4], [1, 0], [2, 0], [1, 1], [2, 1]];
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
    await caption(page, 'AC-7: Watch the power plant take one Rhino hit.');
    await page.waitForTimeout(800);
    const hit = await page.evaluate(() => {
        const { game, enemy, plant } = window.__e2eCast;
        const weapon = enemy.primaryWeapon;
        const raw = weapon.rules.damage;
        const normal = raw * weapon.warhead.versesAgainst(plant);
        const before = plant.healthTrait.getHitPoints();
        const damage = weapon.warhead.computeDamage(raw, plant, game);
        weapon.warhead.inflictDamage(damage, plant, { obj: enemy, player: enemy.owner, weapon }, game, true);
        return { normal, lost: before - plant.healthTrait.getHitPoints() };
    });
    expect(hit.lost > 0 && hit.lost === Math.floor(hit.normal / armor) && hit.lost < Math.floor(hit.normal),
        'AC-7 the actual HP loss includes Armor', hit);
    await caption(page, `AC-7: The plant lost ${hit.lost} HP. Without Armor it would lose ${Math.floor(hit.normal)} HP.`);
    await page.waitForTimeout(1500);
}
