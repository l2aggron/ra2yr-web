import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Game } from '@/game/Game';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { PanicTrait } from '@/game/gameobject/trait/PanicTrait';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { TriggerCameraPanEvent } from '@/game/event/TriggerScreenEvents';
import { scriptActions } from '@/game/team/scriptActions';
import { pushTeamsHash, type Team } from '@/game/team/Team';
import { LocomotorType } from '@/game/type/LocomotorType';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { NotifySell } from '@/game/gameobject/trait/interface/NotifySell';
import { E1, MTNK, house, inf, setup, tank, teamType } from './teamFakes';

function pair() {
    const scene = setup(teamType([MTNK(1), E1(1)]));
    const carrier = tank(scene.owner, { passengers: 1 });
    const man = Object.assign(inf(scene.owner), { panicTrait: new PanicTrait() });
    scene.team.addMember(carrier);
    scene.team.addMember(man);
    return { ...scene, carrier, man };
}

function run(team: Team, action: number, argument = 0, first = true) {
    team.stepCompleted = false;
    scriptActions[action]?.(team, { action, argument }, first);
    return team.stepCompleted;
}

test('campaign AC-7 give every member to the human house in head order', () => {
    const { game, team, carrier, man } = pair();
    const human = house('human', { countryId: 8, isAi: false });
    game.players.push(human);
    const order: number[] = [];
    Object.assign(team.owner, { removeOwnedObject() {} });
    Object.assign(human, {
        addOwnedObject(obj: any) { order.push(obj.id); obj.owner = human; },
        addUnitsKilled() {}, score: 0,
    });
    for (const member of team.members) Object.assign(member, { onOwnerChange() {} });
    Object.assign(game, {
        changeObjectOwner: Game.prototype.changeObjectOwner,
        sellTrait: { computePurchaseValue: () => 0 },
        traits: { filter: () => [] }, events: { dispatch() {} },
    });
    run(team, 20, 8);
    expect(order).toEqual([man.id, carrier.id]);
    expect(carrier.owner).toBe(human);
    expect(man.owner).toBe(human);
    expect(team.members.length).toBe(0);
});

test('campaign AC-8 flash sets the counter on first call only', () => {
    const { team, carrier, man } = pair();
    expect(run(team, 50, 72)).toBe(true);
    expect(run(team, 50, 10, false)).toBe(false);
    expect([man.flashTicks, carrier.flashTicks]).toEqual([72, 72]);
});

test('campaign AC-9 delete releases the loaded team without a death; only a guest aboard counts as lost', () => {
    const { game, team, carrier, man, owner } = pair();
    man.isSpawned = false;
    man.limboData = { transport: carrier };
    const guest = inf(owner);
    guest.isSpawned = false;
    guest.limboData = { transport: carrier };
    const cargo = [man, guest];
    carrier.transportTrait = { units: cargo };
    const removed: number[] = [];
    let losses = 0;
    Object.assign(owner, { removeOwnedObject(obj: any) { removed.push(obj.id); }, addUnitsLost() { losses++; } });
    Object.assign(game, {
        expireBulletOwners() {}, unspawnObject: Game.prototype.unspawnObject,
        doUnspawnObject(obj: any) { obj.isSpawned = false; },
        destroyObject() { losses++; },
    });
    run(team, 37);
    expect(removed).toEqual([man.id, guest.id, carrier.id]);
    expect([losses, team.members.length, cargo.length]).toEqual([1, 0, 0]);
    expect([carrier.isSpawned, carrier.isDestroyed, man.isDestroyed]).toEqual([false, false, false]);
});

test('campaign AC-9 docked aircraft leave quietly while airborne aircraft crash', () => {
    const { team, game, carrier, owner } = pair();
    const trait = new AirSpawnTrait();
    const docked = tank(owner);
    const flying = tank(owner);
    let crashes = 0;
    Object.assign(flying, { crashableTrait: { crash() { crashes++; } } });
    const planes = [docked, flying];
    Object.assign(carrier, { airSpawnTrait: trait, isUnit: () => true });
    Object.assign(carrier.rules, { spawnsNumber: 2 });
    const removed: number[] = [];
    const deaths: number[] = [];
    Object.assign(owner, { removeOwnedObject(obj: any) { removed.push(obj.id); } });
    Object.assign(game, {
        rules: { getObject: () => ({}) }, createUnitForPlayer: () => planes.shift(),
        expireBulletOwners() {}, unspawnObject: Game.prototype.unspawnObject,
        doUnspawnObject(obj: any) { obj.airSpawnTrait?.[NotifyUnspawn.onUnspawn](obj, game); },
        destroyObject(obj: any) { deaths.push(obj.id); },
    });
    trait[NotifySpawn.onSpawn](carrier, game);
    Object.assign(docked, { position: {} });
    docked.isSpawned = false;
    (trait as any).storage.pop();
    flying.limboData = undefined;
    run(team, 37);
    expect(deaths).toEqual([]);
    expect(removed).toContain(docked.id);
    expect([trait.availableSpawns, crashes]).toEqual([0, 1]);
});

test('campaign AC-9 a removed slave miner frees its slaves', () => {
    const { game, team, carrier, owner } = pair();
    let freed = 0;
    Object.assign(carrier, { slaveMinerTrait: { [NotifySell.onSell]: () => { freed++; } } });
    Object.assign(owner, { removeOwnedObject() {} });
    Object.assign(game, { expireBulletOwners() {}, unspawnObject() {} });
    run(team, 37);
    expect(freed).toBe(1);
});

