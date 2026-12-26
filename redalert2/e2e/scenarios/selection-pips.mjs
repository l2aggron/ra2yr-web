import {
    ObjectType, spawnCast, castSelect, castAttack, revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Selection pips as a Mastermind captures four trucks and a miner carries gems and ore';

const probe = key => {
    const debug = window.__ra2debug;
    const unit = window.__e2eCast[key];
    const sprite = debug.renderableManager.getRenderableByGameObject(unit)?.pipOverlay?.pipsSprite;
    return {
        tick: debug.game.currentTick,
        selected: debug.unitSelection.getSelectedUnits().includes(unit),
        visible: !!sprite?.parent && sprite.visible,
        frames: sprite?.userData.pipFrames ?? [],
        held: unit.mindControllerTrait?.getTargets().length,
    };
};

export async function run({ page, config, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'The game runs at speed 6', speed);
    const anchor = await page.evaluate(() => {
        const { tile } = window.__ra2debug.localPlayer.getOwnedObjects()
            .find(unit => unit.isUnit?.() && unit.isSpawned);
        return { rx: tile.rx, ry: tile.ry };
    });
    const vehicle = ObjectType.Vehicle;
    await spawnCast(page, {
        mind: ['MIND', vehicle, 2, 0],
        miner: ['CMIN', vehicle, 0, 2],
    }, { anchor, freeze: ['miner'] });

    async function frame() {
        const revealed = await revealCast(page);
        const framed = await frameCast(page);
        expect(revealed.clear && framed.visible, 'The cast is revealed and on screen', { revealed, framed });
    }
    async function checkRow(key, held, wanted) {
        const matches = row => row.selected && row.visible && row.held === held &&
            row.frames.length === wanted.length && wanted.every((value, slot) =>
                value === null ? [3, 4].includes(row.frames[slot]) : value === row.frames[slot]);
        let row;
        for (let i = 0; i < 150; i++) {
            await page.waitForTimeout(100);
            row = await page.evaluate(probe, key);
            if (matches(row)) break;
        }
        log(`${key} ${JSON.stringify(row)}`);
        expect(matches(row),
            `${key} shows ${wanted.map(value => value ?? 'overload').join(' ')}`, row);
        await page.waitForTimeout(450);
    }
    await frame();
    await castSelect(page, 'mind');
    await markAction(page, { caption: 'Mastermind with three empty slots' });
    await checkRow('mind', 0, [0, 0, 0]);
    for (let n = 1; n <= 4; n++) {
        await caption(page, n === 4 ? 'The fourth capture overloads the Mastermind' : `Capture ${n} of 3`);
        const key = `truck${n}`;
        await spawnCast(page, { [key]: ['TRUCKA', vehicle, 5, n - 2, 'enemy'] },
            { anchor, merge: true, freeze: [key] });
        await frame();
        if (await page.evaluate(() => window.__e2eCast.mind.mindControllerTrait.getTargets().length) < n) {
            await castAttack(page, 'mind', key);
        }
        await checkRow('mind', n, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 1, 1, null]][n - 1]);
    }
    await page.evaluate(() => {
        const miner = window.__e2eCast.miner;
        miner.harvesterTrait.gems = miner.rules.storage / 10;
        miner.harvesterTrait.ore = miner.rules.storage / 2;
    });
    await castSelect(page, 'miner');
    await caption(page, 'Chrono Miner with 10% gems and 50% ore');
    await checkRow('miner', undefined, [5, 2, 2, 2, 0]);
}
