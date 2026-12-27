import { EventType } from '../../src/game/event/EventType.ts';
import { gameSpeedState } from '../lib/browser.mjs';
import { installSoundLog, readSoundLog } from '../lib/audio.mjs';
import { installTickHook, plantOre, withOreIds } from '../lib/slaveMiner.mjs';
import {
    ObjectType, OrderType, caption, castAttack, castSelect, frameCast, markAction,
    orderUnits, revealCast, spawnCast,
} from '../lib/game.mjs';

export const description = '9.13 AC-14 | Bunker, Gattling, slave, drain and disguise at speed 6';
export const map = 'bayopigs.map';
export const startPos = 2;

const findStage = page => page.evaluate(type => {
    const { game, localPlayer } = window.__ra2debug;
    const { tiles, terrain, mapBounds, tileOccupation } = game.map;
    const home = localPlayer.getOwnedObjects().find(o => o.isUnit() && o.isSpawned).tile;
    const speed = game.rules.getObject('HTNK', type).speedType;
    const distance = t => Math.max(Math.abs(t.rx - home.rx), Math.abs(t.ry - home.ry));
    const clear = (t, z) => t && mapBounds.isWithinBounds(t) && t.z === z &&
        !tileOccupation.getObjectsOnTile(t).length && terrain.getPassableSpeed(t, speed, false, false) > 0;
    const cells = [];
    for (const [x, y, w, h] of [[0, 0, 5, 4], [6, 0, 6, 4], [0, 5, 6, 5], [8, 6, 4, 3]]) {
        for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) cells.push([x + i, y + j]);
    }
    for (const t of tiles.getAll().filter(t => mapBounds.isWithinBounds(t)).sort((a, b) => distance(a) - distance(b))) {
        if (cells.every(([x, y]) => clear(tiles.getByMapCoords(t.rx + x, t.ry + y), t.z))) {
            return { rx: t.rx, ry: t.ry };
        }
    }
    throw new Error('No clear stage for the cast');
}, ObjectType.Vehicle);

