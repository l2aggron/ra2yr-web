import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ObjectCloakChangeEvent } from '@/game/event/ObjectCloakChangeEvent';
import { ShipSubmergeChangeEvent } from '@/game/event/ShipSubmergeChangeEvent';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

test('5.4i AC-4 CloakSound plays once per audible enemy transition at its position', () => {
    const calls: unknown[][] = [];
    const worldSound = { playEffect: (...args: unknown[]) => calls.push(args) };
    const handler = new SoundHandler({}, worldSound, {}, {}, undefined, undefined, undefined, {});
    const position = { x: 1, y: 2, z: 3 };
    const enemy = { owner: {}, position: { worldPosition: position } };
    handler['handleGameEvent'](new ShipSubmergeChangeEvent(enemy));
    for (const audible of [true, false, true, false]) {
        handler['handleGameEvent'](new ObjectCloakChangeEvent(enemy, audible));
    }
    expect(calls).toEqual([[SoundKey.CloakSound, position], [SoundKey.CloakSound, position]]);
});
