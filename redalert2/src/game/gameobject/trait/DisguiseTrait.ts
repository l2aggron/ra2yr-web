import { ObjectType } from "@/engine/type/ObjectType";
import { ObjectDisguiseChangeEvent } from "@/game/event/ObjectDisguiseChangeEvent";
import { SideType } from "@/game/SideType";
import { NotifyDamage } from "@/game/gameobject/trait/interface/NotifyDamage";
import { NotifySpawn } from "@/game/gameobject/trait/interface/NotifySpawn";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { MoveTrait, MoveState } from "@/game/gameobject/trait/MoveTrait";
import { fnv32a, pushHashString } from '@/util/math';
/**
 * Retail TechnoClass disguise state (gamemd.exe 1.001, constructor asm:1304101-1304108):
 * `Disguised` +0x1D8, `DisguiseCreationFrame` +0x1DC, `InfantryBlinkTimer` +0x1E0 (here
 * `holdOffStartTick` and `holdOffTime`) and `DisguiseBlinkTimer` +0x1EC (here
 * `fakeBlinkStartTick` and `fakeBlinkTime`). Both are kept as retail's CDTimer, a start frame and
 * a length: the timer runs while `tick - start < time`.
 * Spec: kflow/specs/disguise-and-infiltration.md SPEC-DIS-3..7, -26.
 */
