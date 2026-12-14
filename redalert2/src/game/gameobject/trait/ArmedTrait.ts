import { Weapon } from "@/game/Weapon";
import { isCrushKill } from "@/game/gameobject/unit/crush";
import { WeaponType } from "@/game/WeaponType";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { isNotNullOrUndefined } from "@/util/typeGuard";
import { fnv32a } from "@/util/math";
interface GameObject {
    veteranLevel: VeteranLevel;
    rules: GameObjectRules;
    art: GameObjectArt;
    name: string;
    explodes: boolean;
    crashableTrait?: any;
    isCrashing?: boolean;
    tile: any;
    transportTrait?: {
        units: GameObject[];
    };
    isVehicle(): boolean;
}
interface GameObjectRules {
    weaponCount?: number;
    elitePrimary?: string;
    primary?: string;
    eliteSecondary?: string;
    secondary?: string;
    deathWeapon?: string;
    combatDamage: {
        deathWeapon?: string;
    };
    guardRange: number;
    deployFire?: boolean;
    deployFireWeapon?: WeaponType;
    getEliteWeaponAtIndex(index: number): string | undefined;
    getWeaponAtIndex(index: number): string | undefined;
}
interface GameObjectArt {
    elitePrimaryFireFlh?: any;
    primaryFireFlh?: any;
    eliteSecondaryFireFlh?: any;
    secondaryFireFlh?: any;
    getSpecialWeaponFlh(index: number): any;
}
interface DestroyContext {
    weapon?: {
        warhead: {
            rules: {
                temporal: boolean;
            };
        };
        rules: {
            suicide: boolean;
        };
    };
    obj?: GameObject;
}
interface Target {
    createTarget(obj: GameObject, tile: any): any;
}
export class ArmedTrait implements NotifyTick, NotifyDestroy {
    /** Retail's cap on a doubled guard range: 4096 leptons / 256 per tile. */
    static readonly MAX_GUARD_SCAN_TILES = 16;
    private gameObject: GameObject;
    private rules: GameObjectRules;
    private specialWeaponIndex: number = 0;
    private guardWeaponRangeOverride?: number;
    public primaryWeapon?: Weapon;
    public secondaryWeapon?: Weapon;
    public deathWeapon?: Weapon;
    constructor(gameObject: GameObject, rules: GameObjectRules) {
        this.gameObject = gameObject;
        this.rules = rules;
        this.specialWeaponIndex = 0;
        const isElite = gameObject.veteranLevel === VeteranLevel.Elite;
        if (gameObject.rules.weaponCount) {
            if (gameObject.rules.isGattling) {
                this.selectGattlingStage(0, isElite);
            }
            else {
                this.selectSpecialWeapon(0, isElite);
            }
            this.guardWeaponRangeOverride = this.primaryWeapon?.range;
        }
        else {
            this.selectStandardWeapons(isElite);
        }
    }
    private selectStandardWeapons(isElite: boolean = false): void {
        const gameObject = this.gameObject;
        const primaryWeaponName = (isElite && gameObject.rules.elitePrimary) || gameObject.rules.primary;
        if (primaryWeaponName) {
            const fireFlh = isElite ? gameObject.art.elitePrimaryFireFlh : gameObject.art.primaryFireFlh;
            this.primaryWeapon = Weapon.factory(primaryWeaponName, WeaponType.Primary, gameObject as any, this.rules as any, fireFlh);
        }
        else {
            this.primaryWeapon = undefined;
        }
        const secondaryWeaponName = (isElite && gameObject.rules.eliteSecondary) || gameObject.rules.secondary;
        if (secondaryWeaponName) {
            const fireFlh = isElite ? gameObject.art.eliteSecondaryFireFlh : gameObject.art.secondaryFireFlh;
            this.secondaryWeapon = Weapon.factory(secondaryWeaponName, WeaponType.Secondary, gameObject as any, this.rules as any, fireFlh);
        }
        else {
            this.secondaryWeapon = undefined;
        }
        if (gameObject.explodes || gameObject.crashableTrait) {
            const deathWeaponName = gameObject.rules.deathWeapon ||
                (gameObject.crashableTrait && this.secondaryWeapon?.rules.name) ||
                this.primaryWeapon?.rules.name ||
                this.rules.combatDamage.deathWeapon;
            this.deathWeapon = Weapon.factory(deathWeaponName, WeaponType.DeathWeapon, gameObject as any, this.rules as any);
        }
    }
    private selectSpecialWeapon(index: number, isElite: boolean = false): void {
        const gameObject = this.gameObject;
        const weaponCount = gameObject.rules.weaponCount;
        if (!weaponCount || weaponCount < 1) {
            throw new Error(`Object "${gameObject.name}" doesn't support special weapons`);
        }
        if (weaponCount - 1 < index) {
            throw new RangeError(`Weapon index ${index} out of bounds (max ${weaponCount}) for object ${gameObject.name}`);
        }
        const weaponName = (isElite && gameObject.rules.getEliteWeaponAtIndex(index)) ||
            gameObject.rules.getWeaponAtIndex(index);
        if (!weaponName) {
            throw new Error(`Missing weapon at index ${index} for object "${gameObject.name}"`);
        }
        const fireFlh = gameObject.art.getSpecialWeaponFlh(index);
        this.primaryWeapon = Weapon.factory(weaponName, WeaponType.Primary, gameObject as any, this.rules as any, fireFlh);
        this.secondaryWeapon = undefined;
        this.specialWeaponIndex = index;
        this.deathWeapon = (this.primaryWeapon.rules as any).suicide
            ? Weapon.factory(gameObject.rules.deathWeapon || this.primaryWeapon.name, WeaponType.DeathWeapon, gameObject as any, this.rules as any)
            : undefined;
    }
    /**
     * Gattling stage n (0-based) arms the pair Weapon(2n+1)/Weapon(2n+2):
     * anti-ground as primary, anti-air as secondary — so the regular
     * air/ground weapon selection keeps working per stage.
     */
    public selectGattlingStage(stage: number, isElite: boolean = false): void {
        const gameObject = this.gameObject;
        const stages = Math.max(1, gameObject.rules.weaponStages);
        const clampedStage = Math.max(0, Math.min(stages - 1, stage));
        const groundIndex = 2 * clampedStage;
        const airIndex = 2 * clampedStage + 1;
        const groundName = (isElite && gameObject.rules.getEliteWeaponAtIndex(groundIndex)) ||
            gameObject.rules.getWeaponAtIndex(groundIndex);
        const airName = (isElite && gameObject.rules.getEliteWeaponAtIndex(airIndex)) ||
            gameObject.rules.getWeaponAtIndex(airIndex);
        this.primaryWeapon = groundName
            ? Weapon.factory(groundName, WeaponType.Primary, gameObject as any, this.rules as any, gameObject.art.getSpecialWeaponFlh(groundIndex))
            : undefined;
        this.secondaryWeapon = airName
            ? Weapon.factory(airName, WeaponType.Secondary, gameObject as any, this.rules as any, gameObject.art.getSpecialWeaponFlh(airIndex))
            : undefined;
        this.specialWeaponIndex = clampedStage;
    }
    public toggleEliteWeapons(isElite: boolean): void {
        if (this.gameObject.rules.weaponCount) {
            if (this.gameObject.rules.isGattling) {
                this.selectGattlingStage(this.specialWeaponIndex, isElite);
            }
            else {
                this.selectSpecialWeapon(this.specialWeaponIndex, isElite);
            }
        }
        else {
            this.selectStandardWeapons(isElite);
        }
    }
    public getSpecialWeaponIndex(): number {
        return this.specialWeaponIndex;
    }
    /**
     * Retail TechnoClass::GetGuardRange(1) @0x707E60 — the radius an area-guarding
     * unit scans. GuardRange wins outright when the type sets one; otherwise the
     * longer of the two weapon slots is taken. The result is doubled and capped at
     * 4096 leptons, which is 16 cells, not 15.
     */
    public computeGuardScanRange(): number {
        const maxWeaponRange = this.guardWeaponRangeOverride ??
            [this.primaryWeapon, this.secondaryWeapon]
                .reduce((max, w) => Math.max(max, w?.range ?? 0), 0);
        const guardRange = this.gameObject.rules.guardRange || maxWeaponRange;
        return Math.min(ArmedTrait.MAX_GUARD_SCAN_TILES, 2 * guardRange);
    }
    public getDeployFireWeapon(): Weapon | undefined {
        if (this.gameObject.rules.deployFire) {
            return this.gameObject.rules.deployFireWeapon === WeaponType.Primary
                ? this.primaryWeapon
                : this.secondaryWeapon;
        }
        return undefined;
    }
    public getWeapons(): Weapon[] {
        return [this.primaryWeapon, this.secondaryWeapon].filter(isNotNullOrUndefined);
    }
    [NotifyTick.onTick](): void {
        this.primaryWeapon?.tick();
        this.secondaryWeapon?.tick();
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, target: Target, context?: DestroyContext): void {
        if (!this.deathWeapon)
            return;
        if (context?.weapon?.warhead.rules.temporal)
            return;
        // A crush never reaches the death weapon: retail fires it from
        // TechnoClass::ReceiveDamage (0x70D690 at
        // TechnoClass_ReceiveDamage_0x701900.c:465), and the crush calls
        // Destroy -> UnInit without it. The C&C wiki agrees: a crushed Crazy
        // Ivan or Demolition Truck does not go off.
        if (isCrushKill(context))
            return;
        if (gameObject.crashableTrait && !gameObject.isCrashing)
            return;
        if (context?.obj?.isVehicle() &&
            context.weapon?.rules.suicide &&
            context.obj.transportTrait?.units.find(unit => unit === gameObject))
            return;
        this.deathWeapon.fire(target.createTarget(gameObject, gameObject.tile), target as any);
    }
    /**
     * SPEC-NET-HASHCOV-2: the special weapon index, then each weapon slot's own hash (-1
     * for an empty slot). Skipped: deathWeapon fires once, on destruction, from its
     * starting state; guardWeaponRangeOverride is read from the rules at construction.
     */
    getHash(): number {
        return fnv32a([
            this.specialWeaponIndex,
            this.primaryWeapon?.getHash() ?? -1,
            this.secondaryWeapon?.getHash() ?? -1,
        ]);
    }
    debugGetState(): {
        specialWeaponIndex: number;
        primary: ReturnType<Weapon['debugGetState']> | null;
        secondary: ReturnType<Weapon['debugGetState']> | null;
    } {
        return {
            specialWeaponIndex: this.specialWeaponIndex,
            primary: this.primaryWeapon?.debugGetState() ?? null,
            secondary: this.secondaryWeapon?.debugGetState() ?? null,
        };
    }
    public dispose(): void {
        this.gameObject = undefined!;
        this.primaryWeapon = undefined;
        this.secondaryWeapon = undefined;
        this.deathWeapon = undefined;
    }
}
