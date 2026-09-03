import { MindControlLinkFx } from "@/engine/renderable/fx/MindControlLinkFx";
import * as THREE from "three";
/**
 * Everything this entity is mind-controlling, including through its passengers:
 * an open-topped transport draws its Yuri passengers' links (the passengers are
 * limboed and have no renderable of their own).
 */
export function collectMindControlTargets(source: any): any[] {
    const targets: any[] = [...(source.mindControllerTrait?.getTargets() ?? [])];
    if (source.openToppedTrait) {
        for (const passenger of source.transportTrait?.units ?? []) {
            targets.push(...(passenger.mindControllerTrait?.getTargets() ?? []));
        }
    }
    return targets;
}
/**
 * Retail draws the link line from TacticalMap::Render @0x6D479F: for every live
 * techno it calls CaptureManagerClass::DrawLinks @0x472160 on the techno's own
 * CaptureManager (TechnoClass+0x2BC) and then again on the CaptureManager of
 * whoever controls it (MindControlledBy @+0x2C0 -> +0x2BC). DrawLinks gates each
 * node separately on `Owner->IsSelected || node->Unit->IsSelected || node
 * LinkDrawTimer running` (ObjectClass::IsSelected @+0x83), so a selected
 * controller shows all of its links and a selected VICTIM shows the one link
 * back to its controller. This plugin lives on the controller side and covers
 * both directions from there, because mind control transfers ownership: a
 * selected victim is always in the controller's own house.
 */
export class MindControlLinkPlugin {
    private source: any;
    private unitSelection: any;
    private alliances: any;
    private viewer: any;
    private links: Map<any, MindControlLinkFx>;
    private renderableManager?: any;
    constructor(source: any, unitSelection: any, alliances: any, viewer: any) {
        this.source = source;
        this.unitSelection = unitSelection;
        this.alliances = alliances;
        this.viewer = viewer;
        this.links = new Map();
    }
    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }
    update(): void {
        if (this.source.isDestroyed ||
            this.source.isCrashing ||
            !(this.source.mindControllerTrait || this.source.openToppedTrait)) {
            return;
        }
        // Retail has no viewer test here (it draws off the global techno list),
        // but this engine can be watched by a player who has no intel on the
        // controller's house, and the link would give its position away.
        if (this.viewer.value &&
            !this.alliances.haveSharedIntel(this.source.owner, this.viewer.value)) {
            this.disposeLinks();
            return;
        }
        // DrawLinks' per-node gate: the whole bundle while the controller is
        // selected, otherwise just the links of the victims that are selected.
        const sourceSelected = this.unitSelection.isSelected(this.source);
        const targets = collectMindControlTargets(this.source)
            .filter((target) => sourceSelected || this.unitSelection.isSelected(target));
        for (const [target, link] of this.links.entries()) {
            if (!targets.includes(target)) {
                link.removeAndDispose();
                this.links.delete(target);
            }
        }
        const color = new THREE.Color(this.source.owner.color.asHex());
        const sourcePos = this.source.position.worldPosition.clone();
        for (const target of targets) {
            const targetPos = target.position.worldPosition.clone();
            let link = this.links.get(target);
            if (!link) {
                link = new MindControlLinkFx(sourcePos, targetPos, color, 2);
                this.links.set(target, link);
                this.renderableManager?.addEffect(link);
            }
            link.updateEndpoints(sourcePos, targetPos);
        }
    }
    onRemove(): void {
        this.renderableManager = undefined;
        this.disposeLinks();
    }
    dispose(): void {
        this.disposeLinks();
    }
    private disposeLinks(): void {
        this.links.forEach((link) => link.removeAndDispose());
        this.links.clear();
    }
}
