import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { readRanking } from '@/gui/screen/mainMenu/score/MissionScore';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';

test('AC-1 retail Ranking for both campaigns', async () => {
    const { vfs } = await loadHeadlessEngine(locateGameRes().dir!);
    for (const [name, easy, medium, hard, under, over] of [
        ['all01umd', 30, 20, 15, 'all06', 'all05'],
        ['all02umd', 90, 60, 50, 'all07', 'all06'],
        ['all03umd', 40, 30, 20, 'all08', 'all07'],
        ['all04dmd', 50, 45, 30, 'all08', 'all09'],
        ['all05umd', 60, 45, 30, 'all09', 'all10'],
        ['all06umd', 40, 30, 25, 'all10', 'all12'],
        ['all07smd', 90, 60, 45, 'all14', 'all12'],
        ['sov01umd', 45, 35, 30, 'sov02md', 'sov01md'],
        ['sov02smd', 90, 60, 20, 'sov03md', 'sov02md'],
        ['sov03umd', 40, 30, 20, 'sov04md', 'sov03md'],
        ['sov04dmd', 60, 40, 35, 'sov05md', 'sov04md'],
        ['sov05umd', 90, 75, 60, 'sov06md', 'sov05md'],
        ['sov06lmd', 55, 45, 35, 'sov07md', 'sov06md'],
        ['sov07tmd', 60, 45, 30, 'sov08md', 'sov07md'],
    ] as const) {
        const ranking = readRanking(new IniFile(vfs.openFile(name + '.map')));
        expect(ranking.par).toEqual([easy * 60, medium * 60, hard * 60]);
        for (const [key, rank] of [['under', under], ['over', over]] as const) {
            expect(ranking[key].title.toLowerCase()).toBe('gui:partitle' + rank);
            expect(ranking[key].message.toLowerCase()).toBe('gui:' + key + 'parmsg' + name.slice(0, 5) + 'md');
        }
    }
});
