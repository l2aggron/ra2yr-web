import type { Camera, Vector3 } from "three";
import { DesignatorBeamFx } from "@/engine/renderable/fx/DesignatorBeamFx";

interface Designator {
    isSpawned: boolean;
    isDestroyed: boolean;
    position: { worldPosition: Vector3 };
    primaryWeapon?: { getFlhOffset(): Vector3 };
    airstrikeTrait: { getTarget(): { isBuilding(): boolean; position: { worldPosition: Vector3 } } | undefined };
}

export class DesignatorBeamPlugin {
    private manager?: { addEffect(effect: DesignatorBeamFx): void };
    private beam?: DesignatorBeamFx;

    constructor(private source: Designator, private camera: Camera) {}

    onCreate(manager: { addEffect(effect: DesignatorBeamFx): void }): void {
        this.manager = manager;
    }

    update(): void {
        const source = this.source;
        // RemoveAircraft leaves Target set after the team spends its ammo.
        const target = source.airstrikeTrait.getTarget();
        if (!this.manager || !source.isSpawned || source.isDestroyed || !target?.isBuilding() || !source.primaryWeapon) {
            this.dispose();
            return;
        }
        if (!this.beam) {
            this.beam = new DesignatorBeamFx(this.camera);
            this.manager.addEffect(this.beam);
        }
        const muzzle = source.position.worldPosition.clone().add(source.primaryWeapon.getFlhOffset());
        // ObjectFactory installs the foundation centre offset on buildings.
        this.beam.updateEndpoints(muzzle, target.position.worldPosition);
    }

    onRemove(): void {
        this.manager = undefined;
        this.dispose();
    }

    dispose(): void {
        this.beam?.removeAndDispose();
        this.beam = undefined;
    }
}
