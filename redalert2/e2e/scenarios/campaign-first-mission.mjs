// yr-port 1.11. sov06lmd won by real orders from the first tick to the victory screen: about 11 minutes.
export { beforeMission } from '../lib/moonMission.mjs';
import { playMoon } from '../lib/moonMission.mjs';

export const description = 'sov06lmd played to the victory screen: base, army, three Yuri bases, at speed 6';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

export const gameId = 'seed1';
export const timestamp = 1765670400000;

export async function run({ page, config, expect, log, missionErrors }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const label = text => `First mission, won   1.11 AC-6, AC-8   Speed 6\n${text}`;
    const { last, rows, errors } = await playMoon(page, 'win', { log, label, errors: missionErrors, limitTicks: 60000 });
    expect(rows.some(row => row.buildings >= 8), 'the player builds a base');
    expect(last.left.every(count => count === 0) && last.flags === '111', 'the key buildings of all three houses are gone', JSON.stringify(last));
    expect(last.popup === 'victory', 'AC-6 the victory screen appears', JSON.stringify(last));
    expect(last.ended, 'AC-8 the game reached Ended', JSON.stringify(last));
    expect(errors.length === 0, 'AC-8 the page reports no error', errors.join(' | '));
    log(`  ${last.popup} at tick ${last.popupTick}, ended at tick ${last.tick}`);
}
