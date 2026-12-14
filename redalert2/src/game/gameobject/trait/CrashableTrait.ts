import { ObjectCrashingEvent } from "@/game/event/ObjectCrashingEvent";
import { LocomotorType } from "@/game/type/LocomotorType";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { JumpjetLocomotor } from "@/game/gameobject/locomotor/JumpjetLocomotor";
import { WingedLocomotor } from "@/game/gameobject/locomotor/WingedLocomotor";
import { NotifyCrash } from "@/game/gameobject/trait/interface/NotifyCrash";
import { fnv32a, pushHashDouble } from '@/util/math';
export class CrashableTrait {
    private gameObject: any;
    private crashingEvtSent: boolean;
    private crashState: any;
    private attackerInfo: any;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
        this.crashingEvtSent = false;
        this.crashState = {};
    }
    [NotifyTick.onTick](target: any, context: any): void {
        if (target.isCrashing) {
            if (!this.crashingEvtSent) {
                this.crashingEvtSent = true;
                target.traits
                    .filter(NotifyCrash)
                    .forEach((trait: any) => trait[NotifyCrash.onCrash](target, context));
                context.events.dispatch(new ObjectCrashingEvent(target));
            }
            if (target.rules.locomotor !== LocomotorType.Jumpjet &&
                target.rules.locomotor !== LocomotorType.Aircraft) {
                throw new Error("Crashing logic not implemented for locomotor " +
                    LocomotorType[target.rules.locomotor]);
            }
            let movement;
            if (target.rules.locomotor === LocomotorType.Jumpjet) {
                movement = JumpjetLocomotor.tickCrash(target, context, this.crashState);
            }
            else {
                if (target.rules.locomotor !== LocomotorType.Aircraft) {
                    throw new Error(`Unhandled locomotor type "${target.rules.locomotor}"`);
                }
                if (!target.isAircraft()) {
                    throw new Error(`Obj "${target.name}#${target.id} is not an aircraft`);
                }
                movement = WingedLocomotor.tickCrash(target, context, this.crashState);
            }
            let shouldDestroy = false;
            const newPosition = movement.clone().add(target.position.worldPosition);
            if (context.map.isWithinHardBounds(newPosition)) {
                const oldTile = target.tile;
                const oldElevation = target.tileElevation;
                target.position.moveByLeptons3(movement);
                if (target.tile !== oldTile) {
                    target.moveTrait.handleTileChange(oldTile, undefined, false, context);
                }
                const bridge = target.tile.onBridgeLandType
                    ? context.map.tileOccupation.getBridgeOnTile(target.tile)
                    : undefined;
                const bridgeElevation = bridge?.tileElevation ?? 0;
                target.position.tileElevation = Math.max(target.position.tileElevation, bridgeElevation);
                if (target.position.tileElevation === bridgeElevation) {
                    target.zone = context.map.getTileZone(target.tile);
                    target.onBridge = !!bridge;
                    shouldDestroy = true;
                }
                if (target.tileElevation !== oldElevation) {
                    target.moveTrait.handleElevationChange(oldElevation, context);
                }
            }
            else {
                shouldDestroy = true;
            }
            if (shouldDestroy) {
                context.destroyObject(target, this.attackerInfo);
            }
        }
    }
    crash(attacker: any): void {
        this.attackerInfo = attacker;
        this.gameObject.isCrashing = true;
        this.gameObject.cachedTraits.tick.length = 0;
        this.gameObject.cachedTraits.tick = [this];
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The crash roll and pitch deltas are
     * random rolls made on the first crash tick: undefined until then, so they go in as
     * doubles (undefined writes the canonical NaN). The attacker info goes in as its scorer id
     * and its destroyer id (1.9f destroyer-info-producers; -1 for none).
     */
    getHash(): number {
        const out = [this.crashingEvtSent ? 1 : 0];
        pushHashDouble(out, this.crashState.rollDelta);
        pushHashDouble(out, this.crashState.pitchDelta);
        out.push(this.attackerInfo?.obj?.id ?? -1, this.attackerInfo?.destroyer?.id ?? -1);
        return fnv32a(out);
    }
    debugGetState(): { crashingEvtSent: boolean; rollDelta: number | null; pitchDelta: number | null; attacker: number; attackerDestroyer: number } {
        return {
            crashingEvtSent: this.crashingEvtSent,
            rollDelta: this.crashState.rollDelta ?? null,
            pitchDelta: this.crashState.pitchDelta ?? null,
            attacker: this.attackerInfo?.obj?.id ?? -1,
            attackerDestroyer: this.attackerInfo?.destroyer?.id ?? -1,
        };
    }
}
