import '@/game/GameFactory';
import { test, expect } from 'bun:test';
import { ObjectType as T } from '@/engine/type/ObjectType';
import { Mission } from '@/game/type/Mission';
import { MovementZone } from '@/game/type/MovementZone';
import { Team } from '@/game/team/Team';
import { Coords } from '@/game/Coords';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { Warhead } from '@/game/Warhead';
import { HouseProduction } from '@/game/house/HouseProduction';
import { Techno } from '@/game/gameobject/Techno';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

function scene() {
    const sent: number[] = [], draws: number[] = [], rolls: number[] = [], objects: any[] = [];
    const owner: any = { isAi: true, getOwnedObjectsByType: (t: T) => objects.filter(o => o.type === t) };
    const cells = Array.from({ length: 16 }, (_, rx) => ({ rx, ry: 0, z: 0 }));
    const game: any = {
        isCampaign: true, currentTick: 20, teams: [], traits: { filter: () => [] }, events: { dispatch() {} },
        rules: { general: { suspendPriority: 1, suspendDelay: 2, baseDefenseDelay: .25, guardModeStray: 512 },
            ai: { computerBaseDefenseResponse: 3 }, combatDamage: {},
            missionControl: (m: Mission) => ({ recruitable: m !== Mission.Sleep, rate: .1 }),
            getLandRules: () => ({ getSpeedModifier: () => 1 }) },
        map: { tiles: { getByMapCoords: (x: number, y: number) => y === 0 ? cells[x] : undefined },
            isWithinBounds: () => true, tileOccupation: { getBridgeOnTile: () => undefined, getGroundObjectsOnTile: () => [] } },
        generateRandomInt(a: number, b: number) { draws.push(b); return rolls.shift() ?? 0; },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        isAlliedWithObject: (a: any, b: any) => a.owner === b.owner,
        getAllPlayers: () => [], isValidTarget: () => true, createTarget: (obj: any) => ({ obj }),
    };
    game.houseProduction = new HouseProduction(game);
    const weapon = { range: 1, projectileRules: { isAntiGround: true }, warhead: { rules: { verses: new Map() } } };
    function add(id: number, threatPosed = 1, type = T.Infantry, x = 0): any {
        const unit: any = { id, owner, type, isSpawned: true, tile: cells[x], primaryWeapon: weapon,
            position: { getMapPosition: () => ({ x: unit.tile.rx * 256 + 128, y: 128 }) },
            isBuilding: () => type === T.Building, isTechno: () => true, isInfantry: () => type === T.Infantry,
            isVehicle: () => type === T.Vehicle, isUnit: () => false, onAttack() {}, resetGuardModeToIdle() {},
            rules: { threatPosed, movementZone: MovementZone.Normal }, moveTrait: { maxSpeed: 10 },
            recruitableA: true, recruitableB: true, armedTrait: { computeGuardScanRange: () => 2 },
            attackTrait: { selectWeaponVersus: () => weapon, chosenWeapon: () => weapon, isFireIllegal: () => false,
                vhpThreatScore: () => 1, createAttackTask: (_: any, target: any) => Object.assign(new Task(), { target }) },
            healthTrait: { health: 100, level: 0, getHitPoints() { return this.health; },
                inflictDamage(n: number) { this.health -= n; sent.push(-1); } } };
        const orders = new UnitOrderTrait(unit);
        unit.unitOrderTrait = orders;
        const push = orders.addTask.bind(orders);
        orders.addTask = task => { sent.push(id); push(task); };
        objects.unshift(unit);
        return unit;
    }
    const victim = add(90, 0, T.Building);
    victim.primaryWeapon = victim.attackTrait = victim.armedTrait = undefined;
    const attacker = add(99, 100, T.Vehicle);
    attacker.owner = {};
    const hit = () => new Warhead({} as any).inflictDamage(1, victim, { obj: attacker } as any, game);
    return { game, owner, cells, add, victim, attacker, hit, sent, draws, rolls };
}

