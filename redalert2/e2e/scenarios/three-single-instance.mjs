// three-single-instance — the app boots with ONE copy of Three.js (SPEC-BUN-1).
//
//   AC-7  WHEN the app boots on the dev server THE browser console SHALL hold
//         no `Multiple instances of Three.js` warning.
//
// Three prints that warning when a second copy finds `window.__THREE__` already
// set. `three.meshline`'s UMD wrapper calls `require('three')`, which three's
// `exports` maps to `build/three.cjs`, while the app imports
// `build/three.module.js`; the `/^three$/` alias in `vite.config.ts` sends both
// to the module build. The listener is attached BEFORE the first navigation
// (`boot = 'none'`), so a warning printed during module evaluation is seen.
//
// No game runs, so there is no game speed and nothing to frame or caption: the
// whole check is the console of a boot to the main menu. Run without a
// recording (`E2E_VIDEO=0`); the evidence is the count this prints.
import { toMenu } from '../lib/browser.mjs';

export const description = 'The app boots to the main menu with one copy of Three.js: no "Multiple instances" warning (SPEC-BUN-1, AC-7)';
export const boot = 'none';

const WARNING = /Multiple instances of Three\.js/;
/** Late chunks (the game screen's lazy imports) may evaluate after the menu shows. */
const SETTLE_MS = 5000;

export async function run({ page, expect, log }) {
    const warnings = [];
    let messages = 0;
    page.on('console', (message) => {
        messages++;
        const text = message.text();
        if (WARNING.test(text)) warnings.push(text.slice(0, 200));
    });
    const menu = await toMenu(page);
    log(`  menu: ${menu.slice(0, 100)}`);
    await page.waitForTimeout(SETTLE_MS);
    const revision = await page.evaluate(() => window.__THREE__ ?? null);
    log(`  console messages seen: ${messages}; three revision ${revision}; warnings: ${warnings.length}`);
    expect(messages > 0, 'AC-7: the console listener saw the boot (it is not deaf)', { messages });
    expect(revision !== null, 'AC-7: a copy of Three.js registered itself on window.__THREE__', { revision });
    expect(warnings.length === 0, 'AC-7: the boot printed no "Multiple instances of Three.js" warning', { warnings });
}
