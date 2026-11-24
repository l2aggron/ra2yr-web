import * as THREE from 'three';
import { Coords } from '@/game/Coords';
import { MissingImageError } from '@/engine/ImageFinder';
import { PaletteType } from '@/engine/type/PaletteType';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { WithPosition } from '@/engine/renderable/WithPosition';
import { MapSpriteTranslation } from '@/engine/renderable/MapSpriteTranslation';
import { MathUtils } from '@/engine/gfx/MathUtils';
import type { GasParticle } from '@/game/gas/GasParticle';
import type { GasParticleSystem } from '@/game/gas/GasParticleSystem';

/** Anim-style depth nudge toward the camera (retail ParticleClass draw 0x62CEC0, ZAdjust -15). */
const Z_ADJUST = -15;

/** Translucency percent -> sprite opacity: 25 -> 0.75, 50 -> 0.5, >= 75 -> 0.25, anything else opaque. */
export function gasParticleOpacity(translucency: number): number {
    if (translucency >= 75) {
        return 0.25;
    }
    if (translucency === 50) {
        return 0.5;
    }
    if (translucency === 25) {
        return 0.75;
    }
    return 1;
}

/** BehavesLike Gas/Smoke draws the SHP frame equal to the particle's state (0x62D830). */
export function gasParticleFrame(particle: { state: number }): number {
    return particle.state;
}

type SpriteFactory = (shpFile: any, palette: any, camera: any, drawOffset: { x: number; y: number }, hasShadow?: boolean) => ShpRenderable;

interface Sprite {
    shp: ShpRenderable;
    root: THREE.Object3D;
    position: WithPosition;
    image: string;
}

/**
 * Draws the gas particles of a GasParticleSystem: one upright, unbatched
 * ShpRenderable per particle, frame = state, Anim palette. Particles are not
 * GameObjects, so RenderableManager never sees them; this scene-level renderable
 * polls the system instead, the way MapRenderable polls the radiation trait.
 *
 * Read-only on sim state (no RNG, no mutation): safe under lockstep.
 *
 * ceiling: polling is O(particles) per frame and every sprite is its own
 * unbatched draw call; batch (ShpBuilder batching + palette list) if cloud counts grow.
 * ceiling: retail gates translucency on the draw's lParam == 2 (0x62CEC0), whose
 * meaning is not read; the translucency is always applied here.
 */
export class GasCloudRenderable {
    private target?: THREE.Object3D;
    private sprites = new Map<GasParticle, Sprite>();
    private warned = new Set<string>();
    private draws = 0;

