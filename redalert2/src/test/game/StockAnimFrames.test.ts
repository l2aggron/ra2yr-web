import { expect, test } from 'bun:test';
import { getAnimDurationTicks } from '@/game/art/animDuration';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';

const { dir, searched } = locateGameRes();
if (!dir) console.warn('Skipping stock animation headers, gameres-export missing', searched);

test.skipIf(!dir)('AC-4 simulation lengths match stock SHP headers', async () => {
    const { vfs } = await loadHeadlessEngine(dir!);
    const frames = { VIRUSD: 35, GENDEATH: 60, BRUTDIE: 60, PDFXCLD: 60, PDFXLOC: 21,
        WCCLOUD1: 59, WCCLOUD2: 60, WCCLOUD3: 60 };
    for (const [imageName, expected] of Object.entries(frames)) {
        const bytes = vfs.openFile(imageName.toLowerCase() + '.shp').getBytes();
        const count = new DataView(bytes.buffer, bytes.byteOffset).getUint16(6, true);
        expect({ imageName, count }).toEqual({ imageName, count: expected });
        expect(getAnimDurationTicks({ imageName, art: { getNumber: () => 900 } })).toBe(count);
    }
});