for (const kind of ['parasite', 'garrison', 'transport']) {
    test('campaign AC-9 release from a surviving ' + kind + ' host before leaving the house', () => {
        const { team, game, man, carrier, owner } = pair();
        const other = house('other');
        game.players.push(other);
        const host = tank(other);
        const passenger = kind === 'parasite' ? carrier : man;
        passenger.isSpawned = false;
        passenger.limboData = {};
        const parasite = new ParasiteableTrait(host);
        const garrison = new GarrisonTrait(host as any, 0, 5, {} as any);
        const transport = new TransportTrait(host as any);
        Object.assign(host, { parasiteableTrait: parasite, garrisonTrait: garrison, transportTrait: transport });
        if (kind === 'parasite') parasite.infest(passenger, { warhead: { rules: {} } });
        if (kind === 'garrison') (garrison as any).units.push(passenger);
        if (kind === 'transport') transport.units.push(passenger as any);
        const held = () => parasite.isInfested() || garrison.isOccupied() || !!transport.units.length;
        expect(held()).toBe(true);
        let released = false;
        Object.assign(owner, { removeOwnedObject(obj: any) { if (obj === passenger) released = !held(); } });
        Object.assign(game, { expireBulletOwners() {}, unspawnObject: Game.prototype.unspawnObject, doUnspawnObject() {} });
        run(team, 37);
        expect(released).toBe(true);
    });
}

test('campaign AC-11 scatter orders both members', () => {
    const { team, carrier, man } = pair();
    run(team, 21);
    for (const member of [carrier, man]) expect(member.unitOrderTrait.getTasks()[0]).toBeInstanceOf(ScatterTask);
});

test('campaign AC-11 scatter leaves a driving vehicle and a hover vehicle', () => {
    for (const kind of ['driving', 'hover']) {
        const { team, carrier } = pair();
        if (kind === 'hover') Object.assign(carrier.rules, { locomotor: LocomotorType.Hover });
        else carrier.unitOrderTrait.addTask(Object.assign(Object.create(MoveTask.prototype), { status: 0, targetTile: { rx: 3, ry: 3 } }));
        run(team, 21);
        expect(carrier.unitOrderTrait.getTasks().some((task: any) => task instanceof ScatterTask)).toBe(false);
    }
});

test('campaign AC-9 delete lets the parasite out of a member and takes the shooter off its shots', () => {
    const { team, game, carrier } = pair();
    const calls: string[] = [];
    Object.assign(carrier, { parasiteableTrait: { [NotifySell.onSell]: () => calls.push('parasite') } });
    Object.assign(game, {
        expireBulletOwners: (obj: any) => obj === carrier && calls.push('shots'),
        unspawnObject: (obj: any) => obj === carrier && calls.push('gone'),
    });
    run(team, 37);
    expect(calls).toEqual(['parasite', 'shots', 'gone']);
});

test('campaign AC-12 panic sets 300 frames on infantry alone', () => {
    const { team, carrier, man } = pair();
    const vehicle = Object.assign(carrier, { panicTrait: new PanicTrait() });
    run(team, 19);
    expect([man.panicTrait.frames, vehicle.panicTrait.frames]).toEqual([300, 0]);
});

test('campaign AC-13 unpanic clears the counter', () => {
    const { team, man } = pair();
    man.panicTrait.frames = 268;
    run(team, 41);
    expect(man.panicTrait.frames).toBe(0);
});

test('campaign AC-14 pan once at the zone with no extra hash state', () => {
    const { team, game } = pair();
    const events: unknown[] = [];
    Object.assign(game, { events: { dispatch(event: unknown) { events.push(event); } } });
    const tile = game.tileAt(8, 9);
    team.zone = tile;
    const hash = () => {
        const out: number[] = [];
        pushTeamsHash(out, game);
        return out;
    };
    team.stepCompleted = true;
    const before = hash();
    run(team, 34, 3);
    expect(events).toEqual([new TriggerCameraPanEvent(tile, 3)]);
    expect(hash()).toEqual(before);
});

for (const action of [19, 20, 21, 34, 37, 41, 43, 50]) {
    test('campaign AC-16 empty team completes line ' + action, () => {
        const { team } = setup(teamType([MTNK(1)]));
        expect(run(team, action)).toBe(true);
    });
}

test('campaign AC-10 facing starts turns and completes when nobody moves', () => {
    const { team, carrier, man } = pair();
    const tasks: any[] = [];
    let moving = true;
    Object.assign(carrier, {
        direction: 0, moveTrait: { isIdle: () => !moving, isMoving: () => false },
        unitOrderTrait: { getTasks: () => [...tasks], getCurrentTask: () => tasks[0], addTask: (task: any) => tasks.push(task) },
    });
    Object.assign(man, { direction: 0, moveTrait: { isIdle: () => true } });
    expect(run(team, 42, 2)).toBe(false);
    expect([man.direction, tasks.length]).toEqual([270, 0]);
    tasks.push({ direction: 90 });
    moving = false;
    expect(run(team, 42, 2, false)).toBe(true);
    expect(run(team, 42, 2, false)).toBe(true);
    // One turn only, to the third eighth clockwise from north.
    expect(tasks.map(task => task.direction)).toEqual([90, 270]);
});

test('campaign AC-15 the load wait ends when every transport is full', () => {
    const { team, carrier } = pair();
    carrier.transportTrait = { units: [] };
    expect(run(team, 43)).toBe(false);
    carrier.transportTrait.units.push({});
    expect(run(team, 43, 0, false)).toBe(true);
});