test('small AC-1,2,15 gates precede the draw and the building answers before damage', () => {
    const { game, owner, victim, attacker, hit, add, draws, sent } = scene();
    add(1);
    for (const [obj, key, value] of [[game, 'isCampaign', false], [owner, 'isInPlayerControl', true],
        [attacker, 'owner', owner], [attacker, 'limboData', {}], [attacker, 'isSpawned', false],
        [attacker, 'type', T.Aircraft], [attacker, 'type', T.Building], [victim.rules, 'insignificant', true], [victim.rules, 'wall', true],
        [victim, 'primaryWeapon', {}], [victim.rules, 'undeploysInto', 'MCV']] as const) {
        victim.art = { foundation: { width: 1, height: 1 } };
        const old = obj[key];
        obj[key] = value;
        hit();
        expect(draws).toEqual([]);
        expect('baseDefenseUntil' in attacker).toBeFalse();
        obj[key] = old;
    }
    sent.length = 0;
    hit();
    expect(sent).toEqual([1, -1]);
});

test('small AC-3,4 ToProtect skips threshold crossings, Whiner alone never answers', () => {
    const { victim, add, hit, sent } = scene();
    add(1);
    victim.type = T.Vehicle;
    victim.isBuilding = () => false;
    victim.rules.toProtect = true;
    hit();
    victim.healthTrait.inflictDamage = function () { this.health--; this.level++; sent.push(-1); };
    hit();
    victim.rules.toProtect = false;
    add(2);
    victim.team = { type: { whiner: true } };
    hit();
    expect(sent).toEqual([-1, 1, -1, -1]);
});

test('small AC-5,6,7 suspend before scanning, skip vehicles for a slave', () => {
    const { game, owner, victim, cells, add, sent, hit } = scene();
    const vehicle = add(1, 1, T.Vehicle);
    const member = add(2);
    const team = Object.assign(Object.create(Team.prototype), { game, owner, type: { priority: 0 },
        members: [member], sentAt: new Map(), enterIdleMode() {} });
    member.team = team;
    game.teams.push(team, { owner, type: { priority: 1 } });
    add(3).recruitableA = false;
    add(4).recruitableB = false;
    add(5).team = { type: {} };
    add(6).attackTrait.selectWeaponVersus = () => undefined;
    add(7, 1, T.Vehicle).rules.harvester = true;
    add(8, 1, T.Vehicle).limboData = { bunker: {} };
    add(9).unitOrderTrait.addTask(Object.assign(new Task(), { getMission: () => Mission.Sleep }));
    sent.length = 0;
    cells[3].z = 3;
    add(10, 1, T.Infantry, 3);
    hit();
    expect(team.isSuspended).toBeTrue();
    expect(team.suspendTimer).toEqual({ start: 20, left: 1800 });
    vehicle.unitOrderTrait.cancelAllTasks();
    member.unitOrderTrait.cancelAllTasks();
    victim.slaveOwnerMiner = { isSpawned: true };
    hit();
    expect(sent).toEqual([2, 1, -1, 2, -1]);
});

test('small AC-6 GetFireError 5 and disguise-free weapon selection', () => {
    const { add, hit, sent } = scene();
    add(1).attackTrait.isFireIllegal = () => true;
    const unit = add(2);
    unit.attackTrait.selectWeaponVersus = (...args: any[]) => args[5] ? unit.primaryWeapon : undefined;
    hit();
    expect(sent).toEqual([2, -1]);
});

test('small AC-8,11 negative weight ends the scan, strict excess alone starts the timer', () => {
    const { attacker, game, add, sent, hit } = scene();
    attacker.rules.threatPosed = 1;
    const first = add(1, 3);
    const busy = add(2, 3);
    busy.attackTrait.currentTarget = { obj: attacker };
    const last = add(3);
    last.attackTrait.selectWeaponVersus = () => { throw Error('scan continued'); };
    hit();
    expect(sent).toEqual([-1]);
    busy.attackTrait.currentTarget = { obj: { primaryWeapon: {} } };
    last.recruitableB = false;
    hit();
    expect(attacker.baseDefenseUntil).toBeUndefined();
    first.unitOrderTrait.cancelAllTasks();
    last.recruitableB = true;
    last.attackTrait.selectWeaponVersus = () => last.primaryWeapon;
    hit();
    expect(attacker.baseDefenseUntil).toBe(245);
    hit();
    game.currentTick = 245;
    first.unitOrderTrait.cancelAllTasks();
    last.unitOrderTrait.cancelAllTasks();
    hit();
    expect(sent).toEqual([-1, 1, -1, 1, 3, -1, -1, 1, 3, -1]);
});

