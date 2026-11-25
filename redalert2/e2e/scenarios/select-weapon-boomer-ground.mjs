// Retail weapon selection: a Boomer force-fired at a land cell
// (yr-select-weapon-retail AC-30; kflow/specs/weapon-selection.md, retail
// TechnoClass::SelectWeapon 0x6F3330, gamemd.exe.c:625701-625827).
//
// [BSUB] has LandTargeting=2 (the Secondary against the land). Force-fired at a land cell the retail chooser
// answers the Secondary, CruiseLauncher (branch M); the port used to refuse the order. The land cell is 6 to 12
// cells from the Boomer, clear of every other object.
//
// Atomic scenario: one scene, one phase (AC-30). The grouped run is select-weapon-retail.
// Staging, recorder and assertions live in lib/selectWeapon.mjs; the fired
// weapon is read from a wrapped Weapon.fire plus the WeaponFire/ObjectSpawn
// events (see that file). The game runs at speed 6 (60 ticks/s); every shot is
// reported as ticks after the order and as seconds. The scene is revealed and
// framed (revealCast.clear, frameCast.visible) before markAction, and the
// caption names the scenario, the behaviour and the AC.
//
// Run: python D:/my/repos/ra2yr-web/scripts/e2e/e2e-run.py sw-boomer --tree D:/my/repos/ra2yr-web-wt/select-weapon -- bun e2e/run.mjs select-weapon-boomer-ground
import { gameSpeedState } from '../lib/browser.mjs';
import { stageScenes, boomerPhase, finish } from '../lib/selectWeapon.mjs';

export const description = 'Retail weapon selection: a stock Boomer force-fired at a land cell launches a cruise missile (AC-30)';
export const map = 'bayopigs.map';

const TITLE = 'select-weapon-boomer-ground';

export async function run({ page, config, expect, table, section, log }) {
    const scenes = { boomer: true };
    const ctx = { expect, table, section, log, config, gameSpeedState, title: TITLE };
    const stage = await stageScenes(page, scenes, ctx);
    if (!stage) return;
    const phase = { ...ctx, ...stage, label: TITLE };
    await boomerPhase(page, phase);
    await finish(page, `${TITLE} done
AC-30: Boomer launched CruiseLauncher at the land cell`);
}