export async function run({ page, config, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'AC-14 speed 6', speed);
    const anchor = await findStage(page);
    const at = (x, y) => ({ rx: anchor.rx + x, ry: anchor.ry + y });
    const ore = [5, 6, 7, 8, 9].map(y => ({ ...at(5, y), dx: 5, dy: y }));
    const planted = await plantOre(page, withOreIds(ore), ObjectType.Overlay);
    expect(planted.ore === ore.length, 'Ore by the refinery', planted);
    const { Building, Vehicle, Infantry } = ObjectType;
    const ids = await spawnCast(page, {
        bunker: ['NATBNK', Building, 2, 1], tank: ['HTNK', Vehicle, 0, 2],
        gun: ['YTNK', Vehicle, 6, 1], power: ['GAPOWR', Building, 10, 1, 'enemy'],
        disc: ['DISK', Vehicle, 9, 3], miner: ['YAREFN', Building, 1, 6],
        spy: ['SPY', Infantry, 8, 6], mirage: ['MGTK', Vehicle, 10, 7],
    }, { anchor, freeze: ['gun', 'disc', 'spy', 'mirage'] });
    await installTickHook(page);
    await installSoundLog(page);
    await page.waitForFunction(() => {
        const { bunker, power, miner, mirage } = window.__e2eCast;
        return [bunker, power, miner].every(b => b.buildStatus === 1) && mirage.disguiseTrait.isDisguised()
            && window.__ra2debug.localPlayer.getOwnedObjects(true).some(o => o.isSpawned && o.slaveOwnerMiner === miner);
    });
    const sounds = await page.evaluate(() => {
        const c = window.__e2eCast;
        c.slaves = window.__ra2debug.localPlayer.getOwnedObjects(true).filter(o => o.isSpawned && o.slaveOwnerMiner === c.miner);
        const rules = c.game.rules.audioVisual;
        return [rules.bunkerWallsUpSound, rules.bunkerWallsDownSound];
    });
    const extraTiles = [...ore, at(11, 7), at(0, 9), at(11, 0)];
    const revealed = await revealCast(page, null, { extraTiles });
    const framed = await frameCast(page, null, { extraTiles });
    expect(revealed.clear, 'AC-14 cast out of shroud', revealed);
    expect(framed.visible, 'AC-14 cast on screen', framed);
    const line = text => 'Skirmish divergences | AC-14 | ' + text;
    await markAction(page, { caption: line('AC-1 AC-2 | Bunker walls rise and lower') });
    await castSelect(page, 'tank');
    await orderUnits(page, [ids.tank[0]], OrderType.Occupy, ids.bunker[0]);
    await page.waitForFunction(() => window.__e2eCast.bunker.tankBunkerTrait.isOccupied());
    await page.waitForTimeout(900);
    await castSelect(page, 'bunker');
    await orderUnits(page, [ids.bunker[0]], OrderType.DeploySelected);
    await page.waitForFunction(() => !window.__e2eCast.bunker.tankBunkerTrait.isOccupied());
    await page.waitForTimeout(600);
    const walls = (await readSoundLog(page)).filter(e => sounds.includes(e.name));
    log('Wall sounds ' + JSON.stringify(walls));
    expect(walls.length === 2 && walls.every((e, i) => e.name === sounds[i] && e.started), 'AC-1 AC-2 both wall sounds', walls);

    await caption(page, line('AC-5 AC-6 | Gattling cue before the first shot'));
    await castSelect(page, 'gun');
    await page.evaluate(([cue, fire]) => {
        const { game, gun } = window.__e2eCast;
        const ticks = window.__gunTicks = {};
        const off = game.events.subscribe(event => {
            if (event.gameObject !== gun) return;
            if (event.type === cue) ticks.cue ??= game.currentTick;
            if (event.type === fire) {
                ticks.shot = game.currentTick;
                off();
            }
        });
        gun.attackTrait.setDisabled(false);
    }, [EventType.GattlingStageUp, EventType.WeaponFire]);
    await castAttack(page, 'gun', 'power');
    await page.waitForFunction(() => window.__gunTicks.shot !== undefined);
    const ticks = await page.evaluate(() => {
        const { gun } = window.__e2eCast;
        gun.attackTrait.setDisabled(true);
        gun.unitOrderTrait.cancelAllTasks();
        return window.__gunTicks;
    });
    log('Gattling ticks ' + JSON.stringify(ticks) + ' lead seconds ' + (ticks.shot - ticks.cue) / speed.ticksPerSecond);
    expect(ticks.cue < ticks.shot, 'AC-5 cue precedes shot', ticks);

    await caption(page, line('AC-7 AC-8 | Damaged slave returns ore and heals after resting'));
    await page.waitForFunction(() => window.__e2eCast.slaves.some(s => s.harvesterTrait.ore > 0));
    await page.evaluate(() => {
        const c = window.__e2eCast;
        const slave = c.slave = c.slaves.find(s => s.harvesterTrait.ore > 0);
        const hp = slave.healthTrait;
        hp.inflictDamage(Math.floor(hp.getHitPoints() / 2), undefined, c.game);
        const record = window.__delivery = { damaged: hp.getHitPoints(), max: hp.getMaxHitPoints(), rest: c.miner.rules.slaveReloadRate };
        window.__e2eTickHooks.push(tick => {
            if (record.after !== undefined) return;
            if (!slave.harvesterTrait.ore) record.paid ??= tick;
            if (tick === record.paid + record.rest) record.after = hp.getHitPoints();
        });
    });
    await castSelect(page, 'slave');
    await page.waitForFunction(() => window.__delivery.after !== undefined, null, { timeout: 60000 });
    const delivery = await page.evaluate(() => window.__delivery);
    log('Slave HP and delivery ticks ' + JSON.stringify(delivery));
    expect(delivery.damaged < delivery.max && delivery.after === delivery.max, 'AC-7 healed after delivery', delivery);

    await caption(page, line('AC-9 | The drain beam follows the moving disc'));
    await castSelect(page, 'disc');
    await page.evaluate(() => {
        const { disc } = window.__e2eCast;
        disc.moveTrait.setDisabled(false);
        disc.attackTrait.setDisabled(false);
    });
    await orderUnits(page, [ids.disc[0]], OrderType.Attack, ids.power[0]);
    await page.waitForFunction(() => {
        const { disc, power } = window.__e2eCast;
        return disc.drainTrait.getTarget() === power;
    });
    await page.waitForTimeout(800);
    // The link outlives the first ticks of a move, so the beam has to travel with the disc.
    const away = at(6, 5);
    const frames = await page.evaluate(async ([id, move, rx, ry]) => {
        const { game, disc, power } = window.__e2eCast;
        const view = window.__ra2debug.renderableManager.getRenderableByGameObject(disc);
        const from = disc.position.worldPosition.clone();
        const samples = [];
        window.__ra2debug.actionsApi.orderUnits([id], move, rx, ry);
        for (let i = 0; i < 600; i++) {
            await new Promise(requestAnimationFrame);
            const plugin = view.plugins.find(p => p.animTarget === power);
            if (!plugin?.anim) break;
            const pos = disc.position.worldPosition;
            samples.push({ tick: game.currentTick, moved: pos.distanceTo(from), distance: plugin.anim.getPosition().distanceTo(pos) });
        }
        return samples;
    }, [ids.disc[0], OrderType.Move, away.rx, away.ry]);
    log('Drain frames ' + JSON.stringify(frames.slice(-12)));
    expect(frames.some(f => f.moved > 10) && frames.every(f => f.distance < 0.001), 'AC-9 beam tracks the moving disc', frames.slice(-12));
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__e2eCast.game.unspawnObject(window.__e2eCast.disc));

    await caption(page, line('AC-10 | A hit leaves the Spy disguised'));
    await castSelect(page, 'spy');
    const hit = await page.evaluate(() => {
        const { spy, game } = window.__e2eCast;
        const before = spy.healthTrait.getHitPoints();
        const disguise = spy.disguiseTrait.getDisguise();
        spy.healthTrait.inflictDamage(10, undefined, game);
        return { before, after: spy.healthTrait.getHitPoints(), retained: !!disguise && spy.disguiseTrait.getDisguise() === disguise };
    });
    log('Spy hit ' + JSON.stringify(hit));
    expect(hit.after > 0 && hit.after < hit.before && hit.retained, 'AC-10 Spy stays disguised', hit);
    await page.waitForTimeout(1000);

    await caption(page, line('AC-11 AC-12 | Conscript reveals Mirage, then disguise returns'));
    await castSelect(page, 'mirage');
    await spawnCast(page, { enemy: ['E2', Infantry, 11, 7, 'enemy'] }, { anchor, merge: true, freeze: ['enemy'] });
    await page.waitForFunction(() => !window.__e2eCast.mirage.disguiseTrait.isDisguised());
    await page.waitForTimeout(1000);
    const reveal = await page.evaluate(() => {
        const { game, enemy, mirage } = window.__e2eCast;
        const start = mirage.disguiseTrait.holdOffStartTick;
        game.destroyObject(enemy, undefined, true);
        return { start, removed: game.currentTick, delay: game.rules.general.infantryBlinkDisguiseTime };
    });
    await page.waitForFunction(() => window.__e2eCast.mirage.disguiseTrait.isDisguised());
    reveal.back = await page.evaluate(() => window.__e2eCast.mirage.disguiseTrait.getDisguisedAtTick());
    log('Mirage ticks ' + JSON.stringify(reveal));
    expect(reveal.back - reveal.start === reveal.delay, 'AC-11 AC-12 Mirage re-disguises on expiry', reveal);
    await page.waitForTimeout(1000);
}
