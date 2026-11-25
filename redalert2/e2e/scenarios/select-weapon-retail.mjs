// Retail weapon selection, all three stock cases on one map
// (yr-select-weapon-retail AC-28, AC-29, AC-30; kflow/specs/weapon-selection.md, retail
// TechnoClass::SelectWeapon 0x6F3330, gamemd.exe.c:625701-625827).
//
// One map, three scenes, one camera: a Giant Squid against a Boomer on water (SquidPunch, AC-28), Boris
// against a hostile Slave Miner (AKM, no Flare, no airstrike, AC-29), a Boomer force-fired at a land cell
// (CruiseLauncher, AC-30). Local actors stay inert until their own phase, the enemy props are frozen, so
// every shot counted in a phase belongs to that phase's order.
//
// Grouped scenario. The atomic ones, for debugging a red run: select-weapon-squid-boomer,
// select-weapon-boris-slave-miner, select-weapon-boomer-ground.
// Staging, recorder and assertions live in lib/selectWeapon.mjs; the fired
// weapon is read from a wrapped Weapon.fire plus the WeaponFire/ObjectSpawn
// events (see that file). The game runs at speed 6 (60 ticks/s); every shot is
// reported as ticks after the order and as seconds. The scene is revealed and
// framed (revealCast.clear, frameCast.visible) before markAction, and the
// caption names the scenario, the behaviour and the AC.
//
// Run: python D:/my/repos/ra2yr-web/scripts/e2e/e2e-run.py sw-retail --tree D:/my/repos/ra2yr-web-wt/select-weapon -- bun e2e/run.mjs select-weapon-retail
import { gameSpeedState } from '../lib/browser.mjs';
import { stageScenes, squidPhase, borisPhase, boomerPhase, finish } from '../lib/selectWeapon.mjs';

export const description = 'Retail weapon selection, grouped: Squid vs Boomer (SquidPunch), Boris vs Slave Miner (AKM), Boomer vs land cell (CruiseLauncher) (AC-28, AC-29, AC-30)';
export const map = 'bayopigs.map';

const TITLE = 'select-weapon-retail';

export async function run({ page, config, expect, table, section, log }) {
    const scenes = { squid: true, boris: true, boomer: true };
    const ctx = { expect, table, section, log, config, gameSpeedState, title: TITLE };
    const stage = await stageScenes(page, scenes, ctx);
    if (!stage) return;
    const phase = { ...ctx, ...stage, label: TITLE };
    await squidPhase(page, phase);
    await borisPhase(page, phase);
    await boomerPhase(page, phase);
    await finish(page, `${TITLE} done
AC-28 SquidPunch, AC-29 AKM, AC-30 CruiseLauncher`);
}
