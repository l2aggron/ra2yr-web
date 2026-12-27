/**
 * Draws the Floating Disc drain link: retail spawns [CombatDamage]
 * DrainAnimationType (DISKRAY) attached to the drainer when the link starts
 * (TechnoClass drain-link start @0x70FD70, TechnoClass::DrainAnim +0x1D4) and
 * kills it when the link ends @0x70FE50. The sim has no anim-spawning API -
 * links are renderer plugins over trait state - so the plugin mirrors the trait:
 * an endlessly looping transient anim while the link holds, ended with it. The anim follows the disc's hover.
 */
export class DrainLinkPlugin {
    private source: any;
    private animName: string;
    private renderableManager?: any;
    private anim?: any;
    private animTarget?: any;
    constructor(source: any, animName: string) {
        this.source = source;
        this.animName = animName;
    }
    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }
    update(): void {
        const target = !this.source.isDestroyed && !this.source.isCrashing
            ? this.source.drainTrait?.getTarget()
            : undefined;
        if (!target || !this.animName) {
            this.endAnim();
            return;
        }
        if (this.animTarget !== target) {
            this.endAnim();
            this.animTarget = target;
            this.anim = this.renderableManager?.createTransientAnim(this.animName, (anim: any) => {
                anim.setPosition(this.source.position.worldPosition.clone());
                anim.create3DObject();
                anim.getAnimProps().loopCount = -1;
            });
        }
        else {
            this.anim?.setPosition(this.source.position.worldPosition.clone());
        }
    }
    onRemove(): void {
        this.renderableManager = undefined;
        this.endAnim();
    }
    dispose(): void {
        this.endAnim();
    }
    private endAnim(): void {
        this.anim?.endAnimationLoop();
        this.anim = undefined;
        this.animTarget = undefined;
    }
}
