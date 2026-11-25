// Retail weapon selection: a Giant Squid against a Boomer on water
// (yr-select-weapon-retail AC-28; kflow/specs/weapon-selection.md, retail
// TechnoClass::SelectWeapon 0x6F3330, gamemd.exe.c:625701-625827).
//
// [SQD] has Primary=SquidGrab, Secondary=SquidPunch and NavalTargeting=3; against a surfaced enemy [BSUB]
// on open water the retail chooser answers the Secondary, SquidPunch (rulesmd.ini:8988). The port used to pick
// the first weapon that passed canTarget, SquidGrab. The Boomer is a frozen prop, kept surfaced.
//
// Atomic scenario: one scene, one phase (AC-28). The grouped run is select-weapon-retail.
// Staging, recorder and assertions live in lib/selectWeapon.mjs; the fired
// weapon is read from a wrapped Weapon.fire plus the WeaponFire/ObjectSpawn
// events (see that file). The game runs at speed 6 (60 ticks/s); every shot is
// reported as ticks after the order and as seconds. The scene is revealed and
// framed (revealCast.clear, frameCast.visible) before markAction, and the
// caption names the scenario, the behaviour and the AC.
//
// Run: python D:/my/repos/ra2yr-web/scripts/e2e/e2e-run.py sw-squid --tree D:/my/repos/ra2yr-web-wt/select-weapon -- bun e2e/run.mjs select-weapon-squid-boomer
import { gameSpeedState } from '../lib/browser.mjs';
import { stageScenes, squidPhase, finish } from '../lib/selectWeapon.mjs';

export const description = 'Retail weapon selection: a stock Giant Squid attacks a stock Boomer on water and fires SquidPunch, never SquidGrab (AC-28)';
export const map = 'bayopigs.map';

const TITLE = 'select-weapon-squid-boomer';

export async function run({ page, config, expect, table, section, log }) {
    const scenes = { squid: true };
    const ctx = { expect, table, section, log, config, gameSpeedState, title: TITLE };
    const stage = await stageScenes(page, scenes, ctx);
    if (!stage) return;
    const phase = { ...ctx, ...stage, label: TITLE };
    await squidPhase(page, phase);
    await finish(page, `${TITLE} done
AC-28: Giant Squid fired SquidPunch at the Boomer`);
}
