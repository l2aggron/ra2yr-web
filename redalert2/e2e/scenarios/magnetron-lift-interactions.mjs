// yr-magnetron-lift-interactions. One skirmish at speed 6 (60 ticks/s).
import {
    LandType, ObjectType, boardTransport, caption, castSelect, frameCast,
    markAction, revealCast, muteBots, spawnCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Magnetron drops on a plant, an MCV and a high bridge, lifted gunners, Carrier aircraft and Squid stun';
export const map = 'grinder.map'; // Meat Grinder has long high bridges over water.

const V = ObjectType.Vehicle;
const scenes = [
    ['plant', 'AC-1 | A falling tank hits the power plant twice'],
    ['mcv', 'AC-2 | The same tank hits an MCV once'],
    ['fort', 'AC-5 | Passengers shoot while the Battle Fortress hangs'],
    ['carrier', 'AC-7, AC-8, AC-9 | Aircraft crash on capture, storage refills and launches stop'],
    ['squid', 'AC-3 | Capture ejects and stuns the Giant Squid'],
    ['deck', 'AC-10 | A tank released above the high bridge lands on the deck'],
];

// One finite sweep per setup. Prefer the interior so the camera can centre on the cast.
function findSite([kind, vehicle, water]) {
    const { game } = window.__ra2debug;
    const { map } = game;
    const speed = game.rules.getObject('MTNK', vehicle).speedType;
    const cells = map.tiles.getAll().filter(t => map.mapBounds.isWithinBounds(t));
    const cx = cells.reduce((sum, t) => sum + t.rx, 0) / cells.length;
    const cy = cells.reduce((sum, t) => sum + t.ry, 0) / cells.length;
    const distance = t => (t.rx - cx) ** 2 + (t.ry - cy) ** 2;
    cells.sort((a, b) => distance(a) - distance(b));
    const free = t => t && map.mapBounds.isWithinBounds(t)
        && !map.tileOccupation.getObjectsOnTile(t).some(o => o.isTechno());
    const land = t => free(t) && t.onBridgeLandType === undefined && !t.rampType
        && map.terrain.getPassableSpeed(t, speed, false, false) > 0;
    const sea = t => free(t) && t.landType === water && t.onBridgeLandType === undefined;
    const deck = t => free(t) && t.onBridgeLandType !== undefined
        && map.tileOccupation.getBridgeOnTile(t)?.isHighBridge();
    const axes = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const origin of cells) {
        const { rx, ry } = origin;
        const at = (x, y) => map.tiles.getByMapCoords(rx + x, ry + y);
        if (kind === 'deck') {
            if (!deck(origin) || origin.landType !== water) continue;
            for (const [dx, dy] of axes) {
                if (Array.from({ length: 9 }, (_, i) => at(dx * i, dy * i)).every(deck)) {
                    return { rx, ry, dx, dy };
                }
            }
        } else if (kind === 'squid' || kind === 'carrier') {
            if (!sea(origin)) continue;
            const adjacent = axes.find(([x, y]) => sea(at(x, y)));
            if (!adjacent) continue;
            for (let x = -9; x <= 9; x++) {
                for (let y = -9; y <= 9; y++) {
                    const gap = Math.hypot(x, y);
                    if (gap < 5 || gap > 9 || !land(at(x, y))) continue;
                    // The Carrier's prey stands on the shore beside the Magnetron.
                    const prey = axes.map(([dx, dy]) => [x + 2 * dx, y + 2 * dy]).find(([px, py]) => land(at(px, py)));
                    if (prey) return { rx, ry, x, y, adjacent, prey };
                }
            }
        } else if (land(origin)) {
            let clear = true;
            for (let x = 0; clear && x <= 9; x++) {
                for (let y = -1; y <= 2; y++) {
                    const t = at(x, y);
                    if (!land(t) || t.z !== origin.z || map.tileOccupation.getObjectsOnTile(t).length) {
                        clear = false;
                        break;
                    }
                }
            }
            if (clear) return { rx, ry };
        }
    }
    if (kind === 'squid' || kind === 'carrier') return null;
    throw new Error(kind + ': no clear ' + (kind === 'deck' ? 'high bridge lane' : 'level firing lane'));
}

