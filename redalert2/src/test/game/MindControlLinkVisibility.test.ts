import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { MindControlLinkPlugin } from '@/engine/renderable/entity/plugin/MindControlLinkPlugin';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

// Task yr-mind-control-link-retail. Retail TacticalMap::Render @0x6D479F runs
// CaptureManagerClass::DrawLinks @0x472160 twice per live techno - once on its
// own CaptureManager (TechnoClass+0x2BC) and once on the manager of whoever
// controls it (MindControlledBy +0x2C0 -> +0x2BC) - and DrawLinks gates every
// node on `Owner->IsSelected || node->Unit->IsSelected || node LinkDrawTimer`.
// There is no owner, viewer, shroud or intel test on that path, the line leaves
// the controller at AlternateFLH[node % 5] and ends at the victim's coords
// raised by LeptonMindControlOffset (TechnoTypeClass+0x3DC; not the ring key), and it is painted in the CONTROLLER's house
// colour (Owner->Owner, HouseClass+0x56F9).

// artmd.ini [MIND] - "scatter the mind control lines".
const MIND_ALTERNATE_FLH = [
    [0, 25, 90],
    [0, -25, 90],
    [-50, 25, 90],
    [-50, -25, 90],
    [-25, 0, 90],
];

function fakeScene() {
    const objects = new Set<any>();
    return {
        objects,
        add: (fx: any) => objects.add(fx),
        remove: (fx: any) => objects.delete(fx),
    };
}

function fakeArt(flhTable: number[][] = []) {
    return {
        getAlternateFlh: (index: number) => {
            const [forward, lateral, vertical] = flhTable[index] ?? [0, 0, 0];
            return { forward, lateral, vertical };
        },
    };
}

