// Harness self-check: a unit `spawnForce` creates and then discards (its
// candidate cell is impassable or taken) must leave its owner's list.
//
// `Game.createUnitForPlayer` enrols the new unit in the owner's owned list
// before it is spawned. A helper that only calls `unit.dispose()` on a rejected
// cell leaves an owned object that is neither spawned nor in limbo. When that
// house is later defeated, `Game.removeAllPlayerAssets` reaches it and
// `destroyObject` throws "Object with ID … should be in limbo but has no
// limboData" -- the crash seen at tick 7563 of bot-harvester-stall on
// 2026-11-22. This scenario reproduces that path on purpose.
//
// Phases, captioned:
//   A  the local MCV deploys; a force is spawned centred ON the yard, so the
//      nearest candidate cells are taken by the yard and some units are
//      created and discarded                                   AC-1
//   B  the local house's owned list holds no orphan (unspawned, not in limbo,
//      not destroyed)                                          AC-2
//   C  removeAllPlayerAssets on the local house -- what defeat runs -- does
//      not throw                                               AC-3
//
// Env: E2E_MAP (riverram.map). Speed comes from the harness (E2E_GAME_SPEED, 6).
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';
import { toMatch, spawnForce, deployLocalMcv, matchTick } from '../lib/match.mjs';

export const description =
    'spawnForce discards rejected units out of the owner list, so defeating that house (removeAllPlayerAssets) does not crash';
export const boot = 'menu';
export const map = 'riverram.map';

const FORCE = [['HTNK', 6], ['APOC', 4]];

export async function run({ page, expect, table, section, log }) {
    await toMatch(page, log, { map: process.env.E2E_MAP ?? map, player: 0, bot: 1 });
    const { cy } = await deployLocalMcv(page);
    log(`  yard ${JSON.stringify(cy)}`);

    section('A: force spawned on the yard');
    const before = await page.evaluate(() => window.__ra2debug.game.nextObjectId.value);
    const force = await spawnForce(page, { rx: cy.rx, ry: cy.ry }, FORCE, 'force');
    const after = await page.evaluate(() => window.__ra2debug.game.nextObjectId.value);
    const landed = Object.values(force.landed).reduce((sum, n) => sum + n, 0);
    // spawnForce runs in one page.evaluate, so no tick (and no bot build) runs
    // inside it: every id it took is a unit it either landed or discarded.
    const discarded = after - before - landed;
    await revealCast(page, ['force', 'home']);
    await frameCast(page, ['force', 'home']);
    await markAction(page, { caption: `e2e-discarded-unit-owned: spawnForce on the yard, ${landed} landed, ${discarded} discarded  AC-1` });
    table('force', [{ before, after, landed, discarded, tick: await matchTick(page) }]);
    expect(discarded > 0, 'AC-1 the scene discards at least one unit (else nothing is tested)', `discarded ${discarded}`);

    section('B: owned list');
    const orphans = await page.evaluate(() => window.__ra2debug.localPlayer.getOwnedObjects(true)
        .filter((o) => !o.isDestroyed && !o.isSpawned && !o.limboData)
        .map((o) => `${o.name}#${o.id}${o.isDisposed ? ' disposed' : ''}`));
    await caption(page, `e2e-discarded-unit-owned: ${orphans.length} orphans in the owned list  AC-2`);
    log(`  orphans ${JSON.stringify(orphans)}`);

    section('C: defeat path');
    const removal = await page.evaluate(() => {
        const debug = window.__ra2debug;
        try {
            debug.game.removeAllPlayerAssets(debug.localPlayer);
            return { ok: true };
        } catch (error) {
            return { ok: false, error: String(error) };
        }
    });
    await caption(page, `e2e-discarded-unit-owned: removeAllPlayerAssets ${removal.ok ? 'ran clean' : 'THREW'}  AC-3`);
    await page.waitForTimeout(1500);
    log(`  removal ${JSON.stringify(removal)}`);
    // Both checks are read before either can stop the run, so a red run shows
    // the orphan list and the defeat-path error together.
    expect(orphans.length === 0, 'AC-2 no owned object is unspawned, out of limbo and not destroyed', orphans.join(', '));
    expect(removal.ok, 'AC-3 removeAllPlayerAssets on the local house does not throw', removal.error ?? '');
}
