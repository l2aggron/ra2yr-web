import { OreOverlayTypes } from '@/game/map/OreOverlayTypes';
import { OverlayTibType } from '@/engine/type/OverlayTibType';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { LandType } from '@/game/type/LandType';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { fnv32a } from '@/util/math';
export class TiberiumTrait {
    static maxBails: number = 11;
    private gameObject: GameObject;
    constructor(gameObject: GameObject) {
        this.gameObject = gameObject;
    }
    static canBePlacedOn(tile: any, world: World): boolean {
        return ([LandType.Clear, LandType.Road, LandType.Rough].includes(tile.landType) &&
            !world
                .getGroundObjectsOnTile(tile)
                .find((obj) => !obj.isSmudge() && !obj.isUnit()));
    }
    getTiberiumType(): TiberiumType {
        const overlayTibType = OreOverlayTypes.getOverlayTibType(this.gameObject.overlayId);
        switch (overlayTibType) {
            case OverlayTibType.Ore:
                return TiberiumType.Ore;
            case OverlayTibType.Gems:
                return TiberiumType.Gems;
            // Retail keeps Vinifera (2) and Aboreus (3) as their own tiberium indices
            // (TiberiumClass::FindIndex 0x5FDD20); rulesmd.ini gives both Value=25,
            // the Riparius ore value, so they harvest and pay as ore.
            // ceiling: a rules mod giving them a Value other than ore's is paid at ore's;
            // per-type harvester storage (retail's four-slot tiberium store) lifts it.
            case OverlayTibType.Vinifera:
            case OverlayTibType.Aboreus:
                return TiberiumType.Ore;
            default:
                throw new Error(`Unsupported tiberium type ${overlayTibType}`);
        }
    }
    collectBail(): TiberiumType | undefined {
        const bailCount = this.getBailCount();
        if (bailCount <= 0) {
            throw new Error('Attempted to collect an ore bail, but there are none left');
        }
        this.gameObject.value--;
        return bailCount > 1 ? this.getTiberiumType() : undefined;
    }
    spawnBails(count: number): void {
        this.gameObject.value = Math.min(TiberiumTrait.maxBails, this.gameObject.value + count);
    }
    removeBails(count: number): void {
        this.gameObject.value = Math.max(-1, this.gameObject.value - count);
    }
    getBailCount(): number {
        return this.gameObject.value + 1;
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The bail count lives on the overlay
     * object (value = bails - 1), and this trait is its only writer; no other hash folds it.
     */
    getHash(): number {
        return fnv32a([this.gameObject?.value ?? -1]);
    }
    debugGetState(): { value: number } {
        return { value: this.gameObject?.value ?? -1 };
    }
}
