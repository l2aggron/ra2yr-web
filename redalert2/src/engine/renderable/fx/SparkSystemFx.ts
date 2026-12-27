import * as THREE from 'three';
import { Coords } from '@/game/Coords';
import { Prng } from '@/game/Prng';
import type { GameMap } from '@/game/GameMap';
import type { Rules } from '@/game/rules/Rules';
import { deckElevationOnTile } from '@/game/map/bridgeLevel';
import { isWallObject } from '@/game/map/TileOccupation';
import { rampHeightAt } from '@/game/theater/rampHeights';
import { firerAnimBucket, type BridgeFirer } from '@/engine/renderable/entity/unit/bridgeRenderOrder';
import { SparkSystem } from './sparkSystem';

const scale = Coords.ISO_WORLD_SCALE * Coords.COS_ISO_CAMERA_BETA;
const pull = 50 * scale / Math.tan(Coords.ISO_CAMERA_ALPHA);
// In the opaque list after the bodies and shadows of the source's bucket and before the high-bridge
// deck (1), which tests no depth: the deck covers the sparks of a unit under it. The points write
// depth, so that a body or a deck shadow that comes later behind a spark leaves it alone.
const SPARK_SLOT_OFFSET = 0.8;
// 0x480510 with -1: overlays 2, 26 and 243. Sandbags and fences let a spark through.
const SOLID_WALLS = new Set(['GAWALL', 'NAWALL', 'GAFWLL']);
const warned = new Set<string>();
const attached = new WeakMap<object, SparkSystemFx>();

export interface SparkGame {
    currentTick: number;
    rules: Pick<Rules, 'getParticleSystem' | 'getParticle' | 'combatDamage'> & { audioVisual: { gravity: number } };
    map: Pick<GameMap, 'tiles' | 'tileOccupation'>;
}

/**
 * `source` is the unit that the sparks belong to: it decides their order against a bridge deck.
 * `firer` is set for a weapon only.
 */
export function createSpark(game: SparkGame, name: string, pos: THREE.Vector3, source?: BridgeFirer, firer?: object) {
    // TechnoClass+0x308. A shot can arrive before the previous system's last render.
    const previous = firer && attached.get(firer);
    if (previous) {
        previous.update();
        if (attached.has(firer!)) return;
    }
    let system, particle;
    try {
        system = game.rules.getParticleSystem(name);
        particle = game.rules.getParticle(system.holdsWhat);
        if (!particle.colorList.length) throw new Error('Empty ColorList for ' + system.holdsWhat);
    } catch (error) {
        if (!warned.has(name)) {
            warned.add(name);
            console.warn('[spark] Cannot draw ' + name, error);
        }
        return;
    }
    const origin = { x: pos.x, y: pos.z, z: Math.round(Coords.worldToTileHeight(pos.y) * 104) };
    const tile = (x: number, y: number) => game.map.tiles.getByMapCoords(
        Math.floor(x / Coords.LEPTONS_PER_TILE), Math.floor(y / Coords.LEPTONS_PER_TILE));
    // An independent stream per system keeps rendering out of the simulation RNG.
    const rng = new Prng(game.currentTick ^ Math.imul(pos.x, 65537) ^ Math.imul(pos.z, 31));
    const model = new SparkSystem(system, particle, origin, game.rules.audioVisual.gravity,
        () => rng.generateRandom(), (x, y) => {
            const cell = tile(x, y);
            if (!cell) return Infinity;
            const ramp = cell.rampType ? rampHeightAt(x / Coords.LEPTONS_PER_TILE - cell.rx,
                y / Coords.LEPTONS_PER_TILE - cell.ry, cell.rampType) : 0;
            return Math.round((cell.z + ramp) * 104);
        },
        // ceiling: an open gate stops a spark here; retail lets it through (0x62C6E0, frame 8 and up).
        (x, y) => game.map.tileOccupation.getObjectsOnTile(tile(x, y)!)
            .some(obj => isWallObject(obj) ? SOLID_WALLS.has(obj.name) : obj.isBuilding()),
        (x, y) => {
            const cell = tile(x, y);
            return !!cell && deckElevationOnTile(game.map.tileOccupation, cell) !== undefined;
        });
    const fx: SparkSystemFx = new SparkSystemFx(model, pos, () => game.currentTick, () => {
        if (firer && attached.get(firer) === fx) attached.delete(firer);
    });
    fx.get3DObject().renderOrder = (source ? firerAnimBucket(source, game.map) : 0) + SPARK_SLOT_OFFSET;
    if (firer) attached.set(firer, fx);
    return fx;
}

