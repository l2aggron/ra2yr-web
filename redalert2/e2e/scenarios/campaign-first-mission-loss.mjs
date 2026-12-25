// yr-port 1.11. sov06lmd lost by real orders: every unit goes into the enemy base, the MCV never deploys.
export { beforeMission } from '../lib/moonMission.mjs';
import { playMoon } from '../lib/moonMission.mjs';

export const description = 'sov06lmd: all units attack, no base; the mission ends with the defeat screen, at speed 6';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

export const gameId = 'seed1';
export const timestamp = 1765670400000;

export async function run({ page, config, expect, log, missionErrors }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const label = text => `First mission, lost   1.11 AC-7, AC-8   Speed 6\n${text}`;
    const { last, errors } = await playMoon(page, 'lose', { log, label, errors: missionErrors, limitTicks: 9000 });
    expect(last.popup === 'defeat', 'AC-7 the defeat screen appears', JSON.stringify(last));
    expect(last.units + last.buildings === 0, 'the player owns nothing', JSON.stringify(last));
    expect(last.ended, 'AC-8 the game reached Ended', JSON.stringify(last));
    expect(errors.length === 0, 'AC-8 the page reports no error', errors.join(' | '));
    log(`  ${last.popup} at tick ${last.popupTick}, ended at tick ${last.tick}`);
}
