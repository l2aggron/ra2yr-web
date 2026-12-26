import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { compress, decompress, encode, restore } from '@/game/snapshot';

const res = locateGameRes();
const DEFENCE_TAG = '0B75455C';

/** SOV01 without a screen: the defences fall, Boris lands, and the army goes to the two other parts of the map. */
async function play() {
    const mapFile: any = loadMapFile(await loadHeadlessEngine(res.dir!), 'sov01umd.map');
    const game: any = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts('sov01umd.map', 6), gameId: 'sov01',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    let locked = false;
    game.events.subscribe(EventType.TriggerInputLock, (e: any) => { locked = e.locked; });
    game.start();
    const hero = game.getAllPlayers().find((p: any) => p.name === mapFile.basic.player);
    const run = (ticks: number) => { for (let i = 0; i < ticks; i++) game.update(); };
    const runUntil = (done: () => boolean, limit: number) => {
        for (let i = 0; i < limit && !done(); i++) game.update();
        return done();
    };
    const enable = (name: string) => game.triggers.setTriggerEnabled(
        [...game.triggers.triggerInstances].find(([, i]: any) => i.trigger.name === name)![0], true);
    const army = () => hero.getOwnedObjects(false).filter((o: any) => o.isUnit());
    const near = (waypoint: number) => {
        const at = game.map.getTileAtWaypoint(waypoint);
        return army().filter((o: any) => Math.hypot(o.tile.rx - at.rx, o.tile.ry - at.ry) < 15).length;
    };
    const out: any = {};

    run(1500);
    out.introUnlocked = !locked;
    // Script line 20 transfers the transports to house 15 before they leave.
    const ships = new Map<number, any>();
    const trackShip = (unit: any) => {
        if (unit.owner === hero && ['DRED', 'HYD', 'SQD', 'SUB', 'SAPC'].includes(unit.name)) {
            ships.set(unit.id, unit);
        }
    };
    army().forEach(trackShip);
    const stopTracking = game.events.subscribe(EventType.ObjectSpawn, (e: any) => trackShip(e.gameObject));
    const defences = game.world.getAllObjects().filter((o: any) => o.tag === DEFENCE_TAG || o.tag?.id === DEFENCE_TAG);
    out.defences = defences.length;
    // A vehicle that a house kills without a shooter raises no event 48 (c:636326-636356).
    const shooter = army()[0];
    for (const o of defences) game.destroyObject(o, { player: hero, obj: shooter });
    out.landingLocked = runUntil(() => locked, 30);
    out.landingUnlocked = runUntil(() => !locked, 4000);
    out.boris = army().filter((o: any) => o.name === 'BORIS').length;
    run(1500);
    stopTracking();
    out.fleetIds = [...ships.keys()];
    expect(out.fleetIds.length).toBeGreaterThan(0);
    expect([...ships.values()].some(o => o.name === 'SAPC')).toBe(true);
    expect([...ships.values()].some(o => o.name !== 'SAPC')).toBe(true);
    for (const [id, ship] of ships) {
        expect(game.world.hasObjectId(id)).toBe(false);
        expect(ship.isDestroyed).toBe(false);
    }

    enable('SP3.2_Audio_EnoughPower');
    run(600);
    out.part2 = near(68) / army().length;
    run(1500);
    enable('SP4.2_Audio_Time Ready');
    run(1500);
    out.part3 = near(71) / army().length;
    out.part3Unlocked = !locked;
    const base = game.getAllPlayers().find((p: any) => p.name === 'Soviet2House');
    out.base = [...base.buildings].map((b: any) => b.name).sort();
    out.harvesters = base.getOwnedObjects(false).filter((o: any) => o.name === 'HARV').length;
    out.hash = game.getHash();
    return out;
}

test.skipIf(!res.dir)('campaign AC-19, map parts AC-14 AC-15 AC-23: SOV01 runs through its three parts, twice alike', async () => {
    const first = await play();
    console.log(JSON.stringify(first));
    expect(first).toMatchObject({
        introUnlocked: true, defences: 7, landingLocked: true, landingUnlocked: true, boris: 1, part3Unlocked: true, harvesters: 1,
    });
    expect(first.part2).toBeGreaterThan(0.9);
    expect(first.part3).toBeGreaterThan(0.9);
    for (const name of ['NACNST', 'NAHAND', 'NAWEAP', 'NAREFN', 'NAYARD', 'NAPOWR', 'NALASR']) expect(first.base).toContain(name);
    expect(await play()).toEqual(first);
}, 300_000);

test.skipIf(!res.dir)('SPEC-SNAP: a save in the second and the third part of SOV01 runs on alike', async () => {
    const mapFile: any = loadMapFile(await loadHeadlessEngine(res.dir!), 'sov01umd.map');
    const make = async () => { const g: any = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts('sov01umd.map', 6), gameId: 'sov01', timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player }); g.start(); return g; };
    const a = await make(); const run = (g: any, n: number) => { for (let i = 0; i < n; i++) g.update(); };
    const enable = (name: string) => a.triggers.setTriggerEnabled([...a.triggers.triggerInstances].find(([, i]: any) => i.trigger.name === name)![0], true);
    run(a, 1500); enable('SP3.2_Audio_EnoughPower');
    for (const [label, n] of [['part2', 600], ['part3', 2500]] as const) {
        if (label === 'part3') { run(a, 900); enable('SP4.2_Audio_Time Ready'); }
        run(a, label === 'part3' ? 700 : n);
        const b = await make(); restore(b, await decompress(await compress(encode(a))));
        expect(b.map.mapBounds.getRawLocalSize()).toEqual(a.map.mapBounds.getRawLocalSize());
        for (let i = 0; i < 400; i++) {
            a.update();
            b.update();
            if (a.getHash() !== b.getHash()) throw new Error(`${label}: the loaded game diverges after ${i} ticks`);
        }
    }
}, 300_000);