test('small AC-8,9 travel frames, strict exchange and tied minimum replacement', () => {
    const { add, sent, hit, draws } = scene();
    [1, 1, 3, 3, 4, 5, 99, 6].forEach((v, i) => add(i + 1, v));
    add(9, 80, T.Vehicle, 5);
    hit();
    // In units of 1024, 99 misses zero and sets min to 1. Both ones become 6,
    // leaving min 3. Vehicle 9 scores 80 / trunc(1024/10) < 3, so it misses.
    // Strict exchanges move IDs 6 and 5 ahead of the tied threes.
    expect(sent).toEqual([8, 8, 6, 5, 3, 4, -1]);
    expect(draws).toHaveLength(6);
});

test('small AC-10,12,14 Rescue cadence and both Area Guard draws', () => {
    const { game, add, rolls, draws, victim, attacker, hit } = scene();
    const a = add(1), b = add(2), c = add(3);
    c.team = { type: { isBaseDefense: true } };
    rolls.push(65, 66, 0, 2);
    hit();
    const task = a.unitOrderTrait.getTasks()[0];
    expect(task?.getMission()).toBe(Mission.Rescue);
    const before = a.unitOrderTrait.getHash();
    task.onTick(a);
    expect(task.children[0].target).toBe(attacker);
    expect(a.unitOrderTrait.getHash()).not.toBe(before);
    task.children.length = 0;
    game.currentTick = 111;
    task.onTick(a);
    expect(task.children).toHaveLength(0);
    game.currentTick++;
    task.onTick(a);
    expect(draws).toEqual([99,99,99,2,2]);
    for (const unit of [b,c]) {
        expect(unit.guardArea.housePost).toBeTrue();
        expect(unit.guardArea.tile).toBe(victim.tile);
        expect(unit.unitOrderTrait.getTasks()[0].target).toBe(attacker);
    }
});

test('small AC-13 lost victim and friendly attacker, search from current cell then take a post', () => {
    const { game, owner, cells, add, victim, attacker, hit } = scene();
    const unit = add(1);
    victim.tile = cells[10];
    const enemy = add(2, 1, T.Vehicle, 2);
    enemy.owner = attacker.owner;
    game.getAllPlayers = () => [{ getOwnedObjects: () => [enemy] }];
    hit();
    const task = unit.unitOrderTrait.getTasks()[0];
    expect(task?.getMission()).toBe(Mission.Rescue);
    victim.isDestroyed = true;
    victim.tile = undefined;
    attacker.owner = owner;
    task.onTick(unit);
    expect(task.children[0]?.target).toBe(enemy);
    task.children.length = 0;
    game.currentTick += 100;
    enemy.limboData = {};
    game.houseProduction.postFor = () => cells[1];
    task.onTick(unit);
    expect(task.children[0].getMission()).toBe(Mission.Move);
    task.children.length = 0;
    unit.tile = cells[1];
    game.currentTick += 100;
    expect(task.onTick(unit)).toBeTrue();
    expect(unit.guardArea.tile).toBe(unit.tile);
    expect(unit.guardMode).toBeTrue();
});

