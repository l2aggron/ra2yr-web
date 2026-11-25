// Retail weapon selection: Boris against a hostile deployed Slave Miner
// (yr-select-weapon-retail AC-29; kflow/specs/weapon-selection.md, retail
// TechnoClass::SelectWeapon 0x6F3330, gamemd.exe.c:625701-625827).
//
// [BORIS] has Primary=AKM and Secondary=Flare (the airstrike designator). The Flare is chosen only against a
// building that CanC4 and is not both ResourceGatherer and ResourceDestination; the deployed [YAREFN] is both,
// so the retail chooser answers AKM (branch F). Nothing may call the airstrike: no Flare shot, no BPLN.
// The Slave Miner's own gun is switched off so it cannot shoot Boris back.
//
// Atomic scenario: one scene, one phase (AC-29). The grouped run is select-weapon-retail.
// Staging, recorder and assertions live in lib/selectWeapon.mjs; the fired
// weapon is read from a wrapped Weapon.fire plus the WeaponFire/ObjectSpawn
// events (see that file). The game runs at speed 6 (60 ticks/s); every shot is
// reported as ticks after the order and as seconds. The scene is revealed and
// framed (revealCast.clear, frameCast.visible) before markAction, and the
// caption names the scenario, the behaviour and the AC.
//
// Run: python D:/my/repos/ra2yr-web/scripts/e2e/e2e-run.py sw-boris --tree D:/my/repos/ra2yr-web-wt/select-weapon -- bun e2e/run.mjs select-weapon-boris-slave-miner
import { gameSpeedState } from '../lib/browser.mjs';
import { stageScenes, borisPhase, finish } from '../lib/selectWeapon.mjs';

export const description = 'Retail weapon selection: Boris ordered to attack a hostile deployed Slave Miner fires AKM, no Flare, no airstrike (AC-29)';
export const map = 'bayopigs.map';

const TITLE = 'select-weapon-boris-slave-miner';

export async function run({ page, config, expect, table, section, log }) {
    const scenes = { boris: true };
    const ctx = { expect, table, section, log, config, gameSpeedState, title: TITLE };
    const stage = await stageScenes(page, scenes, ctx);
    if (!stage) return;
    const phase = { ...ctx, ...stage, label: TITLE };
    await borisPhase(page, phase);
    await finish(page, `${TITLE} done
AC-29: Boris fired AKM at the Slave Miner, no Flare, no airstrike`);
}