async function stage(page, kind, anchor) {
    const cast = { lifter: ['TELE', V, 0, 0], victim: ['MTNK', V, 9, 0, 'enemy'] };
    if (kind === 'plant') cast.target = ['GAPOWR', ObjectType.Building, 4, -1];
    if (kind === 'mcv') cast.target = ['AMCV', V, 5, 0];
    if (kind === 'fort') {
        cast.lifter = ['TELE', V, 0, 0, 'enemy'];
        cast.victim = ['BFRT', V, 9, 0];
        cast.gi = ['E1', ObjectType.Infantry, 9, 1];
        cast.target = ['AMCV', V, 6, 1, 'enemy'];
    }
    if (kind === 'carrier') {
        cast.lifter = ['TELE', V, anchor.x, anchor.y];
        cast.victim = ['CARRIER', V, 0, 0, 'enemy'];
        cast.target = ['AMCV', V, ...anchor.prey];
    }
    if (kind === 'squid') {
        cast.lifter = ['TELE', V, anchor.x, anchor.y];
        cast.victim = ['DEST', V, 0, 0, 'enemy'];
        cast.squid = ['SQD', V, ...anchor.adjacent];
    }
    if (kind === 'deck') {
        // Set the layer before spawning, as in bridge-deck-shadow.
        await page.evaluate(([{ rx, ry, dx, dy }, vehicle]) => {
            const { game, localPlayer } = window.__ra2debug;
            const enemy = game.playerList.getCombatants().find(p => p !== localPlayer
                && !p.isObserver && !game.alliances.areAllied(p, localPlayer));
            const spawn = (name, owner, offset) => {
                const tile = game.map.tiles.getByMapCoords(rx + offset * dx, ry + offset * dy);
                const unit = game.createUnitForPlayer(game.rules.getObject(name, vehicle), owner);
                unit.onBridge = true;
                unit.position.tileElevation = game.map.tileOccupation.getBridgeOnTile(tile).tileElevation;
                game.spawnObject(unit, tile);
                unit.attackTrait.setDisabled(true);
                return unit;
            };
            window.__e2eCast = { game, lifter: spawn('TELE', localPlayer, 8), victim: spawn('MTNK', enemy, 0) };
        }, [anchor, V]);
    } else {
        await spawnCast(page, cast, { anchor, freeze: Object.keys(cast) });
    }
}

