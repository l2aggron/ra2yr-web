import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { openMission } from '@/test/support/missionRun';

// Retail event 17 (0x71E940 c:657656-657677) reads BuildingType+0xEB8, the `Factory=` key, of each building.
// Cloning Vats clone infantry without that key, so they do not keep the event false.
test('9.37 AC-1 Yuri of all06umd has no factories left while the Cloning Vats stand', async () => {
    const game: any = await openMission('all06umd');
    const yuri = game.getPlayerByName('YuriCountry');
    const standing = () => [...yuri.buildings].map((b: any) => b.name);
    const { NoFactoriesLeftCondition } = await import('@/game/trigger/condition/NoFactoriesLeftCondition');
    const condition: any = new NoFactoriesLeftCondition({ params: ['17', '0', '0'] } as any, { id: 't' } as any);
    condition.init(game, yuri);
    for (const name of ['YABRCK', 'YAWEAP', 'YACNST', 'YAYARD']) {
        expect(condition.check()).toBe(false);
        for (const b of [...yuri.buildings] as any[]) if (b.name === name) game.unspawnObject(b);
    }
    expect(standing()).toContain('NACLON');
    expect(condition.check()).toBe(true);
}, 120000);
