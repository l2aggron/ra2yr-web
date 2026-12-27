import { expect, mock, test } from "bun:test";
import * as THREE from "three";
import { Coords } from "@/game/Coords";
import { ObjectArt } from "@/game/art/ObjectArt";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";

import { CloakState } from "@/game/gameobject/trait/CloakableTrait";

const texture = new THREE.Texture();
mock.module("@/engine/gfx/TextureUtils", () => ({
    TextureUtils: { textureFromPalettes: () => texture, textureFromPalette: () => texture },
}));
const { VxlBuilderFactory } = await import("@/engine/renderable/builder/VxlBuilderFactory");
const { AirborneShadow } = await import("@/engine/renderable/entity/unit/AirborneShadow");

const { Vehicle } = await import("@/engine/renderable/entity/Vehicle");
const { Aircraft } = await import("@/engine/renderable/entity/Aircraft");
const sections = ["prop", "tail", "body"].map(name => ({
    name, geometry: new THREE.BoxGeometry(), transfMatrix: new THREE.Matrix4(),
    scaleHvaMatrix: (m: THREE.Matrix4) => m.clone(),
}));
function stage(batch: boolean, aircraft = false, consideredAircraft = true, noShadow = false) {
    const root = new THREE.Group();
    root.position.set(35, 700, 22);
    const palette = { hash: 1 } as any;
    const factory = new VxlBuilderFactory({ get: (s: typeof sections[number]) => s.geometry } as any, batch, new THREE.Camera(), new THREE.Texture());
    const matrices = [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(0, 0, 10)];
    const hva = { sections: sections.map(() => ({ matrices, getMatrix: (i: number) => matrices[i] })) };
    const body = factory.create({ sections } as any, hva as any, [palette], palette) as import("@/engine/renderable/builder/VxlBatchedBuilder").VxlBatchedBuilder | import("@/engine/renderable/builder/VxlNonBatchedBuilder").VxlNonBatchedBuilder;
    root.add(body.build());
    const art = Object.create(ObjectArt.prototype);
    art.art = { getNumber: (key: string, def: number) => key === "ShadowIndex" && consideredAircraft ? 2 : def };
    const unit = { rules: { consideredAircraft, noShadow }, art, zone: ZoneType.Air,
        tile: { rx: 1, ry: 2, z: 1, rampType: 0 }, isSpawned: true, isCrashing: false, isDestroyed: false };
    const shadow = new AirborneShadow(unit, aircraft, body, sections, [body]);
    let deck = false;
    function update(yaw = 0, suppressed = false) {
        shadow.update(root, root.position, yaw, { getBridgeOnTile: () => deck ? { tileElevation: 4 } : undefined }, suppressed);
        root.updateMatrixWorld(true);
        const casters: THREE.Mesh[] = [];
        root.traverseVisible(o => { if (o.castShadow) casters.push(o as THREE.Mesh); });
        return casters;
    }
    return { factory, palette, root, unit, body, shadow, update, bridge: () => { deck = true; } };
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
        const wrap = new THREE.Group();
        s.root.add(wrap);
        const body = s.body.getSection("body")!;
        wrap.add(body.parent!.parent!);
        wrap.rotation.y = Math.PI / 2;
        const yaw = s.update(90)[0].getWorldQuaternion(new THREE.Quaternion());
        expect(yaw.angleTo(body.getWorldQuaternion(new THREE.Quaternion()))).toBeCloseTo(0);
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
    test("AC-8 ramp height and tilt except on deck, batch=" + batch, () => {
        for (const considered of [true, false]) {
            const s = stage(batch, false, considered);
            s.unit.tile.rampType = 1;
            s.root.position.set(320, 900, 640);
            const caster = s.update(45)[0];
            expect(caster.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(Coords.tileHeightToWorld(1.25));
            const expected = new THREE.Object3D();
            expected.rotation.set(THREE.MathUtils.degToRad(25), -Math.PI / 2, 0, "YXZ");
            expected.rotateY(3 * Math.PI / 4);
            expect(caster.quaternion.angleTo(expected.quaternion)).toBeCloseTo(0);
            s.bridge();
            expect(s.update()[0].getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(Coords.tileHeightToWorld(5));
            expect(caster.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0);
        }
    });
    test("AC-9 crash keeps the projected section until destruction, batch=" + batch, () => {
        const s = stage(batch);
        const caster = s.update()[0];
        s.unit.isCrashing = true;
        expect(s.update().map(m => m.id)).toEqual([caster.id]);
        s.unit.isDestroyed = true;
        expect(s.update()).toHaveLength(0);
    });
    test("AC-11 cloak transitions suppress both shadows, batch=" + batch, () => {
        const s = stage(batch);
        let state = CloakState.Uncloaked;
        Object.assign(s.unit, { cloakableTrait: {
            getCloakState: () => state, isCloaked: () => state === CloakState.Cloaked,
        } });
        expect(s.update()).toHaveLength(1);
        for (state of [CloakState.Cloaking, CloakState.Cloaked, CloakState.Uncloaking])
            expect(s.update()).toHaveLength(0);
        state = CloakState.Uncloaked;
        expect(s.update()).toHaveLength(1);
    });
    test(`AC-1 special states retain the original shadow path (batch=${batch})`, () => {
        const s = stage(batch);
        expect(s.update()).toHaveLength(1);
        expect(s.update(0, true)).toHaveLength(0);
        Object.assign(s.unit, { limboData: {} });
        expect(s.update()).toHaveLength(3);
        Object.assign(s.unit, { limboData: undefined });
        expect(s.update()).toHaveLength(1);
    });
    test(`AC-5 NoShadow suppresses every section (batch=${batch})`, () => {
        expect(stage(batch, false, true, true).update()).toHaveLength(0);
    });
    test("AC-10 Vehicle switches SCHP section 2 to SCHD section 0 and back, batch=" + batch, () => {
        const s = stage(batch);
        const alternate = sections.map(section => ({ ...section, geometry: new THREE.BoxGeometry() }));
        let deployed = false;
        const vehicle = Object.assign(Object.create(Vehicle.prototype), {
            gameObject: Object.assign(s.unit, { zone: ZoneType.Ground, deployerTrait: { isDeployed: () => deployed } }),
            objectRules: { isSimpleDeployer: true, unloadingClass: "SCHD" },
            objectArt: { imageName: "SCHP", isVoxel: true, noHva: true },
            rules: { hasObject: () => true, getObject: () => ({ imageName: "SCHD" }) },
            art: { getObject: () => ({ shadowIndex: 0 }) },
            voxels: new Map([["schp.vxl", { sections }], ["schd.vxl", { sections: alternate }]]),
            vxlBuilders: [], vxlBuilderFactory: s.factory, paletteRemaps: [s.palette], palette: s.palette,
        });
        const root = vehicle.createMainObject();
        for (deployed of [false, true, false]) {
            vehicle.updateBodyVxl();
            vehicle.airborneShadow.update(root, root.position, 0);
            const casters: THREE.Mesh[] = [];
            root.traverseVisible((o: THREE.Mesh) => { if (o.castShadow) casters.push(o); });
            expect(casters).toHaveLength(1);
            expect(casters[0].geometry).toBe(deployed ? alternate[0].geometry : sections[2].geometry);
        }
    });
    test("AC-1 AC-4 AC-5 AC-7 a ship keeps its shadow on water, loses it while cloaking, and drops one when lifted, batch=" + batch, () => {
        const s = stage(batch, false, false);
        const ship = Object.assign(Object.create(Vehicle.prototype), {
            gameObject: s.unit, objectRules: { naval: true }, objectArt: { imageName: "DEST", isVoxel: true, noHva: true },
            voxels: new Map([["dest.vxl", { sections }]]),
            vxlBuilders: [], vxlBuilderFactory: s.factory, paletteRemaps: [s.palette], palette: s.palette,
        });
        const root = ship.createMainObject();
        for (const [zone, cloaking, count] of [[ZoneType.Water, false, 3], [ZoneType.Water, true, 0], [ZoneType.Air, false, 1], [ZoneType.Water, false, 3]] as const) {
            s.unit.zone = zone;
            Object.assign(s.unit, { cloakableTrait: { getCloakState: () => cloaking ? CloakState.Cloaking : CloakState.Uncloaked } });
            ship.airborneShadow?.update(root, root.position, 0);
            let casters = 0;
            root.traverseVisible((o: THREE.Mesh) => { if (o.castShadow) casters++; });
            expect(casters).toBe(count);
        }
    });
    test("SPEC-SHDW-27 a sinking ship draws no shadow, a floating or a burning one does, batch=" + batch, () => {
        const s = stage(batch, false, false);
        const unit: any = Object.assign(s.unit, { zone: ZoneType.Water, isSinker: true, direction: 0 });
        const ship = Object.assign(Object.create(Vehicle.prototype), {
            gameObject: unit, objectRules: { naval: true }, objectArt: { imageName: "DEST", isVoxel: true, noHva: true },
            voxels: new Map([["dest.vxl", { sections }]]), getPosition: () => new THREE.Vector3(),
            vxlBuilders: [], vxlBuilderFactory: s.factory, paletteRemaps: [s.palette], palette: s.palette,
        });
        const root = ship.posObj = ship.createMainObject();
        for (const [destroyed, sinker, count] of [[false, true, 3], [true, true, 0], [true, false, 3]] as const) {
            unit.isDestroyed = destroyed;
            unit.isSinker = sinker;
            ship.updateAirborneShadow();
            let casters = 0;
            root.traverseVisible((o: THREE.Mesh) => { if (o.castShadow) casters++; });
            expect(casters).toBe(count);
        }
    });
    test("AC-1 Aircraft updates the caster after changing altitude and terrain, batch=" + batch, () => {
        const s = stage(batch, true, false);
        const unit = Object.assign(s.unit, { owner: {}, warpedOutTrait: { isActive: () => false }, yaw: 0, pitch: 0, roll: 0 });
        unit.art = { imageName: "ORCA", shadowIndex: 0 };
        const plane = new Aircraft(unit as any, { colors: new Map([[0, {}]]), audioVisual: { extraAircraftLight: 0 } } as any,
            new Map([["orca.vxl", { sections }]]), new Map(), { ...s.palette, clone() { return this; }, remap() { return this; } },
            { compute: () => new THREE.Vector3() } as any, { value: false }, {}, {}, s.factory as any, batch);
        plane.create3DObject();
        plane.setPosition({ x: 0, y: 1200, z: 0 });
        unit.tile.z = 4;
        plane.update(16);
        const caster = plane.get3DObject()!.getObjectByName("airborne_shadow")!;
        expect(caster.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(Coords.tileHeightToWorld(4));
        plane.dispose();
    });
}