    constructor(
        private system: GasParticleSystem,
        private tiles: { getByMapCoords(x: number, y: number): { z: number } | undefined },
        private imageFinder: { find(artName: string, useTheaterExtension: boolean): any },
        private theater: { getPalette(type: PaletteType): any },
        private camera: any,
        private createSprite: SpriteFactory = ShpRenderable.factory,
    ) { }

    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }

    create3DObject(): void {
        if (!this.target) {
            this.target = new THREE.Object3D();
            this.target.name = 'gas_clouds';
            this.target.matrixAutoUpdate = false;
        }
    }

    update(_deltaTime?: number): void {
        this.create3DObject();
        const live = new Set<GasParticle>(this.system.particles);
        for (const [particle, sprite] of this.sprites) {
            if (!live.has(particle)) {
                this.removeSprite(particle, sprite);
            }
        }
        for (const particle of live) {
            let sprite = this.sprites.get(particle);
            const frame = gasParticleFrame(particle);
            if (sprite && frame >= sprite.shp.frameCount) {
                this.warnOnce(sprite.image, `frame ${frame} is past the ${sprite.shp.frameCount} frames of "${sprite.image}"`);
                this.removeSprite(particle, sprite);
                continue;
            }
            if (!sprite) {
                sprite = this.createParticleSprite(particle);
                if (!sprite) {
                    continue;
                }
            }
            sprite.shp.setFrame(frame);
            this.place(particle, sprite);
        }
    }

    private createParticleSprite(particle: GasParticle): Sprite | undefined {
        const image = particle.type.image;
        let shpFile: any;
        try {
            shpFile = this.imageFinder.find(image, false);
        }
        catch (error) {
            if (error instanceof MissingImageError) {
                this.warnOnce(image, error.message);
                return undefined;
            }
            throw error;
        }
        const frame = gasParticleFrame(particle);
        if (frame >= shpFile.numImages) {
            this.warnOnce(image, `frame ${frame} is past the ${shpFile.numImages} frames of "${image}"`);
            return undefined;
        }
        const { spriteOffset, anchorPointWorld } = new MapSpriteTranslation(1, 1).compute();
        const shp = this.createSprite(shpFile, this.theater.getPalette(PaletteType.Anim), this.camera, { x: spriteOffset.x, y: spriteOffset.y }, false);
        shp.setFlat(false);
        shp.setExtraLight(new THREE.Vector3(0, 0, 0));
        shp.setBatched(false);
        const opacity = gasParticleOpacity(particle.type.translucency);
        if (opacity < 1) {
            shp.setForceTransparent(true);
        }
        shp.create3DObject();
        if (opacity < 1) {
            shp.setOpacity(opacity);
        }
        const mesh = shp.getShapeMesh() ?? shp.get3DObject();
        if (mesh) {
            const previous = mesh.onAfterRender;
            mesh.onAfterRender = (...args: any[]) => {
                this.draws++;
                (previous as any).apply(mesh, args);
            };
        }
        const container = new THREE.Object3D();
        container.matrixAutoUpdate = false;
        const shpObject = shp.get3DObject();
        if (shpObject) {
            container.add(shpObject);
        }
        container.position.x = anchorPointWorld.x;
        container.position.z = anchorPointWorld.y;
        MathUtils.translateTowardsCamera(container, this.camera, -Z_ADJUST * Coords.ISO_WORLD_SCALE);
        container.updateMatrix();
        const root = new THREE.Object3D();
        root.name = 'gas_particle_' + particle.id;
        root.matrixAutoUpdate = false;
        root.add(container);
        const position = new WithPosition();
        position.matrixUpdate = true;
        position.applyTo({ get3DObject: () => root });
        this.target!.add(root);
        const sprite = { shp, root, position, image };
        this.sprites.set(particle, sprite);
        return sprite;
    }

    private place(particle: GasParticle, sprite: Sprite): void {
        const tile = this.tiles.getByMapCoords(
            Math.floor(particle.location.x / Coords.LEPTONS_PER_TILE),
            Math.floor(particle.location.y / Coords.LEPTONS_PER_TILE),
        );
        sprite.position.setPosition(particle.location.x, Coords.tileHeightToWorld(tile?.z ?? 0), particle.location.y);
    }

    private removeSprite(particle: GasParticle, sprite: Sprite): void {
        this.target?.remove(sprite.root);
        sprite.shp.dispose();
        this.sprites.delete(particle);
    }

    private warnOnce(image: string, message: string): void {
        if (!this.warned.has(image)) {
            this.warned.add(image);
            console.warn(`GasCloudRenderable "${image}": ${message}`);
        }
    }

    debugSnapshot(): { particles: number; sprites: number; visible: number; frames: { state: number; frame: number }[]; draws: number } {
        const frames: { state: number; frame: number }[] = [];
        let visible = 0;
        for (const [particle, sprite] of this.sprites) {
            const mesh = sprite.shp.get3DObject();
            if (mesh?.visible !== false && sprite.root.visible) {
                visible++;
            }
            frames.push({ state: particle.state, frame: sprite.shp.getFrame() });
        }
        return { particles: this.system.particles.length, sprites: this.sprites.size, visible, frames, draws: this.draws };
    }

    dispose(): void {
        for (const [particle, sprite] of [...this.sprites]) {
            this.removeSprite(particle, sprite);
        }
    }
}
