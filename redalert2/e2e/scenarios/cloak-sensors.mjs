// SPEC-CLK-15, -24, -31. Take both visibility samples before firing:
// a hit can start Uncloaking and invalidate the second sample.
import { EventType, LandType, ObjectType, caption, frameCast, revealCast, spawnCast } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const map = 'bayopigs.map';
export const description = 'AC-8, AC-2: only our Destroyer reveals the Cloaked enemy Squid to us';

const sample = page => page.evaluate(() => {
    const { sqd, dest } = window.__e2eCast;
    const renderable = window.__ra2debug.renderableManager.getRenderableByGameObject(sqd);
    return {
        distance: Math.abs(dest.tile.rx - sqd.tile.rx),
        cloaked: sqd.cloakableTrait.isCloaked(),
        sensed: dest.owner.cloakSensors.senses(sqd.tile),
        visible: renderable?.get3DObject()?.visible,
        opacity: renderable?.lastCloakOpacity,
    };
});

const move = (page, distance) => page.evaluate(dx => {
    const { game, dest, sqd } = window.__e2eCast;
    const tile = game.map.tiles.getByMapCoords(sqd.tile.rx + dx, sqd.tile.ry);
    dest.moveTrait.teleportUnitToTile(tile, undefined, true, false, game);
}, distance);

export async function run({ page, config, expect, section }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'speed 6 (60 ticks/s)', speed);
    const cells = await page.evaluate(([water, vehicle]) => {
        const { game, localPlayer } = window.__ra2debug;
        const { map } = game;
        const types = ['SQD', 'DEST'].map(name => game.rules.getObject(name, vehicle).speedType);
        const free = t => t && map.mapBounds.isWithinBounds(t) && t.landType === water &&
            !map.tileOccupation.getObjectsOnTile(t).length &&
            types.every(type => map.terrain.getPassableSpeed(t, type, false, false) > 0);
        for (const t of map.tiles.getAll()) {
            if (!free(t) || localPlayer.cloakSensors.senses(t)) continue;
            const cells = [0, 5, 12].map(dx => map.tiles.getByMapCoords(t.rx + dx, t.ry));
            if (cells.every(free)) return cells.map(({ rx, ry }) => ({ rx, ry }));
        }
    }, [LandType.Water, ObjectType.Vehicle]);
    expect(!!cells, 'three free water cells at offsets 0, 5 and 12', cells);
    if (!cells) return;
    await spawnCast(page, {});
    const reveal = await revealCast(page, [], { extraTiles: cells });
    const frame = await frameCast(page, [], { extraTiles: cells });
    expect(reveal.clear && frame.visible, 'all three cells revealed and in frame', { reveal, frame });
    section('AC-8 visibility');
    await caption(page, 'AC-8: At five cells the Destroyer sees the Cloaked Squid at half opacity.');
    await spawnCast(page, {
        sqd: ['SQD', ObjectType.Vehicle, 0, 0, 'enemy'],
        dest: ['DEST', ObjectType.Vehicle, 5, 0],
    }, { anchor: cells[0], merge: true, freeze: ['sqd', 'dest'] });
    await page.waitForTimeout(2200);
    const near = await sample(page);
    expect(near.distance === 5 && near.cloaked && near.sensed && near.visible && near.opacity === 0.5,
        'AC-8: Cloaked and drawn at Shadowy', near);
    await caption(page, 'AC-8: At twelve cells the Squid disappears from the revealed water.');
    await move(page, 12);
    await page.waitForTimeout(1500);
    const far = await sample(page);
    expect(far.distance === 12 && far.cloaked && !far.sensed && far.visible === false,
        'AC-8: still Cloaked, hidden outside the disc', far);

    section('AC-2 ordered attack');
    await caption(page, 'AC-2: Back at five cells, the Destroyer attacks the Cloaked Squid on order.');
    await move(page, 5);
    await page.waitForTimeout(500);
    const order = await page.evaluate(fire => {
        const { game, dest, sqd } = window.__e2eCast;
        dest.moveTrait.setDisabled(false);
        dest.attackTrait.setDisabled(false);
        const weapon = dest.attackTrait.selectWeaponVersus(dest, game.createTarget(sqd, sqd.tile), game);
        if (!weapon || !sqd.cloakableTrait.isCloaked()) return false;
        window.__sensorShot = false;
        game.events.subscribe(fire, event => {
            if (event.gameObject === dest && dest.attackTrait.currentTarget?.obj === sqd) window.__sensorShot = true;
        });
        dest.unitOrderTrait.addTask(dest.attackTrait.createAttackTask(game, sqd, sqd.tile, weapon, {}));
        return true;
    }, EventType.WeaponFire);
    expect(order, 'AC-2: a weapon accepts the Cloaked target', order);
    await page.waitForTimeout(4000);
    const fired = await page.evaluate(() => window.__sensorShot);
    expect(fired === true, 'AC-2: Destroyer fired at the Squid', { fired });
}
