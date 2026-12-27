import { MindControlLinkFx } from "@/engine/renderable/fx/MindControlLinkFx";
import { Vector2 } from "@/game/math/Vector2";
import * as geometry from "@/game/math/geometry";
import * as THREE from "three";
import { gunPortIndex } from "@/game/gameobject/trait/OpenToppedTrait";
/**
 * One drawn link: the victim, plus the AlternateFLH slot the line leaves this
 * entity from. No slot: the line leaves the entity's own position.
 */
interface MindControlLink {
    target: any;
    flhIndex: number | undefined;
}
/**
 * Everything this entity is mind-controlling, including through its passengers:
 * an open-topped transport draws its Yuri passengers' links (the passengers are
 * limboed and have no renderable of their own).
 *
 * The FLH slot differs between the two cases. For the entity's own nodes retail
 * passes the node's index - CaptureManagerClass::DrawLinks @0x472160 calls
 * `Owner->GetFLH(-1 - idx % 5)`. For a passenger's node the node index is thrown
 * away: the Owner is the limboed passenger, and InfantryClass::GetFLH @0x523250
 * redirects a limboed infantry to `Transporter->GetFLH(-gunner slot)` instead,
 * the gun port the passenger also shoots from.
 */
export function collectMindControlTargets(source: any): MindControlLink[] {
    const links: MindControlLink[] = (source.mindControllerTrait?.getTargets() ?? [])
        .map((target: any, index: number) => ({ target, flhIndex: index % 5 }));
    if (source.openToppedTrait) {
        (source.transportTrait?.units ?? []).forEach((passenger: any) => {
            for (const target of passenger.mindControllerTrait?.getTargets() ?? []) {
                links.push({ target, flhIndex: gunPortIndex(source, passenger) });
            }
        });
    }
    return links;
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
 *
 * There is no owner, viewer, shroud or intel test anywhere on that path, and
 * there is none here either: RA2 lets a player select a single enemy unit, and
 * selecting an enemy Mastermind's victim is meant to show who is holding it.
 * Nothing leaks - Game.tick already drops a lone selected enemy techno the
 * moment it goes back under the shroud.
 */
export class MindControlLinkPlugin {
    private source: any;
    private unitSelection: any;
    private links: Map<any, MindControlLinkFx>;
    private renderableManager?: any;
    constructor(source: any, unitSelection: any) {
        this.source = source;
        this.unitSelection = unitSelection;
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
        // DrawLinks' per-node gate: the whole bundle while the controller is
        // selected, otherwise the links of the victims that are selected, plus
        // any whose MindControlAttackLineFrames timer is still running.
        const sourceSelected = this.unitSelection.isSelected(this.source);
        const drawn = collectMindControlTargets(this.source).filter(({ target }) => sourceSelected ||
            this.unitSelection.isSelected(target) ||
            target.mindControllableTrait?.isLinkForced());
        for (const [target, link] of this.links.entries()) {
            if (!drawn.some((entry) => entry.target === target)) {
                link.removeAndDispose();
                this.links.delete(target);
            }
        }
        // DrawLinks reads the colour off Owner->Owner (HouseClass+0x56F9), so
        // it is the CONTROLLER's house colour - which is also the victim's while
        // the capture lasts, mind control having transferred it.
        const color = new THREE.Color(this.source.owner.color.asHex());
        for (const { target, flhIndex } of drawn) {
            const sourcePos = this.getEmissionPoint(flhIndex);
            const targetPos = target.position.worldPosition.clone();
            // LeptonMindControlOffset (TechnoTypeClass+0x3DC, default 70) raises
            // the victim end, as DrawLinks @0x472160 does with its Z.
            targetPos.y += target.rules?.leptonMindControlOffset ?? 0;
            let link = this.links.get(target);
            if (!link) {
                link = new MindControlLinkFx(sourcePos, targetPos, color);
                this.links.set(target, link);
                this.renderableManager?.addEffect(link);
            }
            link.updateEndpoints(sourcePos, targetPos);
        }
    }
    /**
     * Retail starts each link at `GetFLH(-1 - idx % 5)`: TechnoClass::GetFLH
     * @0x6F3AD0 maps a negative index onto AlternateFLH0..4 and rotates it by
     * the body facing, so a Mastermind's links leave five separate emission
     * points instead of stacking on its centre. A type without the keys reads
     * {0,0,0} and the link leaves the unit's own position.
     */
    private getEmissionPoint(flhIndex: number | undefined): THREE.Vector3 {
        const position = this.source.position.worldPosition.clone();
        const flh = flhIndex === undefined ? undefined : this.source.art?.getAlternateFlh(flhIndex);
        if (!flh || (!flh.forward && !flh.lateral && !flh.vertical)) {
            return position;
        }
        const offset = geometry.rotateVec2(new Vector2(flh.lateral, flh.forward), this.source.direction);
        return position.add(new THREE.Vector3(offset.x, flh.vertical, -offset.y));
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