export class DisguiseTrait {
    private static readonly neighbors = [
        [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
    ];
    private isActive: boolean;
    /** InfantryBlinkTimer start frame (+0x1E0); -1 = never started, as the CDTimer constructor. */
    private holdOffStartTick: number = -1;
    /** InfantryBlinkTimer length (+0x1E8): 2 x damage, or InfantryBlinkDisguiseTime (nearby infantry). */
    private holdOffTime: number = 0;
    private disguisedAs?: {
        rules: any;
        owner: any;
    };
    /** DisguiseBlinkTimer start frame (+0x1EC); -1 = never started, as the CDTimer constructor. */
    private fakeBlinkStartTick: number = -1;
    /** DisguiseBlinkTimer length (+0x1F4), the firing weapon's DisguiseFakeBlinkTime. */
    private fakeBlinkTime: number = 0;
    /** DisguiseCreationFrame (+0x1DC): the owner's blink phase counts from it (SPEC-DIS-27, -28). */
    private disguisedAtTick: number = 0;
    constructor() {
        this.isActive = false;
    }
    isDisguised(): boolean {
        return this.isActive;
    }
    getDisguise(): {
        rules: any;
        owner: any;
    } | undefined {
        return this.isActive ? this.disguisedAs : undefined;
    }
    hasTerrainDisguise(): boolean {
        return this.getDisguise()?.rules.type === ObjectType.Terrain;
    }
    getDisguisedAtTick(): number {
        return this.disguisedAtTick;
    }
    /**
     * Retail UnitClass::Fire 0x741340 (gamemd.exe.asm:1432622-1432637): once the bullet is out, a
     * DisguiseWhenStill type starts DisguiseBlinkTimer for the weapon's DisguiseFakeBlinkTime. The
     * disguise stays on. SPEC-DIS-26.
     */
    startFakeBlink(time: number, tick: number): void {
        this.fakeBlinkStartTick = tick;
        this.fakeBlinkTime = time;
    }
    /** CDTimer "running" as retail tests it at asm:1312636-1312650: started and `tick - start < time`. */
    isFakeBlinking(tick: number): boolean {
        return this.fakeBlinkStartTick !== -1 && tick - this.fakeBlinkStartTick < this.fakeBlinkTime;
    }
    /** InfantryBlinkTimer running, as Disguise_AI tests it at asm:1441340-1441351. */
    private isHoldingOff(tick: number): boolean {
        return this.holdOffStartTick !== -1 && tick - this.holdOffStartTick < this.holdOffTime;
    }
    private startHoldOff(time: number, tick: number): void {
        this.holdOffStartTick = tick;
        this.holdOffTime = time;
    }
    disguiseAs(target: any, gameObject: any, context: any): void {
        this.disguisedAs = { rules: target.rules, owner: target.owner };
        this.isActive = true;
        this.disguisedAtTick = context.currentTick;
        context.events.dispatch(new ObjectDisguiseChangeEvent(gameObject));
    }
    private clearDisguise(gameObject: any, context: any): void {
        if (this.isActive) {
            this.isActive = false;
            context.events.dispatch(new ObjectDisguiseChangeEvent(gameObject));
        }
    }
    [NotifySpawn.onSpawn](gameObject: any, context: any): void {
        if (!this.disguisedAs &&
            gameObject.rules.permaDisguise &&
            gameObject.isInfantry() &&
            gameObject.owner.country) {
            const defaultDisguise = this.getDefaultInfantryDisguise(gameObject.owner.country.side, context.rules.general);
            if (defaultDisguise) {
                const infantryRules = context.rules.getObject(defaultDisguise, ObjectType.Infantry);
                this.disguisedAs = { rules: infantryRules, owner: gameObject.owner };
                this.isActive = true;
                this.disguisedAtTick = context.currentTick;
            }
        }
    }
    getDefaultInfantryDisguise(side: SideType, generalRules: any): string | undefined {
        switch (side) {
            case SideType.GDI:
                return generalRules.alliedDisguise;
            case SideType.Nod:
                return generalRules.sovietDisguise;
            case SideType.Yuri:
                // YR: [General]->ThirdDisguise (INIT); absent in RA2 rules.
                return generalRules.thirdDisguise || generalRules.sovietDisguise;
            default:
                return undefined;
        }
    }
    /**
     * Firing does not drop the disguise (UnitClass::Fire starts the fake-blink instead, in
     * Weapon.fire). Movement only clears it: UnitClass 0x746720 calls ClearDisguise and leaves
     * InfantryBlinkTimer alone (asm:1441028-1441038). The hold-off is a frame timer: it ends on
     * the first tick with `tick - start >= time` (asm:1441340-1441351), so the unit re-disguises
     * at hit + 2 x damage whichever side of its own tick the hit landed on. SPEC-DIS-5.
     * ceiling: retail selects the layer by BridgeSet on the unit's cell instead of onBridge
     * and blocks re-disguise during radio contact.
     */
    [NotifyTick.onTick](gameObject: any, context: any): void {
        if (!gameObject.rules.permaDisguise) {
            const moving = gameObject.moveTrait.moveState !== MoveState.Idle;
            if (moving) {
                this.clearDisguise(gameObject, context);
            }
            else if (gameObject.isVehicle() && (context.currentTick & 7) !== 0) {
                const { tile, owner, onBridge } = gameObject;
                for (const [dx, dy] of DisguiseTrait.neighbors) {
                    const cell = context.map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
                    if (!cell) continue;
                    const infantry = context.map.tileOccupation.getGroundObjectsOnTile(cell)
                        .find((obj: any) => obj.isInfantry() && obj.onBridge === onBridge);
                    if (infantry && infantry.owner !== owner && !context.alliances.areAllied(owner, infantry.owner)) {
                        this.startHoldOff(context.rules.general.infantryBlinkDisguiseTime, context.currentTick);
                        this.clearDisguise(gameObject, context);
                        break;
                    }
                }
            }
            if (!moving &&
                !this.isActive &&
                gameObject.rules.disguiseWhenStill &&
                !this.isHoldingOff(context.currentTick)) {
                this.isActive = true;
                this.disguisedAs = {
                    rules: this.selectRandomMirageDisguise(context),
                    owner: undefined
                };
                this.disguisedAtTick = context.currentTick;
                context.events.dispatch(new ObjectDisguiseChangeEvent(gameObject));
            }
        }
    }
    /**
     * Retail TechnoClass::ReceiveDamage (asm:1328117-1328148): for a CanDisguise type that is not
     * PermaDisguise, a hit that leaves the unit alive clears the disguise and starts
     * InfantryBlinkTimer for twice the damage. SPEC-DIS-5.
     */
    [NotifyDamage.onDamage](gameObject: any, context: any, amount: number): void {
        if (gameObject.rules.permaDisguise) {
            return;
        }
        if (gameObject.isDestroyed || gameObject.healthTrait.getHitPoints() <= 0) {
            return;
        }
        this.clearDisguise(gameObject, context);
        this.startHoldOff(2 * amount, context.currentTick);
    }
    selectRandomMirageDisguise(context: any): any {
        const disguises = context.rules.general.defaultMirageDisguises;
        if (!disguises.length) {
            throw new Error("No default mirage disguises are defined");
        }
        const randomDisguise = disguises[context.generateRandomInt(0, disguises.length - 1)];
        return context.rules.getObject(randomDisguise, ObjectType.Terrain);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The disguise goes in as the names of
     * its rules and its house: the type and the house have no numeric id.
     */
    getHash(): number {
        const out = [this.isActive ? 1 : 0, this.holdOffStartTick, this.holdOffTime];
        pushHashString(out, this.disguisedAs?.rules?.name);
        pushHashString(out, this.disguisedAs?.owner?.name);
        out.push(this.fakeBlinkStartTick, this.fakeBlinkTime, this.disguisedAtTick);
        return fnv32a(out);
    }
    debugGetState(): {
        isActive: boolean;
        holdOffStartTick: number;
        holdOffTime: number;
        disguisedAs: string | null;
        disguisedAsOwner: string | null;
        fakeBlinkStartTick: number;
        fakeBlinkTime: number;
        disguisedAtTick: number;
    } {
        return {
            isActive: this.isActive,
            holdOffStartTick: this.holdOffStartTick,
            holdOffTime: this.holdOffTime,
            disguisedAs: this.disguisedAs?.rules?.name ?? null,
            disguisedAsOwner: this.disguisedAs?.owner?.name ?? null,
            fakeBlinkStartTick: this.fakeBlinkStartTick,
            fakeBlinkTime: this.fakeBlinkTime,
            disguisedAtTick: this.disguisedAtTick,
        };
    }
}
