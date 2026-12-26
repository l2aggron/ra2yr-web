import { cursorForFrame } from '@/engine/type/CursorTable';
import { PointerType } from '@/engine/type/PointerType';
import { EventDispatcher } from '@/util/event';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { BoxedVar } from '@/util/BoxedVar';
import { ringRadiiTiles, SuperWeaponRangeIndicator } from '@/gui/screen/game/worldInteraction/specialActionMode/SuperWeaponRangeIndicator';
const pointerTypeBySuperWeapon = new Map<SuperWeaponType, PointerType>()
    .set(SuperWeaponType.MultiMissile, PointerType.Nuke)
    .set(SuperWeaponType.LightningStorm, PointerType.Storm)
    .set(SuperWeaponType.IronCurtain, PointerType.Iron)
    .set(SuperWeaponType.ChronoSphere, PointerType.Chrono)
    .set(SuperWeaponType.ChronoWarp, PointerType.Chrono)
    .set(SuperWeaponType.AmerParaDrop, PointerType.Para)
    .set(SuperWeaponType.ParaDrop, PointerType.Para)
    .set(SuperWeaponType.PsychicDominator, PointerType.PsychicDominator)
    .set(SuperWeaponType.GeneticConverter, PointerType.GeneticMutator)
    .set(SuperWeaponType.PsychicReveal, PointerType.PsychicReveal)
    .set(SuperWeaponType.ForceShield, PointerType.ForceShield)
    .set(SuperWeaponType.SpyPlane, PointerType.SpyPlane);
/** What the armed range indicator (TacticalClass::DrawPlacementCircles 0x6DBE20) needs from the UI. */
export interface RangeIndicatorDeps {
    worldScene: any;
    playerColor: number;
    /** The "Action Lines" game option (GameOptionsClass::UnitActionLines). */
    targetLines: BoxedVar<boolean>;
}
export class SpecialActionMode {
    private readonly _onExecute = new EventDispatcher<SpecialActionMode, {
        tile: any;
        tile2?: any;
    }>();
    private isPostClick = false;
    private preTile?: any;
    private pointerSwType?: SuperWeaponType;
    private rangeIndicator?: SuperWeaponRangeIndicator;
    get onExecute() {
        return this._onExecute.asEvent();
    }
    get superWeaponType() {
        return this.superWeaponRules.type;
    }
    static factory(allSuperWeaponRules: any, superWeaponRules: any, superWeaponFxHandler: any, pointer: any, eva: any, rangeIndicatorDeps?: RangeIndicatorDeps): SpecialActionMode {
        return new SpecialActionMode(allSuperWeaponRules, superWeaponRules, superWeaponFxHandler, pointer, eva, rangeIndicatorDeps);
    }
    constructor(private readonly allSuperWeaponRules: any, private readonly superWeaponRules: any, private readonly superWeaponFxHandler: any, private readonly pointer: any, private readonly eva: any, private readonly rangeIndicatorDeps?: RangeIndicatorDeps) {
        this.pointerSwType = this.superWeaponRules.type;
    }
    enter(): void {
        this.eva.play('EVA_SelectTarget');
    }
    hover(hover: any, minimap = false): void {
        const tile = hover?.tile;
        const pointerType = this.pointerSwType !== undefined ? pointerTypeBySuperWeapon.get(this.pointerSwType) : undefined;
        if (pointerType !== undefined && (tile || minimap)) {
            const mini = cursorForFrame(pointerType).miniFrame;
            // RA2's mouse.shp ends at frame 449 and has no superweapon minis.
            const useMini = minimap && mini !== -1 && mini < this.pointer.getSprite().getFrameCount();
            this.pointer.setPointerType(useMini ? mini : pointerType);
        } else {
            this.pointer.setPointerType(PointerType.Default);
        }
        this.updateRangeIndicator(tile);
    }
    /**
     * The rules whose Range/LineMultiplier the indicator reads. Retail reads
     * CurrentSWTypeIndex, which the PreClick swap moves to the dependent type
     * (inferred from the pointer swap; not traced in the decompile).
     */
    private get pointerSwRules(): any {
        if (this.pointerSwType === this.superWeaponRules.type) {
            return this.superWeaponRules;
        }
        return [...this.allSuperWeaponRules.values()].find((rules: any) => rules.type === this.pointerSwType) ?? this.superWeaponRules;
    }
    /**
     * Re-evaluated per hover event, where retail re-evaluates per render pass:
     * toggling Action Lines with a still pointer keeps the current ring set
     * until the mouse moves.
     */
    private updateRangeIndicator(tile: any): void {
        const deps = this.rangeIndicatorDeps;
        const rules = this.pointerSwRules;
        if (!deps || !tile || !deps.targetLines.value || !(rules.range > 0)) {
            this.removeRangeIndicator();
            return;
        }
        if (!this.rangeIndicator) {
            this.rangeIndicator = new SuperWeaponRangeIndicator(ringRadiiTiles(rules.range, rules.lineMultiplier), deps.playerColor);
            deps.worldScene.add(this.rangeIndicator);
        }
        this.rangeIndicator.setTile(tile);
    }
    private removeRangeIndicator(): void {
        const indicator = this.rangeIndicator;
        if (!indicator) {
            return;
        }
        this.rangeIndicatorDeps?.worldScene.remove(indicator);
        indicator.dispose();
        this.rangeIndicator = undefined;
    }
    execute(hover: any): false | void {
        const tile = hover?.tile;
        if (!tile) {
            return false;
        }
        if (this.superWeaponRules.type === SuperWeaponType.ChronoSphere &&
            !this.isPostClick) {
            this.superWeaponFxHandler.createChronoSphereAnim(tile);
        }
        if (this.superWeaponRules.preClick && !this.isPostClick) {
            this.isPostClick = true;
            this.preTile = tile;
            const dependentType = [...this.allSuperWeaponRules.values()].find((rules: any) => rules.postClick && rules.preDependent === this.superWeaponRules.type)?.type;
            if (dependentType === undefined) {
                throw new Error(`No super weapon section found with PostClick=yes and PreDependent="${SuperWeaponType[this.superWeaponRules.type]}"`);
            }
            this.pointerSwType = dependentType;
            // The dependent type may carry a different Range; the next hover rebuilds the rings.
            this.removeRangeIndicator();
            return false;
        }
        this.removeRangeIndicator();
        this._onExecute.dispatch(this, this.isPostClick ? { tile: this.preTile, tile2: tile } : { tile });
    }
    cancel(): void {
        this.end();
    }
    private end(): void {
        this.removeRangeIndicator();
        if (this.superWeaponRules.type === SuperWeaponType.ChronoSphere && this.isPostClick) {
            this.superWeaponFxHandler.disposeChronoSphereAnim();
        }
    }
    dispose(): void {
        this.end();
    }
}
