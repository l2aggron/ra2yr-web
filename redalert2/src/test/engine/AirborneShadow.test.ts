import { expect, mock, test } from "bun:test";
import * as THREE from "three";
import { Coords } from "@/game/Coords";
import { ObjectArt } from "@/game/art/ObjectArt";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";

const texture = new THREE.Texture();
mock.module("@/engine/gfx/TextureUtils", () => ({
    TextureUtils: { textureFromPalettes: () => texture, textureFromPalette: () => texture },
}));
const { VxlBuilderFactory } = await import("@/engine/renderable/builder/VxlBuilderFactory");
const { AirborneShadow } = await import("@/engine/renderable/entity/unit/AirborneShadow");

const sections = ["prop", "tail", "body"].map(name => ({
    name, geometry: new THREE.BoxGeometry(), transfMatrix: new THREE.Matrix4(),
    scaleHvaMatrix: (m: THREE.Matrix4) => m.clone(),
}));
function stage(batch: boolean, aircraft = false, consideredAircraft = true, noShadow = false) {
    const root = new THREE.Group();
    root.position.set(35, 700, 22);
    const palette = { hash: 1 } as any;
    const factory = new VxlBuilderFactory({ get: (s: typeof sections[number]) => s.geometry } as any, batch, new THREE.Camera());
    const matrices = [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(0, 0, 10)];
    const hva = { sections: sections.map(() => ({ matrices, getMatrix: (i: number) => matrices[i] })) };
    const body = factory.create({ sections } as any, hva as any, [palette], palette) as import("@/engine/renderable/builder/VxlBatchedBuilder").VxlBatchedBuilder | import("@/engine/renderable/builder/VxlNonBatchedBuilder").VxlNonBatchedBuilder;
    root.add(body.build());
    const art = Object.create(ObjectArt.prototype);
    art.art = { getNumber: (key: string, def: number) => key === "ShadowIndex" && consideredAircraft ? 2 : def };
    const unit = { rules: { consideredAircraft, noShadow }, art, zone: ZoneType.Air,
        tile: { rx: 1, ry: 2, z: 1 }, isSpawned: true, isCrashing: false, isDestroyed: false };
    const shadow = new AirborneShadow(unit, aircraft, body, sections, [body]);
    let deck = false;
    function update(yaw = 0, submerged = false) {
        shadow.update(root, root.position.y, yaw, { getBridgeOnTile: () => deck ? { tileElevation: 4 } : undefined }, submerged);
        root.updateMatrixWorld(true);
        const casters: THREE.Mesh[] = [];
        root.traverseVisible(o => { if (o.castShadow) casters.push(o as THREE.Mesh); });
        return casters;
    }
    return { root, unit, body, shadow, update, bridge: () => { deck = true; } };
}

for (const batch of [false, true]) {
    test(`AC-1 follows ground, cliff, deck and facing (batch=${batch})`, () => {
        const s = stage(batch);
        function check(x: number, level: number, z: number) {
            const p = s.update()[0].getWorldPosition(new THREE.Vector3());
            expect([p.x, p.z]).toEqual([x, z]);
            expect(p.y).toBeCloseTo(Coords.tileHeightToWorld(level), 8);
        }
        check(35, 1, 22);
        s.unit.tile.z = 3;
        s.root.position.set(70, 1100, 55);
        check(70, 3, 55);
        s.bridge();
        check(70, 7, 55);
        const before = s.update()[0].matrixWorld.clone();
        expect(s.update(90)[0].matrixWorld.equals(before)).toBe(false);
    });
    test(`AC-2 SCHP section two and aircraft default zero hold frame zero (batch=${batch})`, () => {
        for (const considered of [true, false]) {
            const s = stage(batch, !considered, considered);
            expect(s.update()[0].geometry).toBe(sections[considered ? 2 : 0].geometry);
            s.body.applyHvaFrame(1);
            expect(s.update()[0].getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(Coords.tileHeightToWorld(1));
        }
    });
    test(`AC-3 landed SCHP and AircraftType are half size, tank stays full (batch=${batch})`, () => {
        for (const [aircraft, considered] of [[false, true], [true, false], [false, false]]) {
            const s = stage(batch, aircraft, considered);
            s.unit.zone = ZoneType.Ground;
            s.root.position.y = Coords.tileHeightToWorld(1);
            const casters = s.update();
            expect(casters[0].getWorldScale(new THREE.Vector3()).x).toBeCloseTo(Coords.ISO_WORLD_SCALE * (aircraft || considered ? 0.5 : 1));
            if (!aircraft && !considered) expect(casters).toHaveLength(3);
        }
    });
    test(`AC-4 one invisible caster with shared material (batch=${batch})`, () => {
        const s = stage(batch);
        const casters = s.update();
        expect(casters).toHaveLength(1);
        const caster = casters[0];
        expect(caster.material).toMatchObject({ colorWrite: false, depthWrite: false });
        expect(!!(caster as any).isBatchedMesh).toBe(batch);
        expect(stage(batch).update()[0].material).toBe(caster.material);
        s.shadow.dispose();
        expect(s.root.getObjectById(caster.id)).toBeUndefined();
    });
    test(`AC-1 special states retain the original shadow path (batch=${batch})`, () => {
        const s = stage(batch);
        expect(s.update()).toHaveLength(1);
        expect(s.update(0, true)).toHaveLength(0);
        s.unit.isCrashing = true;
        expect(s.update()).toHaveLength(3);
        s.unit.isCrashing = false;
        Object.assign(s.unit, { cloakableTrait: { isCloaked: () => true } });
        expect(s.update()).toHaveLength(3);
        Object.assign(s.unit, { cloakableTrait: undefined, limboData: {} });
        expect(s.update()).toHaveLength(3);
        Object.assign(s.unit, { limboData: undefined });
        expect(s.update()).toHaveLength(1);
    });
    test(`AC-5 NoShadow suppresses every section (batch=${batch})`, () => {
        expect(stage(batch, false, true, true).update()).toHaveLength(0);
    });
}
