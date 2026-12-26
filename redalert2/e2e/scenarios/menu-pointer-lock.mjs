// E2E_GAME_SPEED=6 bun run e2e menu-pointer-lock
import { lockPointer } from '../lib/layout.mjs';
import { domCaption } from '../lib/lan.mjs';

export const description = 'SPEC-PTR-13 | Open the sidebar menu, visit Options and resume under pointer lock';

const read = page => page.evaluate(() => {
    const { gameScreen: { menu, pointer, playerUi }, game } = window.__ra2debug;
    return {
        locked: pointer.getPointerLock().isActive(),
        visible: pointer.getSprite().isVisible(),
        position: pointer.getPosition(),
        sprite: pointer.getSprite().getPosition(),
        screen: menu.controller.getCurrentScreenType(),
        world: playerUi.worldInteraction.isEnabled(),
        tick: game.currentTick,
    };
});

const button = async (page, key) => {
    const label = await page.evaluate(key => window.__ra2debug.gameScreen.strings.get(key), key);
    return page.locator('.menu-button').and(page.getByText(label, { exact: true }));
};

// As in pointer-lock-jump, place the logical cursor independently of the CDP mouse.
// A zero-delta move updates the sprite and hit test before a real down/up pair.
async function aim(page, key) {
    const box = key ? await (await button(page, key)).boundingBox() : null;
    if (key && !box) throw new Error('Missing menu button ' + key);
    await page.evaluate(box => {
        const { hud, pointer } = window.__ra2debug.gameScreen;
        const canvas = document.pointerLockElement;
        const rect = canvas.getBoundingClientRect();
        const pos = pointer.getPosition();
        if (box) {
            pos.x = (box.x + box.width / 2 - rect.left) * canvas.clientWidth / rect.width;
            pos.y = (box.y + box.height / 2 - rect.top) * canvas.clientHeight / rect.height;
        } else {
            const opt = hud.getImage('optbtn.shp');
            const nod = hud.sideType === 1;
            pos.x = hud.viewport.width - hud.sidebarWidth + (nod ? 14 : 12)
                + hud.getImage('diplobtn.shp').width + opt.width / 2;
            pos.y = hud.getImage('credits.shp').height + (nod ? 5 : 4) + opt.height / 2;
        }
        canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    }, box);
    await page.waitForTimeout(500);
}

async function click(page) {
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(500);
}

export async function run({ page, config, expect }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    await domCaption(page, 'AC-6 | Open the menu with the sidebar button');
    await page.mouse.move(500, 300, { steps: 40 });
    expect(await lockPointer(page), 'Canvas holds the lock');
    await aim(page);
    const before = await read(page);
    await click(page);
    const home = await read(page);
    expect(home.screen === 0 && home.locked && home.visible && !home.world,
        'Home keeps the drawn cursor and blocks world input', home);
    expect(before.visible && ['position', 'sprite'].every(k =>
        before[k].x === home[k].x && before[k].y === home[k].y),
        'Opening Home leaves the drawn cursor in place', { before, home });

    await domCaption(page, 'Options | Release the lock for HTML controls');
    await aim(page, 'GUI:Options');
    await click(page);
    const options = await read(page);
    expect(options.screen === 4 && !options.locked && !options.world, 'Options releases the lock', options);

    await domCaption(page, 'Back | Restore the drawn cursor on Home');
    await (await button(page, 'GUI:Back')).click();
    await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 5000 });
    const back = await read(page);
    expect(back.screen === 0 && back.locked && back.visible && !back.world, 'Home restores the lock', back);

    await domCaption(page, 'Resume | Return to the running game');
    await aim(page, 'GUI:ResumeMission');
    await click(page);
    const resumed = await read(page);
    expect(resumed.screen === undefined && resumed.world && resumed.locked && resumed.tick > back.tick,
        'Resume closes the menu and restarts the game clock', resumed);
}