// The watchdog only bounds a stalled game. All observations and orders run on
// the simulation thread, including the snapshots on both sides of capture.
async function exercise(kind) {
    const { game, lifter, victim, target, squid, gi } = window.__e2eCast;
    const hp = unit => unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints();
    const attack = (unit, goal) => {
        unit.moveTrait.setDisabled(false);
        unit.attackTrait.setDisabled(false);
        unit.unitOrderTrait.cancelAllTasks();
        unit.unitOrderTrait.addTask(unit.attackTrait.createAttackTask(
            game, goal, goal.tile, unit.primaryWeapon, { force: true }));
    };
    const lift = victim.magnetizedTrait;
    const air = kind === 'carrier' ? victim.airSpawnTrait : undefined;
    const flying = () => air.spawns.filter(p => p.isSpawned && !p.isDestroyed && !p.isCrashing);
    const start = game.currentTick;
    const facts = { kind, start };
    const check = (ok, message) => {
        if (!ok) throw new Error(message + ' ' + JSON.stringify(facts));
    };
    const drop = kind === 'plant' || kind === 'mcv';
    if (drop) {
        victim.healthTrait.setHitPoints(101);
        facts.tankHp = hp(victim);
        const rules = game.rules.combatDamage;
        facts.damage = Math.floor(rules.fallingDamageMultiplier *
            (rules.currentStrengthDamage ? facts.tankHp : victim.rules.strength));
        facts.before = hp(target);
        check(facts.tankHp === 101 && facts.damage > 0 && facts.before > facts.damage,
            'A single hit must leave the target alive');
    }
    let waiting = 'Magnetron capture';
    let aiming = false;
    const aim = () => {
        attack(lifter, victim);
        aiming = true;
        waiting = 'Magnetron capture';
    };
    if (squid) {
        waiting = 'Squid attached to ship';
        attack(squid, victim);
    } else if (air) {
        waiting = 'Carrier aircraft airborne';
        attack(victim, target);
    } else {
        if (gi) victim.attackTrait.setDisabled(false);
        aim();
    }

    let cooldown = 0;
    function sample(tick, planes, attached) {
        const held = lift.isHeldBy(lifter);
        if (!aiming) {
            if (squid ? victim.parasiteableTrait.getParasite() === squid
                : flying().some(p => p.position.tileElevation > 0)) {
                facts.ready = tick;
                aim();
            }
            return false;
        }
        if (facts.capture === undefined) {
            if (!held) return false;
            facts.capture = tick;
            if (squid) {
                facts.until = squid.unitOrderTrait.paralyzedUntil;
                facts.stun = 3 * squid.primaryWeapon.rules.rof;
                check(attached && !victim.parasiteableTrait.getParasite() && squid.isSpawned
                    && !squid.isDestroyed && facts.until === tick + facts.stun,
                'AC-3: attached Squid must exit and receive three ROFs of stun on capture');
                return true;
            }
            if (air) {
                facts.airborne = planes.map(p => p.id);
                facts.crashing = planes.filter(p => p.isCrashing).map(p => p.id);
                check(planes.length && planes.every(p => p.isCrashing),
                    'AC-7: every live aircraft must start crashing on capture');
                facts.capacity = victim.rules.spawnsNumber;
            }
            if (gi) facts.before = hp(target);
        }
        if (facts.release !== undefined) {
            if (!victim.isDestroyed && lift.isActive()) return false;
            if (drop) {
                facts.after = hp(target);
                const hits = kind === 'plant' ? 2 : 1;
                check(victim.isDestroyed && facts.after === Math.max(0, facts.before - hits * facts.damage),
                    kind === 'plant' ? 'AC-1: expected two landing hits' : 'AC-2: expected one landing hit');
            } else {
                facts.onBridge = victim.onBridge;
                facts.height = victim.position.tileElevation;
                check(!victim.isDestroyed && victim.isSpawned && hp(victim) > 0 && facts.onBridge
                    && facts.height === facts.deck && victim.tile.rx === facts.rx && victim.tile.ry === facts.ry,
                'AC-10: tank must survive on the same deck cell');
            }
            return true;
        }
        if (!held) {
            facts.ended = { tick, lifterTasks: lifter.unitOrderTrait.getTasks?.().map((t) => t.constructor.name),
                lifterTarget: lifter.attackTrait.currentTarget?.obj?.name, falling: lift.isActive(), lifterDead: lifter.isDestroyed };
        }
        check(held, 'Hold ended before ' + waiting);
        if (gi) {
            waiting = 'passenger damage during the lift';
            facts.after = hp(target);
            check(victim.transportTrait.units.includes(gi) && victim.attackTrait.isDisabled(),
                'AC-5: GI must be aboard and Fortress attack disabled');
            const gunner = victim.openToppedTrait.getGunners().find(g => g.passenger === gi);
            const next = gunner?.weapon.getCooldownTicks() ?? 0;
            const seen = [gunner?.target === lifter ? 'lifter' : gunner?.target === target ? 'target' : String(gunner?.target?.name),
                next, hp(lifter), hp(target), +victim.position.tileElevation.toFixed(1), victim.tile.rx].join(' ');
            (facts.trace ??= []).push(`${tick} ${seen}`);
            if (tick > facts.capture && next > cooldown && gunner.target === target) facts.shot = tick;
            cooldown = next;
            return facts.shot !== undefined && facts.after < facts.before && victim.position.tileElevation > 0;
        }
        if (air) {
            waiting = 'full storage and launch suppression';
            check(!flying().length, 'AC-9: launched during lift');
            facts.stored = air.availableSpawns;
            if (facts.stored === facts.capacity) {
                if (facts.refill === undefined) {
                    facts.refill = tick;
                    check(!air.prepareLaunch(victim, game.createTarget(target, target.tile), game)
                        && air.availableSpawns === facts.capacity, 'AC-9: launch request must be rejected');
                }
            } else {
                check(facts.refill === undefined && tick - facts.capture < 10,
                    'AC-8: storage must refill within ten ticks and stay full');
            }
            return facts.refill !== undefined && tick - facts.refill >= 60;
        }
        const tile = victim.tile;
        const height = victim.position.tileElevation;
        if (drop) {
            waiting = 'tank above target';
            if (!game.map.tileOccupation.getObjectsOnTile(tile).includes(target) || height <= 0) return false;
            check(hp(target) === facts.before && hp(victim) === facts.tankHp, 'Health changed before release');
        } else {
            waiting = 'tank above high bridge deck';
            const bridge = game.map.tileOccupation.getBridgeOnTile(tile);
            if (!bridge?.isHighBridge() || height <= bridge.tileElevation) return false;
            facts.deck = bridge.tileElevation;
        }
        Object.assign(facts, { release: tick, rx: tile.rx, ry: tile.ry, releaseHeight: height });
        lifter.unitOrderTrait.cancelAllTasks();
        lift.letGo();
        waiting = 'landing after release';
        return false;
    }

    const update = game.update;
    let timer;
    try {
        return await new Promise((resolve, reject) => {
            const timeout = () => reject(new Error(kind + ': timeout waiting for ' + waiting + ' ' + JSON.stringify(facts)));
            timer = setTimeout(timeout, 30000);
            let done = false;
            game.update = function (...args) {
                const tick = game.currentTick;
                const planes = air && facts.capture === undefined ? flying() : [];
                const attached = squid && victim.parasiteableTrait.getParasite() === squid;
                const result = update.apply(this, args);
                if (!done && game.currentTick !== tick) {
                    try {
                        if (sample(tick, planes, attached)) {
                            done = true;
                            resolve({ ...facts, ticks: game.currentTick - start });
                        } else if (game.currentTick - start >= 900) {
                            done = true;
                            timeout();
                        }
                    } catch (error) {
                        done = true;
                        reject(error);
                    }
                }
                return result;
            };
        });
    } finally {
        clearTimeout(timer);
        game.update = update;
    }
}

