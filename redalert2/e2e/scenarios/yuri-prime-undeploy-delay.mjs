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
// with game.currentTick, and orders a deploy. The page itself orders the second
// deploy SECOND_ORDER_AFTER ticks later, so a slow machine cannot miss the window.
// It also logs the shot: the wave leaves on frame FireUp, 6 ticks after the deploy
// (task yr-deploy-fire-lead-in-psiwave AC-2, SPEC-DEP-7).
// Game speed 6 (60 ticks/s), the harness default.
import {
    OrderType, ObjectType, spawnCast, revealCast, frameCast, markAction, caption, selectUnits, orderUnits,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Yuri Prime deploys, folds up by itself 75 ticks later, and refuses a second deploy order while deployed';

const EXPECTED_DELAY = 75;
const TOLERANCE = 1;
const WAVE_TICK = 6;
const SECOND_ORDER_AFTER = 20;
const TICKS_PER_SECOND = 60;

const readState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const unit = cast.yuri;
    return {
        tick: cast.game.currentTick,
        deployed: unit.deployerTrait.isDeployed(),
        canToggle: unit.deployerTrait.canToggle(),
        log: window.__e2eDeployLog.slice(),
        waves: window.__e2eWaves.slice(),
        second: window.__e2eSecondOrder,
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
    await page.evaluate(({ secondOrderAfter, orderType }) => {
        const { game, yuri } = window.__e2eCast;
        window.__e2eDeployLog = [];
        window.__e2eWaves = [];
        window.__e2eSecondOrder = null;
        const weapon = yuri.armedTrait.getDeployFireWeapon();
        const fire = weapon.fire.bind(weapon);
        weapon.fire = (...args) => {
            window.__e2eWaves.push(game.currentTick);
            return fire(...args);
        };
        const update = game.update.bind(game);
        game.update = (...args) => {
            const result = update(...args);
            const deploy = window.__e2eDeployLog[0];
            if (deploy && !window.__e2eSecondOrder && game.currentTick >= deploy.tick + secondOrderAfter) {
                window.__e2eSecondOrder = { tick: game.currentTick, deployed: trait.isDeployed(), canToggle: trait.canToggle() };
                window.__ra2debug.actionsApi.orderUnits([yuri.id], orderType);
            }
            return result;
        };
        const trait = yuri.deployerTrait;
        const original = trait.setDeployed.bind(trait);
        trait.setDeployed = (deployed) => {
            const before = trait.isDeployed();
            original(deployed);
            if (trait.isDeployed() !== before) window.__e2eDeployLog.push({ tick: game.currentTick, deployed: trait.isDeployed() });
        };
    }, { secondOrderAfter: SECOND_ORDER_AFTER, orderType: OrderType.DeploySelected });
    await selectUnits(page, [cast.yuri[0]]);
    await markAction(page, { caption: 'Yuri Prime deploys; UndeployDelay=75 folds him up by himself - AC-17 AC-18' });

    section('AC-17: the deploy and the automatic undeploy');
    const start = await readState(page);
    expect(start.delay === EXPECTED_DELAY && !start.deployed, `live rules give [YURIPR] UndeployDelay=${EXPECTED_DELAY}`, start);
    await orderUnits(page, [cast.yuri[0]], OrderType.DeploySelected);
    await caption(page, 'The wave leaves 6 ticks after the deploy; a second deploy order is refused; 75 ticks and he folds up - AC-2 AC-17 AC-18');
    let last = await readState(page);
    for (let attempt = 0; attempt < 60 && last.log.length < 2; attempt++) {
        await page.waitForTimeout(100);
        last = await readState(page);
    }
    expect(last.log.length === 2 && last.log[0].deployed && !last.log[1].deployed,
        'the order deployed him and he undeployed by himself, with no other state change', last);
    const deployTick = last.log[0].tick;
    expect(last.waves.length === 1 && last.waves[0] - deployTick === WAVE_TICK,
        `AC-2 one wave, ${WAVE_TICK} ticks after the deploy`, { waves: last.waves.map((tick) => tick - deployTick) });
    // AC-18: the second order came while he stood deployed, and the log above shows no answer to it.
    expect(last.second?.deployed && !last.second.canToggle,
        'the trait refuses a toggle at the second order, while he is deployed', last.second);
    const gap = last.log[1].tick - deployTick;
    log(`  deploy at tick ${deployTick}, undeploy at tick ${last.log[1].tick}: ${gap} ticks (${(gap / TICKS_PER_SECOND).toFixed(3)} s)`);
    expect(Math.abs(gap - EXPECTED_DELAY) <= TOLERANCE, `the undeploy comes ${EXPECTED_DELAY} ticks after the deploy (+/-${TOLERANCE})`, { gap });
}
