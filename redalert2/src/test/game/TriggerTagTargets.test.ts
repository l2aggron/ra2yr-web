// yr-port 1.4b-3, SPEC-TRIG-125..128
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { TagRepeatType as R } from '@/data/map/tag/TagRepeatType';
import { EnterTileEvent } from '@/game/event/EnterTileEvent';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { createTeam } from '@/game/team/Team';
import { loadHeadlessEngine, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { campaignGame, campaignMap } from '@/test/support/campaignMap';
import { E1, MTNK, fakeGame, house, inf, teamType } from './teamFakes';
import { cell, events, fireTicks, harness, tag, trigger } from './triggerHarness';

const id = '01000001';
const hit = (obj: any) => new ObjectAttackedEvent(obj, { obj, player: obj.owner }, false, 1);
const death = (obj: any) => new ObjectDestroyEvent(obj, undefined, false);

function scene(kind = 6, repeat = R.Repeat, options: { human?: boolean; transport?: boolean; disabled?: boolean } = {}) {
    const owner = house('A', { isAi: !options.human, countryId: 0 });
    const type = teamType([E1(3)], { tagName: id, onTransOnly: !!options.transport, max: 3 });
    const game = fakeGame([owner], { teamTypes: [type] });
    const old = trigger({ id: 'old', events: events([6, 0]), repeat: R.Repeat });
    const watch = trigger({ id: 'W', tag: tag(id, repeat, 'W'), disabled: options.disabled,
        events: kind === 27 ? events([27, 3], [13, 10]) : events([kind, 0]) });
    const objects = [1, 2, 3].map(n => Object.assign(inf(owner), {
        id: n, tag: old.tag, isTechno: () => true, isVehicle: () => false, isBuilding: () => false,
    }));
    const tile = cell(2, 2);
    const h = harness([old, watch], { objects, players: [owner], cells: [tile], waypoints: { 0: tile },
        cellTags: [{ coords: { x: 2, y: 2 }, tagId: old.tag.id }] });
    Object.assign(game, { triggers: h.manager });
    const make = () => createTeam(game, type, owner)!;
    const team = make();
    const [a, b, c] = objects;
    expect(team.addMember(a)).toBe(true);
    const instances = () => h.manager.teamTags.map((t: any) => t.instances[0]);
    const shoot = () => { h.emit(hit(a)); h.step(); };
    return { ...h, a, b, c, tile, team, make, instances, shoot, old };
}

test('1.4b-3 AC-1 a hit raises 6 on the new tag', () => {
    const h = scene();
    h.shoot();
    expect(fireTicks(h, 'W')).toEqual([0]);
});
test('1.4b-3 AC-1 a cell entry checks the recruited object against waypoint 0', () => {
    const h = scene(34);
    Object.defineProperty(h.a.position, 'worldPosition', { value: { x: 640, y: 0, z: 640 } });
    h.emit(new EnterTileEvent(cell(2, 3), h.a));
    h.step();
    expect(fireTicks(h, 'W')).toEqual([0]);
});
test('1.4b-3 AC-2 two volatile teams fire separately', () => {
    const h = scene(48, R.OnceAny);
    expect(h.make().addMember(h.b)).toBe(true);
    h.emit(death(h.a));
    h.emit(death(h.b));
    h.step();
    expect(fireTicks(h, 'W')).toEqual([0, 0]);
});
test('1.4b-3 AC-3 another team does not delay the last death', () => {
    const h = scene(48, R.OnceAll);
    expect(h.make().addMember(h.b)).toBe(true);
    h.emit(death(h.a));
    h.step();
    expect(fireTicks(h, 'W')).toEqual([0]);
});
test('1.4b-3 AC-4 logic raises never reach a team', () => {
    for (const kind of [13, 8]) {
        const h = scene(kind);
        h.step();
        expect(h.firedTargets.some(([, targets]) => targets.includes(h.a))).toBe(false);
    }
});
test('1.4b-3 AC-5 InstanceCount follows each join', () => {
    const h = scene(48, R.OnceAll);
    h.step();
    expect(h.manager.holderTag.get(h.a).instanceCount).toBe(1);
    h.team.addMember(h.b);
    h.step();
    expect(h.manager.holderTag.get(h.a).instanceCount).toBe(2);
});
test('1.4b-3 AC-6 only death three fires', () => {
    const h = scene(48, R.OnceAll);
    h.team.addMember(h.b);
    h.team.addMember(h.c);
    for (const member of [h.a, h.b, h.c]) {
        h.emit(death(member));
        h.step();
    }
    expect(fireTicks(h, 'W')).toEqual([2]);
});
test('1.4b-3 AC-7 the old tag loses the hit', () => {
    const h = scene();
    h.shoot();
    expect(fireTicks(h, 'old')).toEqual([]);
});
test('1.4b-3 AC-8 OnTransOnly preserves the original tag', () => {
    const h = scene(6, R.Repeat, { transport: true });
    h.shoot();
    expect(h.a.tag).toBe(h.old.tag);
    expect(h.fired).toEqual([['old', 0]]);
});
test('1.4b-3 AC-9 AI liberation drops the team tag', () => {
    const h = scene();
    h.shoot();
    h.team.liberateMember(h.a);
    h.shoot();
    expect(fireTicks(h, 'W')).toEqual([0]);
});
test('1.4b-3 AC-10 human liberation keeps the tag', () => {
    const h = scene(6, R.Repeat, { human: true });
    h.team.liberateMember(h.a);
    h.shoot();
    expect(fireTicks(h, 'W')).toEqual([0]);
});
test('1.4b-3 AC-11 detach leaves a queued replacement intact', () => {
    const h = scene(6, R.OnceAny);
    h.emit(hit(h.a));
    const next = h.make();
    h.team.liberateMember(h.a);
    expect(next.addMember(h.a)).toBe(true);
    h.step();
    expect(h.a.tag).toBe(next.tag);
    expect(h.manager.holderTag.get(h.a).tag).toBe(next.tag);
});
test('1.4b-3 AC-12 new instances read the ini disabled byte', () => {
    const h = scene(6, R.Repeat, { disabled: true });
    h.manager.setTriggerEnabled('W', true);
    h.make();
    expect(h.instances().map((i: any) => i.disabled)).toEqual([false, true]);
});
test('1.4b-3 AC-13 actions 54 and 53 reach both teams', () => {
    const h = scene();
    h.make();
    for (const enabled of [false, true]) {
        h.manager.setTriggerEnabled('W', enabled);
        expect(h.instances().map((i: any) => i.disabled)).toEqual([!enabled, !enabled]);
    }
});
test('1.4b-3 AC-14 action 12 finishes both teams and force skips them', () => {
    const h = scene();
    h.make();
    h.manager.destroyTrigger('W');
    expect(h.instances().map((i: any) => i.finished)).toEqual([true, true]);
    h.make().addMember(h.b);
    h.step();
    h.manager.forceTrigger('W', h.context);
    expect(h.firedTargets).toEqual([['W', [h.b]]]);
});
test('1.4b-3 AC-15 action 70 clears both teams', () => {
    const h = scene();
    h.make().addMember(h.b);
    h.step();
    h.manager.destroyTag(id);
    expect(h.a.tag).toBeUndefined();
    expect(h.b.tag).toBeUndefined();
    expect(h.manager.teamTags).toHaveLength(0);
});
test('1.4b-3 AC-16 variable changes restart both timers', () => {
    const h = scene(27);
    h.make();
    h.step();
    h.manager.toggleGlobalVariable('3', true);
    expect(h.instances().map((i: any) => i.timer.start)).toEqual([1, 1]);
});
test('1.4b-3 AC-17 the map tag stays on the logic list', () => {
    const h = scene(8);
    h.step();
    h.step();
    expect([...new Set(fireTicks(h, 'W'))]).toEqual([0, 1]);
});
test('1.4b-3 AC-18 fire and force see only current holders', () => {
    const h = scene();
    h.emit(hit(h.b));
    h.step();
    h.manager.forceTrigger('old', h.context);
    expect(h.firedTargets.map(([, targets]) => targets.map(t => t.id ?? t.rx))).toEqual([[2, 3, 2], [2, 3, 2]]);
    expect(h.firedTargets[0][1][2]).toBe(h.tile);
});
test('1.4b-3 AC-19 pending changes affect the hash', () => {
    const h = scene();
    h.step();
    const before = h.manager.getHash();
    h.team.liberateMember(h.a);
    expect(h.manager.getHash()).not.toBe(before);
});
test('1.4b-3 AC-19 review-1 the type and the object id of a pending change are in the hash, at one queue length', () => {
    const queued = (record: (h: ReturnType<typeof scene>) => void) => {
        const h = scene();
        h.step();
        record(h);
        return h.manager.getHash();
    };
    const drop = queued(h => h.manager.tagChanged(h.a, undefined, undefined));
    expect(queued(h => h.manager.tagChanged(h.a, undefined, undefined))).toBe(drop);
    expect(queued(h => h.manager.tagChanged(h.b, undefined, undefined))).not.toBe(drop);
    expect(queued(h => h.manager.releaseTeamTag(h.team.tag!))).not.toBe(drop);
});
test('1.4b-3 AC-23 a destroyed tag cannot replace another recruit tag', () => {
    const h = scene(6, R.OnceAny);
    h.shoot();
    expect(h.team.addMember(h.b)).toBe(true);
    expect(h.b.tag).toBe(h.old.tag);
});

const res = locateGameRes();
let engine: Promise<HeadlessEngine> | undefined;
async function campaign(kind: number, human: boolean, unit = 'E1') {
    const loaded = await (engine ??= loadHeadlessEngine(res.dir!));
    const extra = [
        '[Countries]', '0=Americans', '1=Russians', '[Houses]', '0=Americans', '1=Russians', '2=Neutral',
        '[Americans]', 'Country=Americans', 'Color=Gold', '[Russians]', 'Country=Russians', 'Color=Red',
        '[Neutral]', 'Country=Neutral', 'Color=Grey', '[Tags]', 'T=2,watch,W',
        '[Triggers]', 'W=Americans,<none>,watch,0,1,1,1,0', '[Events]', 'W=1,' + kind + ',0,0',
        '[Actions]', 'W=1,28,0,3,0,0,0,0,A',
    ].join('\n');
    const map = (s: string) => campaignMap(loaded, 'Player=Americans', extra + s, ['Infantry', 'Units', 'Structures', 'Terrain']);
    const { rx, ry } = map('').waypoints[0];
    const name = human ? 'Americans' : 'Russians';
    const line = unit === 'E1' ? '\n[Infantry]\n0=' + name + ',E1,256,' + rx + ',' + ry + ',2,Guard,64,<none>,0,-1,0,0,1,1'
        : '\n[Units]\n0=' + name + ',' + unit + ',256,' + rx + ',' + ry + ',64,Guard,<none>,0,-1,0,-1,1,1';
    const game = await campaignGame(map(line), 'Americans', 'tag-targets-test', 1765670400000);
    game.start();
    const obj = game.world.getAllObjects().find((o: any) => o.name === unit);
    obj.recruitableA = true;
    const team = createTeam(game, teamType([unit === 'E1' ? E1(1) : { ...MTNK(1), typeName: unit }], { tagName: 'T' }), obj.owner)!;
    expect(team.addMember(obj)).toBe(true);
    return { game, team, obj, manager: game.triggers };
}
describe.skipIf(!res.dir)('real campaign', () => {
    test('1.4b-3 AC-20 death precedes liberation', async () => {
        const { game, obj, manager } = await campaign(48, false);
        game.destroyObject(obj);
        manager.update(game);
        expect(manager.getGlobalVariable(3)).toBe(true);
    }, 120000);
    test('1.4b-3 AC-21 release retires an empty tag', async () => {
        const { game, team, manager } = await campaign(6, false);
        const tag = team.tag;
        team.destroy();
        expect(manager.isTagLive(tag)).toBe(true);
        manager.update(game);
        expect(manager.isTagLive(tag)).toBe(false);
    }, 120000);
    test('1.4b-3 AC-22 a human holder outlives the team', async () => {
        const { game, obj, team, manager } = await campaign(6, true);
        team.destroy();
        game.events.dispatch(hit(obj));
        manager.update(game);
        expect(manager.getGlobalVariable(3)).toBe(true);
    }, 120000);
    for (const unit of ['SMCV', 'SMIN']) test('1.4b-3b AC-1..4 the tag follows ' + unit + ' into the building and back', async () => {
        const { game, team, obj, manager } = await campaign(48, true, unit);
        manager.update(game);
        const tag = team.tag, building = unit === 'SMCV' ? 'NACNST' : 'YAREFN';
        team.destroy(); // The script ended. A human member keeps the tag.
        const morph = (from: any, to: string, task: any) => {
            from.unitOrderTrait.cancelAllTasks();
            from.unitOrderTrait.addTask(task);
            for (let i = 0; i < 600 && !from.replacedBy; i++) game.update();
            expect(from.replacedBy?.name).toBe(to);
            expect(from.tag).toBeUndefined();
            expect(from.replacedBy.tag).toBe(tag);
            manager.update(game);
            expect([...manager.holderTag.get(from.replacedBy).attached]).toEqual([from.replacedBy]);
            expect(manager.holderTag.has(from)).toBe(false);
            expect(manager.getGlobalVariable(3)).toBe(false);
            return from.replacedBy;
        };
        const yard = morph(obj, building, new DeployIntoTask(game));
        const back = morph(yard, unit, new UndeployIntoTask(game));
        const last = morph(back, building, new DeployIntoTask(game));
        game.destroyObject(last);
        manager.update(game);
        expect(manager.getGlobalVariable(3)).toBe(true);
    }, 120000);
    for (const human of [true, false]) test('1.4b-3b AC-1,4 a member of a live team passes the team tag on, human ' + human, async () => {
        const { game, team, obj, manager } = await campaign(48, human, 'SMCV');
        const { tag } = team;
        const task: any = new DeployIntoTask(game);
        task.onStart(obj);
        task.children.length = 0;
        expect(task.onTick(obj)).toBe(true);
        const yard = obj.replacedBy;
        expect(obj.team).toBeUndefined();
        expect(yard.tag).toBe(tag);
        team.destroy();
        manager.update(game);
        expect(manager.isTagLive(tag)).toBe(true);
        expect(manager.getGlobalVariable(3)).toBe(false);
        game.destroyObject(yard);
        manager.update(game);
        expect(manager.getGlobalVariable(3)).toBe(true);
    }, 120000);
});
test('1.4b-3b AC-2 a tag that a hit detached in the same tick does not move', () => {
    const h = scene(6, R.OnceAll);
    h.team.addMember(h.b);
    h.step();
    const { tag } = h.team;
    h.emit(hit(h.a));
    h.a.tag = undefined;
    h.c.tag = tag;
    h.manager.tagMoved(h.a, h.c, tag);
    h.step();
    expect(h.c.tag).toBeUndefined();
    expect(h.manager.holderTag.get(h.b).instanceCount).toBe(1);
    h.emit(hit(h.b));
    h.step();
    expect(fireTicks(h, 'W')).toHaveLength(1);
});