test('small AC-10 a far Area Guard drops the attacker and goes to the victim', () => {
    const { add, rolls, victim, hit } = scene();
    const near = add(1, 1, T.Infantry, 2), far = add(2, 1, T.Infantry, 3);
    victim.getFoundation = () => ({ width: 2, height: 2 });
    near.position.getMapPosition = () => ({ x: 128 + 256 + 563, y: 128 });
    far.position.getMapPosition = () => ({ x: 128 + 256 + 564, y: 128 });
    rolls.push(66, 66);
    hit();
    expect(near.unitOrderTrait.getTasks()[0].getMission()).not.toBe(Mission.Move);
    const move = far.unitOrderTrait.getTasks()[0];
    expect(move.getMission()).toBe(Mission.Move);
    expect(move.targetTile).toBe(victim.tile);
    expect(far.guardMode).toBeTrue();
});

test('small AC-8 a unit with no threat value is no candidate', () => {
    const { add, sent, hit } = scene();
    add(1, 0);
    hit();
    expect(sent).toEqual([-1]);
});

test('small AC-13 the best target decides, and a lost post ends in Area Guard', () => {
    const { game, cells, add, attacker, hit, draws } = scene();
    const unit = add(1);
    const close = add(2, 1, T.Vehicle, 1), best = add(3, 1, T.Vehicle, 12);
    close.owner = best.owner = attacker.owner;
    unit.attackTrait.vhpThreatScore = (obj: any) => obj === best ? 9 : 1;
    game.getAllPlayers = () => [{ getOwnedObjects: () => [close, best] }];
    hit();
    const task = unit.unitOrderTrait.getTasks()[0];
    attacker.isDestroyed = true;
    game.houseProduction.postFor = () => cells[5];
    task.onTick(unit);
    // The best one is out of reach of the victim, so the near one is not taken either.
    expect(task.children[0].targetTile).toBe(cells[5]);
    task.children.length = 0;
    unit.tile = cells[4];
    game.currentTick += 100;
    expect(task.onTick(unit)).toBeTrue();
    expect(unit.guardArea.tile).toBe(cells[4]);
    expect(draws).toEqual([99, 2, 2]);
});

test('small AC-9 a lower overflow sets a minimum absent from the table', () => {
    const { add, hit, sent } = scene();
    [5, 5, 5, 5, 5, 5, 3, 9].forEach((v, i) => add(i + 1, v));
    hit();
    expect(sent).toEqual([1, 2, 3, 4, 5, 6, -1]);
});

for (const roll of [0, 66]) test('small AC-8 same tick dispatch subtracts queued target, roll ' + roll, () => {
    const { game, attacker, add, hit, rolls, draws } = scene();
    attacker.rules.threatPosed = 1;
    const unit = add(1, 3);
    unit.attackTrait.createAttackTask = AttackTrait.prototype.createAttackTask;
    rolls.push(roll);
    hit();
    unit.attackTrait.currentTarget = { obj: { primaryWeapon: {} } };
    add(2);
    hit();
    expect(draws).toEqual([99]);
});

test('small AC-10 vehicle uses GuardModeStray and the far walk follows the bridge', () => {
    const { game, victim, attacker, rolls, add } = scene();
    victim.type = T.Vehicle;
    victim.isBuilding = () => false;
    victim.onBridge = true;
    const near = add(1, 1, T.Infantry, 2), far = add(2, 1, T.Infantry, 3);
    far.position.getMapPosition = () => ({ x: 128 + 513, y: 128 });
    rolls.push(66, 66);
    game.houseProduction.respondToAttack(victim, attacker);
    expect(near.unitOrderTrait.getTasks()[0].target).toBe(attacker);
    expect(far.unitOrderTrait.getTasks()[0].toBridge).toBeTrue();
});

test('small AC-2 only the victim checks the alliance', () => {
    const { game, victim, attacker, add, hit, draws } = scene();
    game.isAlliedWithObject = (a: any, b: any) => a === victim && b === attacker;
    add(1);
    hit();
    expect(draws).toEqual([]);
});

test('small AC-13 only the rescuing unit checks the alliance', () => {
    const { game, attacker, add, hit, cells } = scene();
    const unit = add(1);
    hit();
    game.isAlliedWithObject = (a: any, b: any) => a === unit && b === attacker;
    game.houseProduction.postFor = () => cells[1];
    const task = unit.unitOrderTrait.getTasks()[0];
    task.onTick(unit);
    expect(task.children[0].targetTile).toBe(cells[1]);
});

