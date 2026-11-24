import { describe, expect, test, spyOn } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { BuildingAnimArtProps } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');
const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-gagap-anim-slot-stall. Retail ships no GAGAP_A.SHP in any archive
// (checked 2026-11-24 across ra2.mix, expandmd01.mix and their nested mixes:
// gagap_a / gtgap_a / gggap_a .shp are all absent), so [GAGAP] ActiveAnim=GAGAP_A
// resolves to no image. The renderable then built an empty ACTIVE object list
// while the art props still listed one slot, and setAnimationVisibility threw
// on r[0].get3DObject() — which the error handler turned into a stopped sim.

const ART = `[GAGAP]
ActiveAnim=GAGAP_A
ActiveAnimDamaged=GAGAP_AD
[GAGAP_A]
Normalized=yes
[GAGAP_AD]
Image=GAGAP_A
`;
const art = new IniFile(ART);
const objectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({ art: art.getSection(name) }),
};

function makeBuilding(animObjects: Map<number, any[]>, artProps: any, name = 'GAGAP') {
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: { healthTrait: { health: 100 } },
        objectRules: { name, refinery: false, infantryAbsorb: false, extraPower: -9000 },
        animObjects,
        animations: new Map(),
        animSounds: new Map(),
        animArtProps: artProps,
        powered: true,
        worldSound: undefined,
    });
    return building;
}

describe('a building whose ACTIVE art has no image (yr-gagap-anim-slot-stall)', () => {
    test('AC-1: the art props drop the slot, so a powered GAGAP shows its ACTIVE family without a throw', () => {
        const props = new BuildingAnimArtProps();
        props.read(art.getSection('GAGAP') as any, objectManager);
        expect(props.getByType(AnimationType.ACTIVE).length).toBe(1);
        // collectAnimShpFiles finds no image for GAGAP_A: nothing resolved.
        props.retainResolved(new Map());
        expect(props.getByType(AnimationType.ACTIVE).length).toBe(0);
        const building = makeBuilding(new Map([[AnimationType.ACTIVE, []]]), props);
        expect(() => building.setActiveAnimationVisible()).not.toThrow();
    });

    test('AC-1: a slot that resolved stays', () => {
        const props = new BuildingAnimArtProps();
        props.read(art.getSection('GAGAP') as any, objectManager);
        const [slot] = props.getByType(AnimationType.ACTIVE);
        props.retainResolved(new Map([[slot, 'gggap_a.shp']]));
        expect(props.getByType(AnimationType.ACTIVE)).toEqual([slot]);
    });

    test('AC-2: a slot index past the declared list is skipped and logged once with the building type', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const building = makeBuilding(new Map([[AnimationType.ACTIVE, []]]), undefined, 'GAGAP_TEST');
            expect(() => building.setAnimationVisibility(AnimationType.ACTIVE, true, 0)).not.toThrow();
            expect(() => building.setAnimationVisibility(AnimationType.ACTIVE, true, 0)).not.toThrow();
            expect(() => building.setAnimationVisibility(AnimationType.ACTIVE, true, 3)).not.toThrow();
            const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('GAGAP_TEST'));
            expect(lines.length).toBe(1);
        } finally {
            warn.mockRestore();
        }
    });
});
