import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before the task graph loads.
import '@/game/gameobject/trait/HarvesterTrait';

const { Building } = await import('@/engine/renderable/entity/Building');
const { AttackTask } = await import('@/game/gameobject/task/AttackTask');
const { AttackTrait, AttackState } = await import('@/game/gameobject/trait/AttackTrait');

// Task yr-minor-render-every-match AC-1. The building renderable chose the flash
// weapon by the owner's side (GDI -> primary, everyone else -> secondary), so a
// Soviet or Yuri defence drew the secondary weapon's anim even when its primary
// fired. Retail's TechnoClass::Fire spawns the fired weapon's Anim= at the muzzle.

const weapon = (anim: string) => ({ rules: { anim: [anim] } });
const primary = weapon('PRIMFLASH');
const secondary = weapon('SECFLASH');

/** A renderable whose createAnim returns the anim name it was asked for. */
const flashFor = (owner: any, attackTrait: any) => {
    const renderable: any = Object.create(Building.prototype);
    Object.assign(renderable, {
        objectArt: { muzzleFlash: [{ x: 0, y: 0 }] },
        gameObject: { owner, primaryWeapon: primary, secondaryWeapon: secondary, attackTrait },
    });
    return renderable.createMuzzleFlashAnim({ x: 0, y: 0 }, { createAnim: (name: string) => name });
};

describe('building muzzle flash follows the weapon that fired', () => {
    for (const side of [0, 1, 2]) {
        test(`owner side ${side}: a primary shot draws the primary anim`, () => {
            expect(flashFor({ country: { side } }, { lastFiredWeapon: primary })).toBe('PRIMFLASH');
        });
        test(`owner side ${side}: a secondary shot draws the secondary anim`, () => {
            expect(flashFor({ country: { side } }, { lastFiredWeapon: secondary })).toBe('SECFLASH');
        });
    }

    test('AttackTask records the weapon it fires before it raises JustFired', () => {
        const trait: any = new AttackTrait({} as any, {} as any);
        trait.attackState = AttackState.Firing;
        const fired: any = { ...secondary, targeting: { canTarget: () => true }, rules: { anim: ['SECFLASH'] }, fire: () => {} };
        const obj: any = { attackTrait: trait, isInfantry: () => false, isVehicle: () => false, ammo: -1, rules: {}, isBuilding: () => true };
        const game: any = { map: { tileOccupation: {}, tiles: {}, getObjectsOnTile: () => [] }, isValidTarget: () => true };
        const task: any = new AttackTask(game, { obj: undefined, tile: {}, getBridge: () => undefined } as any, fired, {});
        task.shouldDropTarget = () => false;
        task.onTick(obj);
        expect(trait.attackState).toBe(AttackState.JustFired);
        expect(trait.lastFiredWeapon).toBe(fired);
    });
});
