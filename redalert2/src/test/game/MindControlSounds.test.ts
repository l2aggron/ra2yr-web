import { expect, test } from 'bun:test';
import { fakeBuilding, fakeController, fakeWorld, fireAt, technoRules } from './mindControlFixtures';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventType } from '@/game/event/EventType';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

const captor = { name: 'Yuri' };
const previous = { name: 'Allies' };
const observer = { name: 'Soviets' };
const point = { x: 42, y: 15, z: 0 };

function scene(player: typeof captor, typeSound = '', sounds = 'YuriMindControlSound=YuriMindControl\nMindClearedSound=MindCleared') {
    const ini = new IniFile('[AudioVisual]\n' + sounds);
    const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
    const game = fakeWorld();
    Object.assign(game.rules, { audioVisual });
    const controller = fakeController(captor);
    const rules = technoRules(ObjectType.Building, '[GAPOWR]\nArmor=wood\nImmuneToPsionics=no\n' + typeSound, 'GAPOWR');
    const target = fakeBuilding(rules, previous);
    target.position = { worldPosition: point };
    const played: any[][] = [];
    const events: any[] = [];
    const worldSound = { playEffect: (...args: any[]) => played.push(args) };
    const handler = new SoundHandler(game, worldSound, undefined, undefined, undefined, undefined, undefined, player);
    game.events.dispatch = (event: any) => {
        events.push(event);
        handler['handleGameEvent'](event);
    };
    const fire = () => fireAt(target, 'ControllerBuilding', controller, game);
    return { game, controller, target, fire, events, played };
}

for (const [ac, player] of [['AC-1', captor], ['AC-2', previous]] as const) {
    test(ac + ' hears the weapon capture at the victim', () => {
        const s = scene(player);
        s.fire();
        expect(s.target.owner).toBe(captor);
        expect(s.played).toEqual([['YuriMindControl', point, captor]]);
    });
}

test('AC-3 a third player hears no capture', () => {
    const s = scene(observer);
    s.fire();
    expect(s.events).toHaveLength(1);
    expect(s.events[0].type).toBe(EventType.MindControlCapture);
    expect(s.played).toEqual([]);
});

test('AC-4 a full controller raises no capture event', () => {
    const s = scene(captor);
    s.controller.mindControllerTrait = new MindControllerTrait(s.controller, 0, false);
    s.fire();
    expect(s.target.owner).toBe(previous);
    expect(s.events).toEqual([]);
    s.controller.mindControllerTrait = new MindControllerTrait(s.controller, 1, false);
    s.fire();
    expect(s.events).toHaveLength(1);
    expect(s.events[0].type).toBe(EventType.MindControlCapture);
});

for (const [key, sound] of [['', 'MindCleared'], ['MindClearedSound=Custom', 'Custom']]) {
    test('AC-5 even a third player hears ' + sound + ' before ownership returns', () => {
        const s = scene(observer, key);
        s.controller.mindControllerTrait.control(s.target, s.game);
        expect(s.events).toEqual([]);
        s.target.mindControllableTrait.restore(s.game);
        expect(s.played).toEqual([[sound, point, captor]]);
        expect(s.target.owner).toBe(previous);
    });
}

test('AC-6 permanent control raises no release event', () => {
    const s = scene(captor);
    s.fire();
    s.target.mindControllableTrait.makePermanent();
    s.target.mindControllableTrait.restore(s.game);
    expect(s.events).toHaveLength(1);
    expect(s.events[0].type).toBe(EventType.MindControlCapture);
});

test('empty sound keys stay silent', () => {
    const s = scene(captor, '', '');
    s.fire();
    s.target.mindControllableTrait.restore(s.game);
    expect(s.events).toHaveLength(2);
    expect(s.events.map(e => e.type)).toEqual([EventType.MindControlCapture, EventType.MindControlRelease]);
    expect(s.played).toEqual([]);
});