test('small AC-12 unstarted opportunity fire cannot overwrite the Rescue child attack', () => {
    const { game, add, hit, attacker } = scene();
    const unit = add(1);
    unit.isUnit = () => true;
    hit();
    const task = unit.unitOrderTrait.getTasks()[0];
    task.onTick(unit);
    const trait: any = new AttackTrait(game.map.tiles, game.map.tileOccupation);
    trait.shouldPassiveAcquire = () => false;
    trait.currentTarget = { obj: task.children[0].target };
    trait.opportunityFireTask = Object.assign(new Task(), {
        onStart() { trait.currentTarget = undefined; }, onTick: () => true,
    });
    trait[NotifyTick.onTick](unit, game);
    expect(trait.currentTarget?.obj).toBe(attacker);
    expect(trait.opportunityFireTask).toBeUndefined();
});

for (const post of [true, false]) test('small AC-13 final draw and interrupted walk, post ' + post, () => {
    const { game, add, attacker, hit, draws, cells } = scene();
    const unit = add(1);
    hit();
    attacker.isDestroyed = true;
    game.houseProduction.postFor = () => post ? cells[4] : undefined;
    const task = unit.unitOrderTrait.getTasks()[0];
    expect(task.onTick(unit)).toBeFalse();
    task.children.length = 0;
    if (post) {
        const copy = task.duplicate();
        game.houseProduction.postFor = () => undefined;
        expect(copy.onTick(unit)).toBeFalse();
        expect(copy.children[0].targetTile).toBe(cells[4]);
        const fields = task.getSimulationFields();
        task.arrived = false;
        expect(task.getSimulationFields()).not.toEqual(fields);
        task.arrived = true;
    }
    game.currentTick += 100;
    expect(task.onTick(unit)).toBeTrue();
    expect(draws).toEqual(post ? [99, 2, 2, 2] : [99, 2, 2]);
});

for (const damage of [0, 1, -1]) test('small AC-1,3 one building response per blast, one more per ToProtect wound, damage ' + damage, () => {
    const { game, victim, attacker, cells, sent } = scene();
    game.gameOpts = {};
    game.map.mapBounds = game.map;
    game.map.getObjectsOnTile = () => [victim];
    game.rules.combatDamage.maxDamage = 100;
    game.houseProduction.respondToAttack = () => sent.push(1);
    Object.assign(victim, { isAircraft: () => false, isOverlay: () => false, isTerrain: () => false,
        invulnerableTrait: { isActive: () => false } });
    victim.rules.toProtect = true;
    victim.healthTrait.health = 50;
    victim.healthTrait.healBy = () => sent.push(0);
    const blast: any = new Warhead({ cellSpread: 1, percentAtMax: 1 } as any);
    blast.canDamage = () => true;
    blast.computeDamage = () => damage;
    blast.detonate(game, damage < 0 ? -1 : 1, cells[0], 0, Coords.tile3dToWorld(.5, .5, 0),
        0, undefined, { obj: victim }, { obj: attacker, weapon: { rules: {} } }, false, undefined,
        undefined, false, false);
    expect(sent).toEqual(damage < 0 ? [0, 0] : damage ? [1, -1, 1, -1, 1] : [1]);
});

test('small AC-14,15 timer changes the techno hash only when present', () => {
    const unit = Object.create(Techno.prototype);
    const before = unit.getFieldsHash();
    unit.baseDefenseUntil = 245;
    expect(unit.getFieldsHash()).not.toBe(before);
    expect(unit.debugGetFields().baseDefenseUntil).toBe(245);
    delete unit.baseDefenseUntil;
    expect(unit.getFieldsHash()).toBe(before);
});

