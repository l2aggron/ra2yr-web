import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { MindControlRingPlugin } from '@/engine/renderable/entity/plugin/MindControlRingPlugin';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { Coords } from '@/game/Coords';

// Task yr-mastermind-links-overload: retail CaptureManagerClass::CaptureUnit
// @0x471D40 attaches [CombatDamage] ControlledAnimationType to every captured
// unit and the Psychic Dominator blast @0x53B080 attaches
// PermaControlledAnimationType; both follow the victim and end with the capture.
// Nothing drew them here, so a Mastermind's victims carried no mark at all.

function fakeManager() {
    const created: any[] = [];
    const manager = {
        createTransientAnim: (name: string, callback: (anim: any) => void) => {
            const anim = {
                name,
                positions: [] as any[],
                props: { loopCount: 0 },
                ended: false,
                setPosition: (position: any) => { anim.positions.push(position); },
                create3DObject: () => undefined,
                getAnimProps: () => anim.props,
                endAnimationLoop: () => { anim.ended = true; },
            };
            callback(anim);
            created.push(anim);
            return anim;
        },
    };
    return { manager, created };
}

function fakeVictim() {
    const victim: any = {
        isDestroyed: false,
        owner: { name: 'Allies' },
        isCrashing: false,
        rules: { mindControlRingOffset: 140 },
        art: { height: 2 },
        isBuilding: () => false,
        position: { worldPosition: { x: 0, y: 0, z: 0, clone: () => ({ x: victim.position.worldPosition.x, y: victim.position.worldPosition.y }) } },
    };
    victim.mindControllableTrait = new MindControllableTrait(victim);
    return victim;
}

const world: any = { events: { dispatch: () => undefined }, changeObjectOwner: () => undefined };
const controller: any = { name: 'MIND', owner: { name: 'Yuri' } };

function plugged(victim: any) {
    const { manager, created } = fakeManager();
    const plugin = new MindControlRingPlugin(victim, 'MINDANIM', 'MINDANIMR');
    plugin.onCreate(manager);
    return { plugin, created };
}

describe('MindControlRingPlugin', () => {
    test('AC-3: a controlled victim wears ControlledAnimationType, looping forever', () => {
        const victim = fakeVictim();
        const { plugin, created } = plugged(victim);
        plugin.update();
        expect(created).toHaveLength(0);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        expect(created).toHaveLength(1);
        expect(created[0].name).toBe('MINDANIM');
        expect(created[0].props.loopCount).toBe(-1);
        // one anim for the whole capture, not one per frame
        plugin.update();
        plugin.update();
        expect(created).toHaveLength(1);
    });
    test('AC-3: the ring follows the victim every frame', () => {
        const victim = fakeVictim();
        const { plugin, created } = plugged(victim);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        victim.position.worldPosition.x = 512;
        plugin.update();
        expect(created[0].positions.map((position: any) => position.x)).toEqual([0, 0, 512]);
    });
    test('AC-7: MindControlRingOffset reads as an integer, default 140', () => {
        const read = (body: string) => new TechnoRules(ObjectType.Infantry, new IniFile('[E1]\n' + body).getSection('E1') as any, 0, {} as any);
        expect(read('Name=GI\n').mindControlRingOffset).toBe(140);
        expect(read('Name=GI\nMindControlRingOffset=60\n').mindControlRingOffset).toBe(60);
    });
    test('AC-8: a controlled non-building wears the ring at its y plus the ring offset', () => {
        const victim = fakeVictim();
        victim.position.worldPosition.y = 30;
        victim.rules.mindControlRingOffset = 60;
        const { plugin, created } = plugged(victim);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        expect(created[0].positions.map((position: any) => position.y)).toEqual([90, 90]);
    });
    test('AC-9: a controlled building wears the ring at its y plus Height levels', () => {
        const victim = fakeVictim();
        victim.isBuilding = () => true;
        victim.art.height = 3;
        victim.position.worldPosition.y = 10;
        const { plugin, created } = plugged(victim);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        expect(created[0].positions[0].y).toBeCloseTo(10 + 3 * Coords.tileHeightToWorld(1), 6);
        expect(created[0].positions[0].y).not.toBe(10 + 140);
    });
    test('AC-4: releasing the victim ends the ring, and so does its death', () => {
        const victim = fakeVictim();
        const { plugin, created } = plugged(victim);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        victim.mindControllableTrait.restore(world);
        plugin.update();
        expect(created[0].ended).toBe(true);
        expect(created).toHaveLength(1);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        expect(created).toHaveLength(2);
        victim.isDestroyed = true;
        plugin.update();
        expect(created[1].ended).toBe(true);
    });
    test('AC-5: a permanently dominated victim wears PermaControlledAnimationType', () => {
        const victim = fakeVictim();
        const { plugin, created } = plugged(victim);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        victim.mindControllableTrait.makePermanent();
        plugin.update();
        expect(created[0].ended).toBe(true);
        expect(created[1].name).toBe('MINDANIMR');
    });
    test('AC-6: rules without the animations (RA2) draw nothing', () => {
        const victim = fakeVictim();
        const { manager, created } = fakeManager();
        const plugin = new MindControlRingPlugin(victim, '', '');
        plugin.onCreate(manager);
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        expect(created).toHaveLength(0);
    });
    test('AC-3: a plugin whose onCreate has not run yet retries once it has', () => {
        const victim = fakeVictim();
        const plugin = new MindControlRingPlugin(victim, 'MINDANIM', 'MINDANIMR');
        victim.mindControllableTrait.controlBy(controller, world);
        plugin.update();
        const { manager, created } = fakeManager();
        plugin.onCreate(manager);
        plugin.update();
        expect(created).toHaveLength(1);
    });
});
