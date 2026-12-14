import { Coords } from '@/game/Coords';
import { Warhead } from '@/game/Warhead';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { Timer } from '@/game/gameobject/unit/Timer';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { fnv32a, pushHashString } from '@/util/math';
export class TntChargeTrait {
    private timer: Timer;
    private attackerInfo?: any;
    constructor() {
        this.timer = new Timer();
    }
    hasCharge(): boolean {
        return this.timer.isActive();
    }
    setCharge(ticks: number, currentTick: number, attackerInfo: any): void {
        if (!this.hasCharge()) {
            this.timer.setActiveFor(ticks, currentTick);
            this.attackerInfo = attackerInfo;
        }
    }
    getChargeOwner(): any {
        return this.attackerInfo?.player;
    }
    removeCharge(): void {
        this.timer.reset();
    }
    getTicksLeft(): number {
        return this.timer.getTicksLeft();
    }
    getInitialTicks(): number {
        return this.timer.getInitialTicks();
    }
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        if (this.timer.isActive() && this.timer.tick(world.currentTick) === true) {
            if (gameObject.isBuilding() && gameObject.cabHutTrait) {
                gameObject.cabHutTrait.demolishBridge(world, this.attackerInfo);
            }
            this.detonateIvanWarhead(world, gameObject);
        }
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World, context?: any): void {
        if (this.timer.isActive() &&
            !context?.weapon?.warhead.rules.ivanBomb &&
            gameObject.deathType !== DeathType.None &&
            gameObject.deathType !== DeathType.Temporal) {
            this.timer.reset();
            this.detonateIvanWarhead(world, gameObject);
        }
    }
    private detonateIvanWarhead(world: World, target: GameObject): void {
        const damage = world.rules.combatDamage.ivanDamage;
        const warhead = new Warhead(world.rules.getWarhead(world.rules.combatDamage.ivanWarhead));
        const tile = target.tile;
        const elevation = target.tileElevation;
        const zone = target.isUnit() ? target.zone : world.map.getTileZone(tile);
        const onBridge = !!target.isUnit() && target.onBridge;
        warhead.detonate(world as any, damage, tile, elevation, target.isBuilding()
            ? Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + elevation)
            : target.position.worldPosition, zone, onBridge ? CollisionType.OnBridge : CollisionType.None, world.createTarget(target, tile), { ...this.attackerInfo, weapon: undefined }, false, false as any, undefined);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The attacker goes in as its object id.
     * SPEC-NET-HASHCOV-7 adds the kill credit that the charge hands on when it
     * goes off: the attacker's house and weapon, each by name (-1 for none).
     */
    getHash(): number {
        const out: number[] = [this.timer.getHash(), this.attackerInfo?.obj?.id ?? -1];
        pushHashString(out, this.attackerInfo?.player?.name);
        pushHashString(out, this.attackerInfo?.weapon?.rules?.name);
        return fnv32a(out);
    }
    debugGetState(): { timer: ReturnType<Timer['debugGetState']>; attacker: number; attackerPlayer: string | null; attackerWeapon: string | null } {
        return {
            timer: this.timer.debugGetState(),
            attacker: this.attackerInfo?.obj?.id ?? -1,
            attackerPlayer: this.attackerInfo?.player?.name ?? null,
            attackerWeapon: this.attackerInfo?.weapon?.rules?.name ?? null,
        };
    }
}
