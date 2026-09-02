import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
export class SelfHealingTrait {
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        // Retail TechnoClass::ShouldSelfHealOneStep @0x70BE80: the gate is
        // `CurrentFrame % round(RepairRate x 900) == 0` -- a modulo of the
        // GLOBAL frame counter, so every self-healing object in the game heals
        // on the same frames, with no per-object phase. The caller then adds
        // exactly one HP. It stops at full Strength: rulesmd.ini:3546's "heals
        // automatically up to half strength" is stale documentation, the exe
        // has no such cap. A dead object never heals (`return Health != 0`).
        const period = Math.round(world.rules.general.repair.repairRate * 900);
        if (world.currentTick % period !== 0) {
            return;
        }
        const health = gameObject.healthTrait;
        if (health.getHitPoints() === 0 || health.health === 100) {
            return;
        }
        health.healBy(1, gameObject, world);
    }
}
