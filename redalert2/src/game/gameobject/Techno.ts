import { GameObject } from '@/game/gameobject/GameObject';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AirstrikeTargetMark } from '@/game/gameobject/trait/AirstrikeTargetMark';
export class Techno extends GameObject {
    explodes: boolean;
    radarInvisible: boolean;
    c4: boolean;
    crusher: boolean;
    defaultToGuardArea: boolean;
    guardMode: boolean;
    purchaseValue: number;
    /**
     * The tick the last bullet left this techno's weapon - retail
     * TechnoClass+0x120 LastFireBulletFrame, -100 from the constructor
     * (gamemd.exe.asm:1304056). Weapon.fire writes it; off the state hash,
     * like the weapon's own cooldown.
     */
    lastFireTick: number;
    /**
     * A parasite's SuppressionTimer - retail ParasiteClass+0x2C Start /
     * +0x34 TimeLeft, armed by FootClass::ReceiveDamage 0x4D7330:19-29 on the
     * host. It lives on the parasite, so a new infestation keeps it
     * (TryInfect 0x62A980 resets only +0x38..+0x40). Unset = never armed.
     */
    suppressionTimer?: { startTick: number; timeLeft: number };
    guardArea?: any;
    /** Set while a laser designator's airstrike has this building painted. */
    airstrikeMark?: AirstrikeTargetMark;
    [key: string]: any;
    get primaryWeapon() {
        return this.armedTrait?.primaryWeapon;
    }
    get secondaryWeapon() {
        return this.armedTrait?.secondaryWeapon;
    }
    get ammo() {
        return this.ammoTrait?.ammo;
    }
    get sight() {
        return Math.min(TechnoRules.MAX_SIGHT, this.rules.sight * (this.veteranTrait?.getVeteranSightMultiplier() ?? 1));
    }
    get veteranLevel() {
        return this.veteranTrait?.veteranLevel ?? VeteranLevel.None;
    }
    constructor(id: string, rules: any, owner: any, general: any) {
        super(id as any, rules, owner, general);
        this.explodes = this.rules.explodes;
        this.radarInvisible = this.rules.radarInvisible;
        this.c4 = this.rules.c4;
        this.crusher = this.rules.crusher;
        this.defaultToGuardArea = this.rules.defaultToGuardArea;
        this.guardMode = this.rules.defaultToGuardArea;
        this.purchaseValue = this.rules.cost;
        this.lastFireTick = -100;
    }
    resetGuardModeToIdle() {
        this.guardMode = this.defaultToGuardArea;
        this.guardArea = undefined;
    }
    update(delta: number) {
        if (this.warpedOutTrait.isActive()) {
            for (const trait of this.cachedTraits.tick) {
                if (trait.ticksWhenWarpedOut) {
                    trait[NotifyTick.onTick](this, delta);
                }
            }
        }
        else {
            super.update(delta);
        }
    }
    isTechno(): boolean {
        return true;
    }
}