export class SparkSystemFx {
    private container?: { remove(fx: SparkSystemFx): void };
    private readonly start: number;
    private readonly geometry = new THREE.BufferGeometry();
    private readonly points = new THREE.Points(this.geometry, new THREE.ShaderMaterial({
        vertexColors: true, toneMapped: false, depthTest: true,
        uniforms: { pixel: { value: 1 }, screen: { value: new THREE.Vector4(0, 0, 1, 1) } },
        vertexShader: `
            uniform float pixel;
            uniform vec4 screen;
            varying vec3 rgb;
            void main() {
                rgb = color;
                vec4 p = modelViewMatrix * vec4(position, 1.);
                p.z += ${pull};
                gl_Position = projectionMatrix * p;
                // Whole device pixels: an antialiased point between two pixels would come out dimmed.
                vec2 half_ = screen.zw * .5;
                vec2 corner = floor((gl_Position.xy / gl_Position.w + 1.) * half_ - pixel * .5 + .5);
                gl_Position.xy = ((corner + pixel * .5) / half_ - 1.) * gl_Position.w;
                gl_PointSize = pixel;
            }`,
        fragmentShader: 'varying vec3 rgb; void main() { gl_FragColor = vec4(rgb, 1.); }',
    }));
    // Both shaders write raw channels, without tonemapping or colorspace chunks.
    private readonly light = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.ShaderMaterial({
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
        blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
        uniforms: { radius: { value: 0 } },
        vertexShader: `
            uniform float radius;
            varying vec2 offset;
            void main() {
                vec4 p = modelViewMatrix * vec4(0., 0., 0., 1.);
                p.xy += position.xy * radius * ${scale};
                offset = position.xy * vec2(1., 2.) * radius;
                gl_Position = projectionMatrix * p;
            }`,
        fragmentShader: `
            uniform float radius;
            varying vec2 offset;
            void main() {
                float inset = radius - length(offset);
                if (inset < 0.) discard;
                float v = min(255., 12. + 4. * floor(inset * .5));
                gl_FragColor = vec4(vec3(v / 256.), 0.);
            }`,
    }));

    constructor(private readonly model: SparkSystem, centre: THREE.Vector3,
        private readonly tick: () => number, private readonly release?: () => void) {
        this.start = tick();
        this.points.name = 'fx_spark';
        this.points.position.copy(centre);
        this.points.frustumCulled = false;
        this.points.onBeforeRender = (renderer, _scene, camera) => {
            const { pixel, screen } = this.points.material.uniforms;
            pixel.value = Math.max(1, Math.round((camera as THREE.OrthographicCamera).zoom * renderer.getPixelRatio()));
            renderer.getCurrentViewport(screen.value);
        };
        this.light.name = 'fx_spark_light';
        this.light.frustumCulled = false;
        this.light.renderOrder = Number.MAX_SAFE_INTEGER;
        this.light.visible = false;
        this.points.add(this.light);
        this.allocate(1);
        this.geometry.setDrawRange(0, 0);
    }

    private allocate(count: number) {
        for (const name of ['position', 'color']) {
            this.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * count), 3));
        }
    }

    setContainer(container: { remove(fx: SparkSystemFx): void }) { this.container = container; }
    get3DObject() { return this.points; }
    create3DObject() { this.points.visible = true; }
    get visible() { return this.points.visible; }
    set visible(value: boolean) { this.points.visible = value; }

    update() {
        const m = this.model;
        const elapsed = this.tick() - this.start;
        if (elapsed <= m.age) return;
        while (m.age < elapsed && !m.done) m.step();
        if (m.done) {
            this.container?.remove(this);
            this.dispose();
            return;
        }
        const count = m.particles.length;
        if (count > this.geometry.getAttribute('position').count) {
            this.geometry.dispose();
            this.allocate(count * 2);
        }
        const position = this.geometry.getAttribute('position');
        const color = this.geometry.getAttribute('color');
        const centre = this.points.position;
        m.particles.forEach((p, i) => {
            position.setXYZ(i, p.x - centre.x, Coords.tileHeightToWorld(p.z / 104) - centre.y, p.y - centre.z);
            color.setXYZ(i, p.color[0] / 255, p.color[1] / 255, p.color[2] / 255);
        });
        this.geometry.setDrawRange(0, count);
        position.needsUpdate = color.needsUpdate = true;
        this.points.userData.age = m.age;
        this.light.visible = m.light > 0;
        this.light.material.uniforms.radius.value = 2 * m.light + 1;
    }

    dispose() {
        this.release?.();
        this.geometry.dispose();
        this.points.material.dispose();
        this.light.geometry.dispose();
        this.light.material.dispose();
    }
}