test('AC-14 all01umd Rescue and attacker timer survive a campaign snapshot', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { encode, restore } = await import('@/game/snapshot');
    const { RescueTask } = await import('@/game/gameobject/task/RescueTask');
    const fresh = async () => {
        const name = 'all01umd.map';
        const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
        const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
            gameId: 'base-defense', timestamp: 1000, localPlayerName: mapFile.basic.player });
        game.start();
        return game;
    };
    const game = await fresh();
    const objects: any[] = game.world.getAllObjects();
    const unit = objects.find(o => o.isInfantry() && o.attackTrait);
    const attacker = objects.find(o => o.isVehicle() && !game.areFriendly(unit, o));
    const victim = objects.find(o => o.isBuilding() && o.owner === unit.owner);
    attacker.baseDefenseUntil = 245;
    unit.unitOrderTrait.addTask(new RescueTask(game, attacker, victim));
    const hash = game.getHash();
    const data = encode(game);
    game.dispose();
    const loaded = await fresh();
    try {
        restore(loaded, data);
        expect(loaded.getHash()).toBe(hash);
        expect((loaded.world.getObjectById(attacker.id) as any).baseDefenseUntil).toBe(245);
        const tasks = (loaded.world.getObjectById(unit.id) as any).unitOrderTrait.getTasks();
        expect(tasks.at(-1)).toBeInstanceOf(RescueTask);
    } finally {
        loaded.dispose();
    }
}, 120000);

test('small AC-8,11 units already on the attacker outweigh the need: nobody goes, the timer starts', () => {
    const { attacker, add, hit, draws, sent } = scene();
    attacker.rules.threatPosed = 5;
    for (const id of [1, 2]) add(id, 10).attackTrait.currentTarget = { obj: attacker };
    hit();
    expect(draws).toEqual([]);
    expect(sent).toEqual([-1]);
    expect(attacker.baseDefenseUntil).toBe(245);
});

test('small AC-8 a unit sent in mid-step counts behind its cancelling walk', () => {
    const { attacker, add, hit, draws } = scene();
    attacker.rules.threatPosed = 1;
    const unit = add(1, 3);
    const walk: any = Object.assign(new Task(), { status: TaskStatus.Cancelling, cancel() {}, getMission: () => Mission.Move });
    unit.unitOrderTrait.tasks.push(walk);
    hit();
    expect(unit.unitOrderTrait.getTasks()[0]).toBe(walk);
    expect(unit.unitOrderTrait.getTasks()).toHaveLength(2);
    hit();
    expect(draws).toEqual([99]);
});

test('small AC-13 the search is centred on the middle of the building', () => {
    for (const [rx, taken] of [[4, true], [0, false]] as const) {
        const { game, cells, add, victim, attacker, hit } = scene();
        const unit = add(1, 1, T.Infantry, 2);
        victim.position.getMapPosition = () => ({ x: 3.5 * 256, y: 128 });
        const enemy = add(2, 1, T.Vehicle, rx);
        enemy.owner = attacker.owner;
        game.getAllPlayers = () => [{ getOwnedObjects: () => [enemy] }];
        game.houseProduction.postFor = () => cells[9];
        hit();
        attacker.isDestroyed = true;
        const task = unit.unitOrderTrait.getTasks()[0];
        task.onTick(unit);
        expect(task.children[0]?.target === enemy).toBe(taken);
        expect(task.preventOpportunityFire).toBe(taken);
    }
});

test('small AC-10 a victim under a bridge gives a post on the ground', () => {
    const { game, victim, rolls, add, hit } = scene();
    const bridge = {};
    game.map.tileOccupation.getBridgeOnTile = () => bridge;
    const unit = add(1);
    rolls.push(66, 66);
    hit();
    expect(unit.guardArea.onBridge).toBeFalsy();
    unit.unitOrderTrait.cancelAllTasks();
    victim.onBridge = true;
    hit();
    expect(unit.guardArea.onBridge).toBe(bridge);
});

test('skirmish defenders answer a hit unless the house is quiet', () => {
    const { game, owner, add, hit, sent } = scene();
    game.isCampaign = false;
    owner.aiDifficulty = AiDifficulty.Brutal;
    add(1);
    owner.quietAi = true;
    hit();
    expect(sent.includes(1)).toBeFalse();
    owner.quietAi = false;
    hit();
    expect(sent.includes(1)).toBeTrue();
});
