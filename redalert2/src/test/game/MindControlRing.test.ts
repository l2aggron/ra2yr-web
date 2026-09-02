import { describe, expect, test } from 'bun:test';
import { MindControlRingPlugin } from '@/engine/renderable/entity/plugin/MindControlRingPlugin';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';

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
        position: { worldPosition: { x: 0, y: 0, z: 0, clone: () => ({ x: victim.position.worldPosition.x }) } },
    };
    victim.mindControllableTrait = new MindControllableTrait(victim);
    return victim;
}

const world: any = { changeObjectOwner: () => undefined };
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
