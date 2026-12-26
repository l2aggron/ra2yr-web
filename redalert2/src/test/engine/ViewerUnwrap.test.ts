import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { BombClock, TntFxPlugin } from '@/engine/renderable/entity/plugin/TntFxPlugin';
import { PipOverlay } from '@/engine/renderable/entity/PipOverlay';
import { unbox } from '@/util/BoxedVar';

const makePlayer = (isObserver = false): any => ({ isObserver, getOwnedObjects: () => [] });
const alliances: any = {
    areAllied: () => false,
    haveSharedIntel: (a: any, b: any) => a.isObserver || b.isObserver || a === b,
};

describe('unbox', () => {
    test('reads bare, boxed and undefined', () => {
        const p = makePlayer();
        expect(unbox(p)).toBe(p);
        expect(unbox({ value: p })).toBe(p);
        expect(unbox({ value: undefined })).toBeUndefined();
        expect(unbox(undefined)).toBeUndefined();
    });
});

function bombAnimsMade(viewer: any, chargeOwner: any): number {
    let made = 0;
    const trait = {
        hasCharge: () => true,
        getTicksLeft: () => 5,
        getInitialTicks: () => 10,
        getChargeOwner: () => chargeOwner,
    };
    const gameObject: any = { isDestroyed: false, isCrashing: false, rules: {}, tntChargeTrait: trait };
    const imageFinder = { findByObjectArt: () => ({ numImages: 4 }) };
    const art = { getObject: () => ({}) };
    const anim = { setRenderOrder() {}, create3DObject() {}, getAnimProps: () => ({ rate: 1 }), get3DObject: () => new THREE.Object3D() };
    const renderable = { get3DObject: () => new THREE.Object3D() };
    const plugin = new TntFxPlugin(gameObject, trait, 1, renderable, imageFinder, art, new BombClock(undefined),
        viewer, { playEffect() {} }, () => { made++; return anim; });
    plugin.onCreate();
    plugin.update(0);
    return made;
}

describe('TntFxPlugin viewer', () => {
    test('AC-11 no BOMBCURS for a bare viewer without ownership or a detector', () => {
        expect(bombAnimsMade(makePlayer(), makePlayer())).toBe(0);
    });
    test('AC-11 BOMBCURS for the charge owner and for an observer, bare and boxed', () => {
        const owner = makePlayer();
        expect(bombAnimsMade(owner, owner)).toBe(1);
        expect(bombAnimsMade({ value: owner }, owner)).toBe(1);
        expect(bombAnimsMade(makePlayer(true), makePlayer())).toBe(1);
        expect(bombAnimsMade({ value: makePlayer(true) }, makePlayer())).toBe(1);
    });
});

describe('PipOverlay viewer', () => {
    test('AC-12 an enemy object is opaque to a bare local Player', () => {
        const overlay: any = Object.create(PipOverlay.prototype);
        overlay.gameObject = { owner: makePlayer() };
        overlay.alliances = alliances;
        overlay.viewer = makePlayer();
        expect(overlay.objectIsOpaqueToViewer()).toBe(true);
        overlay.viewer = { value: overlay.viewer };
        expect(overlay.objectIsOpaqueToViewer()).toBe(true);
    });
    test('AC-12 control: an own object is transparent to the local Player, bare and boxed', () => {
        const viewer = makePlayer();
        const overlay: any = Object.create(PipOverlay.prototype);
        overlay.gameObject = { owner: viewer };
        overlay.alliances = alliances;
        overlay.viewer = viewer;
        expect(overlay.objectIsOpaqueToViewer()).toBe(false);
        overlay.viewer = { value: viewer };
        expect(overlay.objectIsOpaqueToViewer()).toBe(false);
    });
});
