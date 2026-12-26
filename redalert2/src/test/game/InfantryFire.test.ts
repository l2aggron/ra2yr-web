import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectArt } from '@/game/art/ObjectArt';
import { SequenceReader } from '@/game/art/SequenceReader';
import { SequenceType as S } from '@/game/art/SequenceType';
import { StanceType as Stance } from '@/game/gameobject/infantry/StanceType';
import { ZoneType as Zone } from '@/game/gameobject/unit/ZoneType';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { WeaponType } from '@/game/WeaponType';
import { Infantry } from '@/engine/renderable/entity/Infantry';

const ini = new IniFile(`[BorisSequence]
SecondaryFire=401,1,1
SecondaryProne=217,6,6
[BruteSequence]
SecondaryFire=196,10,10
[Boris]
FireUp=3
[Brute]
FireUp=6
SecondaryFire=7`);
const sequences = (name: string) => new SequenceReader().readIni(ini.getSection(name + 'Sequence')!);

test('AC-1 reads both BorisSequence poses', () => {
    expect(sequences('Boris').get(S.SecondaryFire)).toMatchObject({ startFrame: 401, frameCount: 1, facingMult: 1 });
    expect(sequences('Boris').get(S.SecondaryProne)).toMatchObject({ startFrame: 217, frameCount: 6, facingMult: 6 });
});

// Start at the fire gate with an unobstructed target.
function shot(name: string, type: WeaponType) {
    const game = { map: {}, isValidTarget: () => true, currentTick: 0 };
    const position = { x: 1, y: 1, z: 1 };
    const target = { tile: {}, getBridge: () => undefined, isBridge: () => false, getWorldCoords: () => position };
    let fired = -1;
    const weapon = { type, rules: { omniFire: true }, warhead: { rules: {} }, targeting: { canTarget: () => true },
        hasBurstsLeft: () => false, fire: () => { fired = game.currentTick; } };
    const task: any = new AttackTask(game, target, weapon);
    task.status = TaskStatus.Running;
    task.lastInRangeSelfPosition.copy(position);
    task.lastInRangeTargetPosition.copy(position);
    task.losHelper.hasLineOfSight = task.rangeHelper.isInWeaponRange = () => true;
    const attackTrait: any = new AttackTrait({}, {});
    attackTrait.selectWeaponVersus = () => weapon;
    attackTrait.isOnCooldown = () => fired >= 0;
    attackTrait.attackState = AttackState.PrepareToFire;
    const art = Object.assign(Object.create(ObjectArt.prototype), { art: ini.getSection(name), sequences: sequences(name) });
    for (const key of [S.Ready, S.FireUp, S.FireProne, S.DeployedFire, S.FireFly, S.WetAttack])
        art.sequences.set(key, { frameCount: 1 });
    const unit = { art, attackTrait, position: { worldPosition: position }, rules: {}, isSpawned: true,
        unitOrderTrait: { getCurrentTask: () => task }, isInfantry: () => true, isVehicle: () => false,
        airstrikeTrait: name === 'Boris' ? { getTarget: () => target } : undefined };
    const view = Object.assign(Object.create(Infantry.prototype), { gameObject: unit, objectArt: art });
    const pose = (stance = Stance.None, zone = Zone.Ground) =>
        view.findSequenceBy(zone, stance, false, view.isFiringPose(), false);
    const runner = new TaskRunner();
    runner.tickTask(task, unit);
    const tick = () => { game.currentTick++; runner.tickTask(task, unit); };
    return { view, pose, tick, end: () => task.onEnd(unit), art, delay() {
        while (fired < 0 && game.currentTick < 12) tick();
        return fired;
    } };
}

test('AC-2 Smash uses SecondaryFire during windup', () => {
    expect(shot('Brute', WeaponType.Secondary).pose()).toBe(S.SecondaryFire);
});
test('AC-3 prone secondary prefers SecondaryProne then SecondaryFire', () => {
    expect(shot('Boris', WeaponType.Secondary).pose(Stance.Prone)).toBe(S.SecondaryProne);
    expect(shot('Brute', WeaponType.Secondary).pose(Stance.Prone)).toBe(S.SecondaryFire);
});
test('AC-4 primary, missing art, deployed, flying and swimming keep their poses', () => {
    expect(shot('Boris', WeaponType.Primary).pose()).toBe(S.FireUp);
    const { pose, art } = shot('Brute', WeaponType.Secondary);
    expect(pose(Stance.Deployed)).toBe(S.DeployedFire);
    expect(pose(Stance.None, Zone.Air)).toBe(S.FireFly);
    expect(pose(Stance.None, Zone.Water)).toBe(S.WetAttack);
    art.sequences.get(S.SecondaryFire).frameCount = 0;
    expect(pose()).toBe(S.FireUp);
    art.sequences.delete(S.SecondaryFire);
    expect(pose(Stance.Prone)).toBe(S.FireProne);
    expect(pose()).toBe(S.FireUp);
});
// The wait ends one tick after its delay for every unit (SPEC-AIR-53); no delay means no wait.
for (const [name, primary, secondary] of [['Brute', 6 + 1, 7 + 1], ['Boris', 3 + 1, 0]] as const) {
    test(`AC-${name === 'Brute' ? 5 : 6} ${name} primary and secondary shot ticks`, () => {
        expect([shot(name, WeaponType.Primary).delay(), shot(name, WeaponType.Secondary).delay()])
            .toEqual([primary, secondary]);
    });
}
test('AC-5 a prone secondary shot waits SecondaryProne, or FireUp when that pose is missing', () => {
    const boris = shot('Boris', WeaponType.Secondary).art, brute = shot('Brute', WeaponType.Secondary).art;
    expect([boris.getSecondaryShotFrame(true), brute.getSecondaryShotFrame(true)]).toEqual([0, 6]);
});
test('AC-7 update() ends the laser pose that a new renderable started while Boris painted', () => {
    const flare = shot('Boris', WeaponType.Secondary);
    const view = flare.view;
    Object.assign(view.gameObject, { isFiring: false, isMoving: false, isPanicked: false, isCrashing: false, isDestroyed: false,
        zone: Zone.Ground, stance: Stance.None, direction: 0, veteranLevel: 0, owner: { color: {} }, name: "Boris",
        tile: { z: 0 }, tileElevation: 0, invulnerableTrait: { isActive: () => false }, isBuilding: () => false, isUnit: () => true, isTechno: () => true, isAircraft: () => false, warpedOutTrait: { isActive: () => false }, idleActionTrait: { actionDueThisTick: () => false } });
    Object.assign(view, { plugins: [], sequenceQueue: [], updateBridgeRenderOrder() {}, updateBaseLight() {}, applyObjectTint() {},
        extraLight: { copy() {} }, highlightAnimRunner: { shouldUpdate: () => false }, palette: { remap() {} } });
    const played: S[] = [];
    view.setAnimParams = (type: S) => { played.push(type); view.currentSequenceParams = { type }; };
    flare.tick();
    view.update(0);
    expect(played.at(-1)).toBe(S.SecondaryFire);
    flare.end();
    view.update(1);
    expect(played.at(-1)).toBe(S.Ready);
});
test('AC-7 only the designator holds its pose between shots and releases it on end', () => {
    const flare = shot('Boris', WeaponType.Secondary);
    flare.tick();
    expect(flare.pose()).toBe(S.SecondaryFire);
    flare.end();
    expect(flare.pose()).toBe(S.Ready);
    const smash = shot('Brute', WeaponType.Secondary);
    smash.delay();
    smash.tick();
    expect(smash.pose()).toBe(S.Ready);
});
