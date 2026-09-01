import { MindControlLinkFx } from "@/engine/renderable/fx/MindControlLinkFx";
import * as THREE from "three";

/**
 * Draws the Floating Disc drain link (retail: the looping DrainAnimationType
 * DISKRAY over the victim). The sim has no anim-spawning API — links are
 * renderer plugins over trait state, like MindControlLinkPlugin — so the drain
 * reuses the link effect, always visible, in the drainer's colour.
 */
export class DrainLinkPlugin {
    private source: any;
    private link?: MindControlLinkFx;
    private linkedTarget?: any;
    private renderableManager?: any;
    constructor(source: any) {
        this.source = source;
    }
    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }
    update(): void {
        const target = !this.source.isDestroyed && !this.source.isCrashing
            ? this.source.drainTrait?.getTarget()
            : undefined;
        if (!target) {
            this.disposeLink();
            return;
        }
        const sourcePos = this.source.position.worldPosition.clone();
        const targetPos = target.position.worldPosition.clone();
        if (this.linkedTarget !== target) {
            this.disposeLink();
            this.link = new MindControlLinkFx(sourcePos, targetPos, new THREE.Color(this.source.owner.color.asHex()), 1);
            this.linkedTarget = target;
            this.renderableManager?.addEffect(this.link);
        }
        this.link!.updateEndpoints(sourcePos, targetPos);
    }
    onRemove(): void {
        this.renderableManager = undefined;
        this.disposeLink();
    }
    dispose(): void {
        this.disposeLink();
    }
    private disposeLink(): void {
        this.link?.removeAndDispose();
        this.link = undefined;
        this.linkedTarget = undefined;
    }
}
