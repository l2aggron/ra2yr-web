import { expect, test } from 'bun:test';
import { openMission, runMission, perform, orders } from '@/test/support/missionRun';
import { paths } from '@/test/support/missionSteps';

// MISSION_MAP=all03umd bun test src/test/game/MissionPaths.test.ts --parallel=1
const map = process.env.MISSION_MAP;
if (map && !Object.hasOwn(paths, map)) throw Error('Unknown mission ' + map);

test('AC-1 steps see only player operations', () => {
    const player = orders({ localPlayer: {} }, { orderUnits() {} }, [], () => {});
    expect(Object.getOwnPropertyNames(player).sort()).toEqual(['attack', 'destroy', 'sacrifice']);
    const calls: string[] = [];
    perform({ destroy: () => calls.push('destroy'), attack: () => calls.push('attack'),
        sacrifice: () => calls.push('sacrifice') }, { kind: 'sacrifice', enemy: 'Americans' });
    expect(calls).toEqual(['sacrifice']);
});

if (map) {
    const path = paths[map];
    for (const goal of ['win', 'lose'] as const) {
        test(map + ' AC-4..8 ' + goal, async () => {
            const game = await openMission(map);
            try {
                const report = runMission(game, path[goal], goal);
                console.info(map, goal, JSON.stringify(report));
                expect(report.result).toBe(goal);
                expect(report.steps.map(s => s.level)).toEqual(path[goal].flatMap(s => s.prepare ? [1, 2] :
                    !s.action ? 0 : s.action.kind === 'attack' ? 2 : 1));
                for (const step of report.steps) expect(step.tick).toBeGreaterThan(0);
                if (goal === 'win') {
                    expect(report.kills.at(-1)?.weapon).toBeTruthy();
                    expect(report.steps.filter(s => s.level).at(-1)?.level).toBe(2);
                }
            } finally {
                game.dispose();
                Bun.gc(true);
            }
        }, 120000);
    }
    test(map + ' AC-2/3 disabled link', async () => {
        const game = await openMission(map);
        try {
            const link = path.win[0].id;
            game.triggers.setTriggerEnabled(link, false);
            expect(() => {
                try {
                    runMission(game, path.win, 'win');
                } catch (error) {
                    console.info('mutation', String(error));
                    throw error;
                }
            }).toThrow(new RegExp(link + '.*disabled=true.*event.*current='));
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}

if (map === 'all03umd') {
    test('AC-2 omitted silo attack reports the live target before WeWin', async () => {
        const game = await openMission(map);
        try {
            const [, win] = paths[map].win;
            expect(() => runMission(game, [{ id: '0C61D62C', within: 1 }, win], 'win'))
                .toThrow(/0C61D62C Nuke_Gone.*event 48.*current=.*NAMISL.*alive=true/);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}
