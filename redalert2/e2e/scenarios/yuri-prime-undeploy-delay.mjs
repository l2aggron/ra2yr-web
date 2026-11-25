// Yuri Prime undeploy delay (task yr-mind-control-retail-gaps, AC-17, AC-18;
// spec deploy SPEC-DEP-8).
//
// Retail reads [YURIPR] UndeployDelay=75 (default -1, gamemd.exe.asm:1352615):
// 75 ticks after the deploy the man folds up by himself (Mission_Unload 0x51F6E0
// -> 0x521330), and while he is deployed CanDeploySlashUnload (asm 1326233-1326259)
// refuses another deploy command.
//
// One scene: a local Yuri Prime on a free tile near the MCV, nothing hostile.
// The scenario patches the trait's setDeployed so every state change is logged
// with game.currentTick, orders a deploy, then orders a second deploy while he
// stands deployed and checks that nothing changed.
// Game speed 6 (60 ticks/s), the harness default.
import {
    OrderType, ObjectType, spawnCast, revealCast, frameCast, markAction, caption, selectUnits, orderUnits,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Yuri Prime deploys, folds up by itself 75 ticks later, and refuses a second deploy order while deployed';

const EXPECTED_DELAY = 75;
const TOLERANCE = 1;
const TICKS_PER_SECOND = 60;

const readState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const unit = cast.yuri;
    return {
        tick: cast.game.currentTick,
        deployed: unit.deployerTrait.isDeployed(),
        canToggle: unit.deployerTrait.canToggle(),
        log: window.__e2eDeployLog.slice(),
        delay: unit.rules.undeployDelay,
    };
});

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    section('the scene');
    const cast = await spawnCast(page, { yuri: ['YURIPR', ObjectType.Infantry, 3, 3, 'local'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const revealed = await revealCast(page, null);
    const framed = await frameCast(page, null);
    expect(revealed.clear, 'the Yuri Prime is out of the shroud', revealed);
    expect(framed.visible, 'the Yuri Prime is on screen', framed);
    await page.evaluate(() => {
        const { game, yuri } = window.__e2eCast;
        window.__e2eDeployLog = [];
        const trait = yuri.deployerTrait;
        const original = trait.setDeployed.bind(trait);
        trait.setDeployed = (deployed) => {
            const before = trait.isDeployed();
            original(deployed);
            if (trait.isDeployed() !== before) window.__e2eDeployLog.push({ tick: game.currentTick, deployed: trait.isDeployed() });
        };
    });
    await selectUnits(page, [cast.yuri[0]]);
    await markAction(page, { caption: 'Yuri Prime deploys; UndeployDelay=75 folds him up by himself - AC-17 AC-18' });

    section('AC-17: the deploy and the automatic undeploy');
    const start = await readState(page);
    expect(start.delay === EXPECTED_DELAY && !start.deployed, `live rules give [YURIPR] UndeployDelay=${EXPECTED_DELAY}`, start);
    await orderUnits(page, [cast.yuri[0]], OrderType.DeploySelected);
    await page.waitForTimeout(400);
    const deployed = await readState(page);
    expect(deployed.deployed && deployed.log.length >= 1 && deployed.log[0].deployed, 'the deploy order deployed him', deployed);
    const deployTick = deployed.log[0].tick;

    // AC-18: a second deploy order while he stands deployed changes nothing.
    await caption(page, 'A second deploy order while deployed is refused - AC-18');
    expect(!deployed.canToggle, 'the trait refuses a toggle while deployed (the order shows NoDeploy)', deployed);
    await orderUnits(page, [cast.yuri[0]], OrderType.DeploySelected);
    await page.waitForTimeout(200);
    const second = await readState(page);
    expect(second.deployed && second.log.length === 1, 'the second order left him deployed, with no state change logged', second);

    await caption(page, 'Seventy-five ticks after the deploy he folds up - AC-17');
    let last = second;
    for (let attempt = 0; attempt < 60 && last.log.length < 2; attempt++) {
        await page.waitForTimeout(100);
        last = await readState(page);
    }
    expect(last.log.length === 2 && !last.log[1].deployed, 'he undeployed by himself', last);
    const gap = last.log[1].tick - deployTick;
    log(`  deploy at tick ${deployTick}, undeploy at tick ${last.log[1].tick}: ${gap} ticks (${(gap / TICKS_PER_SECOND).toFixed(3)} s)`);
    expect(Math.abs(gap - EXPECTED_DELAY) <= TOLERANCE, `the undeploy comes ${EXPECTED_DELAY} ticks after the deploy (+/-${TOLERANCE})`, { gap });
}
