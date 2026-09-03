import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { MindControlLinkPlugin } from '@/engine/renderable/entity/plugin/MindControlLinkPlugin';

// Task yr-mind-control-link-visible. Retail TacticalMap::Render @0x6D479F runs
// CaptureManagerClass::DrawLinks @0x472160 twice per live techno - once on its
// own CaptureManager (TechnoClass+0x2BC) and once on the manager of whoever
// controls it (MindControlledBy +0x2C0 -> +0x2BC) - and DrawLinks gates every
// node on `Owner->IsSelected || node->Unit->IsSelected || node timer`. So the
// link is visible from either end of the link, not only from the controller.

function fakeScene() {
    const objects = new Set<any>();
    return {
        objects,
        add: (fx: any) => objects.add(fx),
        remove: (fx: any) => objects.delete(fx),
    };
}

function scenario() {
    const scene = fakeScene();
    // Mirrors RenderableManager.addEffect: the container is what removeAndDispose
    // takes the effect back out of, so scene.objects is the live link count.
    const renderableManager = { addEffect: (fx: any) => { fx.setContainer(scene); scene.add(fx); } };
    const owner = { name: 'yuri', color: { asHex: () => 0x8000ff } };
    const at = (x: number) => ({ position: { worldPosition: new THREE.Vector3(x, 0, 0) } });
    const victim1: any = { name: 'v1', ...at(100) };
    const victim2: any = { name: 'v2', ...at(200) };
    const controller: any = {
        name: 'YURI', owner, isDestroyed: false, isCrashing: false,
        mindControllerTrait: { getTargets: () => [victim1, victim2] },
        ...at(0),
    };
    const selected = new Set<any>();
    const unitSelection = { isSelected: (obj: any) => selected.has(obj) };
    let sharedIntel = true;
    const alliances = { haveSharedIntel: () => sharedIntel };
    const viewer = { value: { name: 'viewer' } };
    const plugin = new MindControlLinkPlugin(controller, unitSelection, alliances, viewer);
    plugin.onCreate(renderableManager);
    return {
        plugin, controller, victim1, victim2, selected, scene,
        setIntel: (v: boolean) => { sharedIntel = v; },
        linkCount: () => scene.objects.size,
    };
}

describe('mind control link visibility (retail DrawLinks per-node gate)', () => {
    test('AC-1: nothing selected draws no link', () => {
        const s = scenario();
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
    });

    test('AC-2: the selected controller draws a link to every victim', () => {
        const s = scenario();
        s.selected.add(s.controller);
        s.plugin.update();
        expect(s.linkCount()).toBe(2);
    });

    test('AC-3: a selected victim draws the link back to its controller', () => {
        const s = scenario();
        s.selected.add(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(1);
    });

    test('AC-3: only the selected victim gets a link, not its siblings', () => {
        const s = scenario();
        s.selected.add(s.victim2);
        s.plugin.update();
        expect(s.linkCount()).toBe(1);
        s.selected.add(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(2);
    });

    test('AC-4: deselecting the victim drops its link again', () => {
        const s = scenario();
        s.selected.add(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(1);
        s.selected.delete(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
    });

    test('AC-5: no shared intel with the viewer hides the link from either end', () => {
        const s = scenario();
        s.setIntel(false);
        s.selected.add(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
        s.selected.add(s.controller);
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
    });

    test('AC-6: a selected victim of a dead controller draws nothing', () => {
        const s = scenario();
        s.selected.add(s.victim1);
        s.controller.isDestroyed = true;
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
    });

    test('AC-7: an open-topped transport carries its passengers\' links from both ends', () => {
        const scene = fakeScene();
        const renderableManager = { addEffect: (fx: any) => { fx.setContainer(scene); scene.add(fx); } };
        const owner = { color: { asHex: () => 0x8000ff } };
        const at = (x: number) => ({ position: { worldPosition: new THREE.Vector3(x, 0, 0) } });
        const victim: any = { name: 'v', ...at(100) };
        const passenger: any = { mindControllerTrait: { getTargets: () => [victim] } };
        const transport: any = {
            owner, isDestroyed: false, isCrashing: false,
            openToppedTrait: {}, transportTrait: { units: [passenger] }, ...at(0),
        };
        const selected = new Set<any>();
        const plugin = new MindControlLinkPlugin(transport, { isSelected: (o: any) => selected.has(o) }, { haveSharedIntel: () => true }, { value: {} });
        plugin.onCreate(renderableManager);
        plugin.update();
        expect(scene.objects.size).toBe(0);
        selected.add(victim);
        plugin.update();
        expect(scene.objects.size).toBe(1);
        selected.clear();
        selected.add(transport);
        plugin.update();
        expect(scene.objects.size).toBe(1);
    });
});