export async function run({ page, config, expect, section, log }) {
    // A live bot fights beside the stages: in one of 18 rounds the plant lost 36 HP more than the landing deals.
    // LIFT_BOT=1 leaves the bot alive; LIFT_STAGES=fort,fort repeats stages.
    if (process.env.LIFT_BOT !== '1') await muteBots(page);
    const wanted = process.env.LIFT_STAGES?.split(',') ?? scenes.map(([kind]) => kind);
    let marked = false;
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6 at 60 ticks/s', speed);
    for (const [kind, label] of wanted.map((name) => scenes.find(([kind]) => kind === name))) {
        section(label);
        const anchor = await page.evaluate(findSite, [kind, V, LandType.Water]);
        if (!anchor) {
            log(`SKIP ${label}: no water in Magnetron range of the shore`);
            continue;
        }
        await stage(page, kind, anchor);
        const revealed = await revealCast(page);
        const framed = await frameCast(page, null, { padding: 0.65 });
        expect(revealed.clear, 'All actors clear of shroud', revealed);
        expect(framed.visible && !framed.shrouded.length, 'All actors visible', framed);
        const line = 'magnetron-lift-interactions\n' + label;
        if (!marked) await markAction(page, { caption: line });
        else await caption(page, line);
        marked = true;
        if (kind === 'fort') await boardTransport(page, 'gi', 'victim', { polls: 0, log });
        await castSelect(page, kind === 'deck' || kind === 'squid' ? 'victim' : ['victim', 'target']);
        const result = await page.evaluate(exercise, kind);
        log(JSON.stringify(result) + ' (' + (result.ticks / 60).toFixed(2) + ' s at speed 6)');
        // Retire this cast before framing the next one so it cannot acquire new targets.
        await page.evaluate(() => {
            const { game, ...actors } = window.__e2eCast;
            for (const actor of Object.values(actors)) {
                if (!actor.isDestroyed && actor.isSpawned) game.limboObject(actor, { selected: false });
            }
        });
    }
}
