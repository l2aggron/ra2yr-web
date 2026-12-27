import { hiddenByCloak } from '@/game/cloakVisibility';
import { unbox } from "@/util/BoxedVar";
import { CloakVisualLevel } from "@/game/gameobject/trait/CloakableTrait";

/**
 * The opacity a renderable is drawn at for a cloak visual level
 * (CloakableTrait.getVisualLevel, retail VisualCharacter 0x703860). Retail
 * draws the transition levels with its own shaders (Ripple is a refraction
 * shimmer); these fractions are our choice, an even fade from Normal to the
 * Shadowy half-opacity the owner has always seen a Cloaked unit at. Hidden is
 * only drawn for a viewer who sees through the cloak, so it stays at Shadowy.
 */
export function cloakOpacity(level: CloakVisualLevel | undefined): number {
    switch (level) {
        case CloakVisualLevel.Indistinct:
            return 0.8;
        case CloakVisualLevel.Darken:
            return 0.65;
        case CloakVisualLevel.Shadowy:
        case CloakVisualLevel.Hidden:
            return 0.5;
        case CloakVisualLevel.Ripple:
            return 0.3;
        default:
            return 1;
    }
}

export class ObjectCloakPlugin {
    private gameObject: any;
    private localPlayer: any;
    private alliances: any;
    private renderable: any;
    private lastCanSeeThroughCloak: boolean = false;
    private lastCloaked?: boolean;
    constructor(gameObject: any, localPlayer: any, alliances: any, renderable: any) {
        this.gameObject = gameObject;
        this.localPlayer = localPlayer;
        this.alliances = alliances;
        this.renderable = renderable;
    }
    onCreate(): void { }
    update(time: number): void {
        const isCloaked = !!this.gameObject.cloakableTrait?.isCloaked() && !this.gameObject.isDestroyed;
        const cloakChanged = isCloaked !== this.lastCloaked;
        // The game (WorldView) passes the local Player itself; the tool screens
        // pass a BoxedVar of it. Reading `.value` off a bare Player gave
        // undefined, which counted as "no local player" and drew every enemy's
        // Cloaked object.
        const player = unbox<any>(this.localPlayer);
        const canSeeThroughCloak = isCloaked && (!player ||
            !hiddenByCloak(player, this.gameObject, this.alliances));
        const visibilityChanged = canSeeThroughCloak !== this.lastCanSeeThroughCloak;
        if (cloakChanged || visibilityChanged) {
            this.lastCloaked = isCloaked;
            this.lastCanSeeThroughCloak = canSeeThroughCloak;
            this.renderable.get3DObject().visible = !isCloaked || canSeeThroughCloak;
        }
    }
    onRemove(): void { }
    dispose(): void { }
}
