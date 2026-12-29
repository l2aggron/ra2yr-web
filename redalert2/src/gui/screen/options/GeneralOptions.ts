import { FlyerHelperMode } from "@/engine/renderable/entity/unit/FlyerHelperMode";
import { Base64 } from "@/util/Base64";
import { BoxedVar } from "@/util/BoxedVar";
import { GraphicsOptions } from "@/gui/screen/options/GraphicsOptions";
import { PerformanceOptions } from "@/performance/PerformanceOptions";
export const SCROLL_BASE_FACTOR = 3;
export class GeneralOptions {
    static readonly FLYER_HELPER_REVISION = 1;
    scrollRate: BoxedVar<number>;
    flyerHelper: BoxedVar<FlyerHelperMode>;
    hiddenObjects: BoxedVar<boolean>;
    targetLines: BoxedVar<boolean>;
    rightClickMove: BoxedVar<boolean>;
    rightClickScroll: BoxedVar<boolean>;
    mouseAcceleration: BoxedVar<boolean>;
    graphics: GraphicsOptions;
    performance: PerformanceOptions;
    constructor() {
        this.scrollRate = new BoxedVar(12);
        // Never: retail draws no marker on the ground under a flyer (gamemd.exe
        // reads no FlyerHelper key; the anim comes from this client's ra2cd.mix
        // and is one still frame of the hidden-object shape BEHIND). A player
        // who wants it turns it on (kflow/specs/behind-marker.md, SPEC-BEHIND-7).
        this.flyerHelper = new BoxedVar(FlyerHelperMode.Never);
        this.hiddenObjects = new BoxedVar(true);
        this.targetLines = new BoxedVar(true);
        this.rightClickMove = new BoxedVar(false);
        this.rightClickScroll = new BoxedVar(true);
        this.mouseAcceleration = new BoxedVar(true);
        this.graphics = new GraphicsOptions();
        this.performance = new PerformanceOptions();
    }
    unserialize(data: string): this {
        const [t, i, r, s, a, n, o, l, p, f] = data.split(",");
        this.scrollRate.value = Number(t);
        // A save without the flyer-helper revision mark `f` predates the Never
        // default. Its Selected may be that old default rather than a choice, so
        // it falls back to Never once; any other stored value (Always, Never)
        // could only be the player's and is kept (SPEC-BEHIND-7).
        // ceiling: a pre-change build re-saving a new save drops the mark, and a
        // chosen Selected then falls back to Never; only a cross-version downgrade does it.
        if (i !== undefined && (f !== undefined || Number(i) !== FlyerHelperMode.Selected)) {
            this.flyerHelper.value = Number(i) as FlyerHelperMode;
        }
        if (r !== undefined) {
            this.graphics.unserialize(Base64.decode(r));
        } else {
            this.graphics.useClassicSizes();
        }
        if (s !== undefined) {
            this.hiddenObjects.value = Boolean(Number(s));
        }
        if (a !== undefined) {
            this.rightClickMove.value = Boolean(Number(a));
        }
        if (n !== undefined) {
            this.rightClickScroll.value = Boolean(Number(n));
        }
        if (o !== undefined) {
            this.targetLines.value = Boolean(Number(o));
        }
        if (l !== undefined) {
            this.mouseAcceleration.value = Boolean(Number(l));
        }
        this.performance.unserialize(p);
        return this;
    }
    serialize(): string {
        return [
            this.scrollRate.value,
            this.flyerHelper.value,
            Base64.encode(this.graphics.serialize()),
            Number(this.hiddenObjects.value),
            Number(this.rightClickMove.value),
            Number(this.rightClickScroll.value),
            Number(this.targetLines.value),
            Number(this.mouseAcceleration.value),
            this.performance.serialize(),
            GeneralOptions.FLYER_HELPER_REVISION,
        ].join(",");
    }
}