function scenario(options: { flhTable?: number[][] } = {}) {
    const scene = fakeScene();
    // Mirrors RenderableManager.addEffect: the container is what removeAndDispose
    // takes the effect back out of, so scene.objects is the live link count.
    const renderableManager = { addEffect: (fx: any) => { fx.setContainer(scene); scene.add(fx); } };
    const owner = { name: 'yuri', color: { asHex: () => 0x8000ff } };
    const at = (x: number) => ({ position: { worldPosition: new THREE.Vector3(x, 0, 0) } });
    const victim1: any = { name: 'v1', ...at(100) };
    const victim2: any = { name: 'v2', ...at(200) };
    const victim3: any = { name: 'v3', ...at(300) };
    const controller: any = {
        name: 'MIND', owner, isDestroyed: false, isCrashing: false, direction: 0,
        art: fakeArt(options.flhTable),
        mindControllerTrait: { getTargets: () => [victim1, victim2, victim3] },
        ...at(0),
    };
    const selected = new Set<any>();
    const unitSelection = { isSelected: (obj: any) => selected.has(obj) };
    const plugin = new MindControlLinkPlugin(controller, unitSelection);
    plugin.onCreate(renderableManager);
    return {
        plugin, controller, victim1, victim2, victim3, selected, scene,
        links: () => [...scene.objects],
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
        expect(s.linkCount()).toBe(3);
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

    test('AC-5: the plugin takes no viewer or alliance input, so an enemy end still draws', () => {
        // The shared-intel gate is gone: retail applies no viewer test at
        // 0x6D479F, and this engine lets a player select a single enemy unit
        // (UnitSelectionHandler.addToSelection), which is exactly the case the
        // gate used to blank out. Constructing the plugin with nothing to ask
        // about the viewer is the regression guard.
        expect(MindControlLinkPlugin.length).toBe(2);
        const s = scenario();
        s.selected.add(s.victim1);
        s.plugin.update();
        expect(s.linkCount()).toBe(1);
        s.selected.add(s.controller);
        s.plugin.update();
        expect(s.linkCount()).toBe(3);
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
            owner, isDestroyed: false, isCrashing: false, direction: 0, art: fakeArt(),
            openToppedTrait: {}, transportTrait: { units: [passenger] }, ...at(0),
        };
        const selected = new Set<any>();
        const plugin = new MindControlLinkPlugin(transport, { isSelected: (o: any) => selected.has(o) });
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

    test('AC-8: the line is painted in the controller house colour', () => {
        const s = scenario();
        // A victim under control flies the controller's colours anyway, so the
        // test pins the source of the colour rather than the value: give the
        // victim a house of its own and the link must ignore it.
        s.victim1.owner = { color: { asHex: () => 0x00ff00 } };
        s.selected.add(s.victim1);
        s.plugin.update();
        expect((s.links()[0] as any).color.getHex()).toBe(0x8000ff);
    });

    test('AC-9: each node leaves the controller from its own AlternateFLH slot', () => {
        const s = scenario({ flhTable: MIND_ALTERNATE_FLH });
        s.selected.add(s.controller);
        s.plugin.update();
        // direction 0, so (lateral, forward) maps straight onto (x, -z) and the
        // vertical onto y: AlternateFLH0..2 of [MIND].
        const emitted = s.links().map((fx: any) => [fx.sourcePos.x, fx.sourcePos.y, fx.sourcePos.z]);
        expect(emitted).toEqual([[25, 90, 0], [-25, 90, 0], [25, 90, 50]]);
        // Five slots, then it wraps: node 5 shares node 0's port.
        expect(new Set(emitted.map((point) => point.join(','))).size).toBe(3);
    });

    test('AC-9: a controller with no AlternateFLH keys emits from its own position', () => {
        const s = scenario();
        s.selected.add(s.controller);
        s.plugin.update();
        for (const fx of s.links()) {
            expect((fx as any).sourcePos.equals(new THREE.Vector3(0, 0, 0))).toBe(true);
        }
    });

    test('AC-10: LeptonMindControlOffset raises the victim end', () => {
        const s = scenario();
        s.victim1.rules = { leptonMindControlOffset: 120, mindControlRingOffset: 999 };
        s.selected.add(s.victim1);
        s.plugin.update();
        expect((s.links()[0] as any).targetPos.y).toBe(120);
    });

    test('AC-12: the line is a straight beam from the emission point to the victim end (retail 0x704E40 interpolates the two)', () => {
        const s = scenario({ flhTable: MIND_ALTERNATE_FLH });
        s.selected.add(s.controller);
        s.plugin.update();
        expect(s.linkCount()).toBe(3);
        for (const fx of s.links() as any[]) {
            fx.create3DObject();
            const position = fx.get3DObject().geometry.getAttribute('position');
            const n = position.count;
            expect(n).toBeGreaterThan(2);
            const vertex = (i: number) => new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i));
            expect(vertex(0).distanceTo(fx.sourcePos)).toBeLessThan(1e-3);
            expect(vertex(n - 1).distanceTo(fx.targetPos)).toBeLessThan(1e-3);
            for (let i = 1; i < n - 1; i++) {
                const expected = new THREE.Vector3().lerpVectors(fx.sourcePos, fx.targetPos, i / (n - 1));
                expect(vertex(i).distanceTo(expected)).toBeLessThan(1e-3);
            }
        }
    });

    test('AC-11: a forced link is drawn with neither end selected', () => {
        const s = scenario();
        let forced = true;
        s.victim2.mindControllableTrait = { isLinkForced: () => forced };
        s.plugin.update();
        expect(s.linkCount()).toBe(1);
        expect((s.links()[0] as any).targetPos.x).toBe(200);
        forced = false;
        s.plugin.update();
        expect(s.linkCount()).toBe(0);
    });
});

describe('MindControlAttackLineFrames (retail node LinkDrawTimer)', () => {
    function controlledVictim(frames: number) {
        const victim: any = { name: 'v', owner: { name: 'allies' } };
        const trait = new MindControllableTrait(victim);
        victim.mindControllableTrait = trait;
        const world: any = {
            rules: { combatDamage: { mindControlAttackLineFrames: frames } },
            events: { dispatch: () => undefined },
            changeObjectOwner: (obj: any, owner: any) => { obj.owner = owner; },
        };
        trait.controlBy({ name: 'MIND', owner: { name: 'yuri' } } as any, world);
        return { trait, world };
    }

    test('AC-11: the capture forces the line on for MindControlAttackLineFrames ticks', () => {
        const { trait } = controlledVictim(20);
        expect(trait.isLinkForced()).toBe(true);
        for (let i = 0; i < 19; i++) {
            trait[NotifyTick.onTick]();
        }
        expect(trait.isLinkForced()).toBe(true);
        trait[NotifyTick.onTick]();
        expect(trait.isLinkForced()).toBe(false);
    });

    test('AC-11: rules without the key (RA2) force nothing', () => {
        const { trait } = controlledVictim(0);
        expect(trait.isLinkForced()).toBe(false);
    });

    test('AC-11: releasing the victim clears the forced line', () => {
        const { trait, world } = controlledVictim(20);
        trait.restore(world);
        expect(trait.isLinkForced()).toBe(false);
    });
});
