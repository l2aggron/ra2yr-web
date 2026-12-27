// 5.5ai, SPEC-CLK-9 and -32. Record transitions in simulation ticks and
// inspect each rendered frame after Vehicle.update has set the shadow flags.
import { EventType, LandType, ObjectType, caption, frameCast, revealCast, spawnCast } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const map = 'bayopigs.map';
export const description = 'AC-4, AC-7: a Submarine dives, a hit surfaces it, a target in range keeps it up, and it dives again';
const [surface, diving, hidden, rising] = [0, 1, 2, 3];

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'speed 6 (60 ticks/s)', speed);
    const cells = await page.evaluate(([water, vehicle]) => {
        const { map, rules } = window.__ra2debug.game;
        const free = (t, name) => t && map.mapBounds.isWithinBounds(t) && t.landType === water &&
            !map.tileOccupation.getObjectsOnTile(t).length &&
            map.terrain.getPassableSpeed(t, rules.getObject(name, vehicle).speedType, false, false) > 0;
        for (const start of map.tiles.getAll()) {
            if (!free(start, 'SUB')) continue;
            const target = map.tiles.getByMapCoords(start.rx + 4, start.ry);
            if (free(target, 'DEST')) return [start, target].map(({ rx, ry }) => ({ rx, ry }));
        }
    }, [LandType.Water, ObjectType.Vehicle]);
    expect(!!cells, 'free water for SUB and DEST four cells apart', cells);
    if (!cells) return;
    await spawnCast(page, {});
    const reveal = await revealCast(page, [], { extraTiles: cells });
    const frame = await frameCast(page, [], { extraTiles: cells });
    expect(reveal.clear && frame.visible, 'both cells revealed and in frame', { reveal, frame });
    section('AC-4 AC-7 first dive');
    await caption(page, 'AC-4 AC-7: Watch the surfaced Submarine lose its shadow as the dive starts.');
    await page.evaluate(([change, fire]) => {
        const { game, renderableManager } = window.__ra2debug;
        const cast = window.__e2eCast;
        const rec = window.__dive = { changes: [], frames: [], shots: [], held: [] };
        game.events.subscribe(change, e => {
            if (e.target === cast.sub) rec.changes.push({ tick: game.currentTick, state: e.target.cloakableTrait.getCloakState() });
        });
        game.events.subscribe(fire, e => {
            if (e.gameObject === cast.sub && cast.sub.attackTrait.currentTarget?.obj === cast.dest)
                rec.shots.push(game.currentTick);
        });
        const update = game.update;
        game.update = function (...args) {
            const { sub, dest } = cast;
            const tick = game.currentTick;
            if (sub && rec.spawn === undefined) rec.spawn = tick;
            const result = update.apply(this, args);
            if (!sub) return result;
            const view = renderableManager.getRenderableByGameObject(sub);
            if (view && !rec.attached) {
                rec.attached = true;
                const render = view.update;
                view.update = function (...args) {
                    const result = render.apply(this, args);
                    let casters = 0;
                    this.get3DObject().traverseVisible(mesh => { if (mesh.castShadow) casters++; });
                    rec.frames.push({ tick: game.currentTick - 1, state: sub.cloakableTrait.getCloakState(), casters });
                    return result;
                };
                window.__restoreDive = () => { view.update = render; game.update = update; };
            }
            if (rec.ordered && !rec.gone && dest.isSpawned && sub.attackTrait.currentTarget?.obj === dest &&
                sub.attackTrait.isCurrentTargetInRange(sub, game))
                rec.held.push({ tick, state: sub.cloakableTrait.getCloakState() });
            return result;
        };
    }, [EventType.ObjectCloakChange, EventType.WeaponFire]);
    await spawnCast(page, {
        sub: ['SUB', ObjectType.Vehicle, 0, 0],
        dest: ['DEST', ObjectType.Vehicle, 4, 0, 'enemy'],
    }, { anchor: cells[0], merge: true, freeze: ['sub', 'dest'] });
    await page.waitForTimeout(1500);
    const first = await page.evaluate(() => window.__dive);
    const [start, end] = first.changes;
    expect(start?.state === diving && start.tick - first.spawn === 18 &&
        end?.state === hidden && end.tick - start.tick === 5, 'AC-4: dive at +18, Cloaked at +23', first.changes);
    const diveFrame = first.frames.find(f => f.state === diving);
    expect(first.frames.some(f => f.state === surface && f.casters > 0) && diveFrame?.casters === 0,
        'AC-7: shadow present on the surface and absent from the first rendered Cloaking frame', diveFrame);

    section('AC-3 AC-4 surfaced by a hit, held up, dives again');
    await caption(page, 'AC-3: A hit surfaces the Submarine. It stays up while the Destroyer is in range.');
    const ordered = await page.evaluate(() => {
        const { game, sub, dest } = window.__e2eCast;
        sub.moveTrait.setDisabled(false);
        sub.attackTrait.setDisabled(false);
        const weapon = sub.attackTrait.selectWeaponVersus(sub, game.createTarget(dest, dest.tile), game);
        if (!weapon || !sub.cloakableTrait.isCloaked()) return false;
        window.__dive.ordered = game.currentTick;
        // [SubTorpedo] DecloakToFire=no: the shot itself never surfaces the boat.
        sub.unitOrderTrait.addTask(sub.attackTrait.createAttackTask(game, dest, dest.tile, weapon, {}));
        sub.healthTrait.inflictDamage(5, dest, game);
        return true;
    });
    expect(ordered, 'AC-3: ordered attack from Cloaked', ordered);
    await page.waitForTimeout(3000);
    await caption(page, 'AC-4: With the Destroyer gone, the Submarine dives again after rearming.');
    await page.evaluate(() => {
        const { game, dest } = window.__e2eCast;
        window.__dive.gone = game.currentTick;
        if (!dest.isDestroyed) game.destroyObject(dest, undefined, true);
    });
    await page.waitForTimeout(4000);
    const rec = await page.evaluate(() => {
        window.__restoreDive?.();
        return window.__dive;
    });
    const { spawn, changes, ordered: order, shots, gone, frames, held } = rec;
    log(JSON.stringify({ spawn, changes, order, shots, gone, diveFrame }));
    const [, , up, surfaced, again, complete] = changes;
    const above = held.filter(h => h.tick >= surfaced?.tick);
    expect(shots.length > 0 && up?.state === rising && up.tick >= order && surfaced?.state === surface &&
        above.length > 18 && above.every(h => h.state === surface),
        'AC-3: fired and stayed surfaced past CloakDelay in range', { shots, ticks: above.length, changes });
    expect(again?.state === diving && again.tick >= gone && complete?.state === hidden && complete.tick - again.tick === 5,
        'AC-4: second dive after target removal', changes);
    const leaks = frames.filter(f => f.state !== surface && f.casters);
    expect(frames.some(f => f.state === rising) && frames.some(f => f.state === hidden) && !leaks.length,
        'AC-7: no shadow through either transition or while Cloaked', leaks);
}
