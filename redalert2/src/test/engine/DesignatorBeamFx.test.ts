import { test, expect } from "bun:test";
import * as THREE from "three";
import { Coords } from "@/game/Coords";
import { DesignatorBeamFx, beamColor, jitterTarget } from "@/engine/renderable/fx/DesignatorBeamFx";
import { DesignatorBeamPlugin } from "@/engine/renderable/entity/plugin/DesignatorBeamPlugin";

const V = THREE.Vector3;
const pixel = Coords.ISO_WORLD_SCALE * Coords.COS_ISO_CAMERA_BETA;
const camera = new THREE.OrthographicCamera(-400 * pixel, 400 * pixel, 300 * pixel, -300 * pixel);
function draw(end = new V(800, -15, 0)) {
    const fx = new DesignatorBeamFx(camera);
    fx.create3DObject();
    fx.updateEndpoints(new V(), end);
    fx.update(0, 255);
    return fx;
}

test("AC-1 opaque three retail pixels across each quarter", () => {
    for (const [zoom, ratio] of [[1, 1], [1.27, 1], [1.27, 2]]) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
        for (const vertical of [false, true]) {
            const mesh = draw(vertical ? new V(800, 785, 0) : undefined).get3DObject();
            expect(mesh.material.blending).toBe(THREE.NormalBlending);
            expect(mesh.material.opacity).toBe(1);
            expect(mesh.material.vertexColors).toBe(true);
            const coord = (i: number) => {
                const p = new V().fromBufferAttribute(mesh.geometry.attributes.position, i).project(camera);
                return ratio * (vertical ? p.x * 400 : p.y * 300);
            };
            for (let i = 0; i < 48; i += 12) {
                for (const j of [i, i + 2]) {
                    for (const k of [j, j + 4, j + 8]) expect(coord(k + 1) - coord(k)).toBeCloseTo(zoom * ratio);
                    expect(coord(j + 9) - coord(j)).toBeCloseTo(3 * zoom * ratio);
                }
            }
        }
    }
});

test("AC-2 flat quarters with byte-scaled core and flanks", () => {
    const { position, color } = draw().get3DObject().geometry.attributes;
    for (const [i, core] of [255, 191, 127, 64].entries()) {
        const flank = 100 - 25 * i;
        for (let j = 0; j < 12; j++) {
            const index = i * 12 + j;
            expect(position.getX(index)).toBe(200 * (i + Number(j % 4 >= 2)));
            expect(Math.round(color.getX(index) * 255)).toBe(([flank, core, flank][j >> 2] * 255) >> 8);
        }
    }
});

test("AC-3 frame roll including overflow", () => {
    expect([190, 255, 256, 270].map(beamColor)).toEqual([
        [190, 0, 0], [255, 0, 0], [255, 219, 36], [255, 73, 66],
    ]);
    const fx = draw();
    for (const roll of [190, 270]) {
        fx.update(0, roll);
        const c = fx.get3DObject().geometry.attributes.color;
        expect([c.getX(4), c.getY(4), c.getZ(4)].map(x => Math.round(x * 255)))
            .toEqual(beamColor(roll).map(x => x * 255 >> 8));
    }
});

test("AC-5 jitter steps every 128 ms in x and height only", () => {
    const target = new V(1, 2, 3);
    for (let i = 0; i < 100; i++) {
        const p = jitterTarget(target, i * 128);
        expect(jitterTarget(target, i * 128 + 127)).toEqual(p);
        expect(p.x).toBeCloseTo(1 + 15 * Math.sin(0.37 * i));
        expect(p.y).toBeCloseTo(2 + 15 * Math.cos(i));
        expect(p.z).toBe(3);
    }
});

test("AC-6 only above, red four by four without corners", () => {
    for (const y of [-1, 0, 1]) {
        const g = draw(new V(800, y - 15, 0)).get3DObject().geometry;
        expect(g.drawRange.count).toBe(y > 0 ? 90 : 72);
        if (y <= 0) continue;
        const { position, color } = g.attributes;
        for (let i = 48; i < 60; i++) {
            const row = (i - 48) >> 2;
            expect(Math.abs(position.getX(i) - 800) / pixel).toBeCloseTo(row === 1 ? 2 : 1);
            expect((position.getY(i) - y) / pixel).toBeCloseTo([-2, -1, 1, 2][row + Number(i % 4 >= 2)]);
            expect([color.getX(i), color.getY(i), color.getZ(i)]).toEqual([1, 0, 0]);
        }
    }
});

test("AC-1/4 muzzle to centre persists through spent ammo, cleared on teardown", () => {
    for (const reason of ["clear", "death", "unspawn", "remove", "dispose"]) {
        const building = { isBuilding: () => true, position: { worldPosition: new V(800, 4, 0) } };
        let target: typeof building | undefined = building;
        const source = {
            isSpawned: true, isDestroyed: false, position: { worldPosition: new V(1, 2, 3) },
            primaryWeapon: { getFlhOffset: () => new V(4, 5, 6) },
            airstrikeTrait: { getTarget: () => target, isOnMission: () => true },
        };
        const plugin = new DesignatorBeamPlugin(source, camera);
        const beams = new Set<DesignatorBeamFx>();
        plugin.onCreate({ addEffect(fx: DesignatorBeamFx) {
            beams.add(fx);
            fx.setContainer({ remove: item => beams.delete(item) });
            fx.create3DObject();
        } });
        plugin.update();
        const [beam] = beams;
        source.airstrikeTrait.isOnMission = () => false;
        source.position.worldPosition.x++;
        building.position.worldPosition.x++;
        plugin.update();
        expect([...beams]).toEqual([beam]);
        beam.update(0);
        const pos = beam.get3DObject().geometry.attributes.position;
        const middle = (i: number) => new V().fromBufferAttribute(pos, i).lerp(new V().fromBufferAttribute(pos, i + 1), 0.5);
        expect(middle(4).distanceTo(new V(6, 7, 9))).toBeLessThan(0.001);
        expect(middle(42).distanceTo(new V(801, 19, 0))).toBeLessThan(0.001);
        if (reason === "clear") target = undefined;
        if (reason === "death") source.isDestroyed = true;
        if (reason === "unspawn") source.isSpawned = false;
        if (reason === "remove") plugin.onRemove();
        else if (reason === "dispose") plugin.dispose();
        else plugin.update();
        expect(beams.size).toBe(0);
    }
});
