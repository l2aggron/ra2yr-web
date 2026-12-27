import { expect, test } from 'bun:test';
import { ShpFile } from '@/data/ShpFile';
import { AMMO_IMAGE, pipImage, YR_PIPS_IMAGES, YR_PIPS2_IMAGES } from '@/engine/renderable/entity/occupantPips';
import { chevronFrame, HEALTH_LEVEL_TO_IMAGE } from '@/engine/renderable/entity/PipOverlay';
import { HealthLevel } from '@/game/gameobject/unit/HealthLevel';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';

const { dir } = locateGameRes();

// 2026-12-27: conqmd.mix began to mount before conquer.mix. Its purple man moved every later frame by
// one, and a nearly dead tank showed a green health bar, a wounded one the elite chevrons.
test.skipIf(!dir)('each retail pip frame is the right picture in the sheets of both games', async () => {
    const { vfs } = await loadHeadlessEngine(dir!);
    for (const mix of ['conqmd.mix', 'conquer.mix']) {
        const sheet = (name: string) => new ShpFile(vfs.getArchive(mix)!.openFile(name) as any);
        const pips = sheet('pips.shp'), pips2 = sheet('pips2.shp');
        const image = (frame: number) => pips.getImage(pipImage(pips, frame, YR_PIPS_IMAGES));
        // Health: a 2x2 block in the brightest colour of the green, yellow and red man.
        const colours = [HealthLevel.Green, HealthLevel.Yellow, HealthLevel.Red].map(level => HEALTH_LEVEL_TO_IMAGE.get(level)!).map(frame => {
            const { width, height, imageData } = image(frame);
            expect([width, height], `${mix} ${frame}`).toEqual([2, 2]);
            return new Set(imageData);
        });
        [7, 8, 10].forEach((man, i) => {
            const own = [7, 8, 10].map(other => [...colours[i]].filter(c => pips.getImage(other).imageData.includes(c)).length);
            expect(own.indexOf(Math.max(...own)), `${mix} health ${i}: ${own}`).toBe(i);
        });
        // One chevron for a veteran, three for an elite.
        expect([1, 2].map(level => image(chevronFrame(level))).map(({ width, height }) => [width, height])).toEqual([[8, 5], [8, 13]]);
        const ammo = pips2.getImage(pipImage(pips2, AMMO_IMAGE, YR_PIPS2_IMAGES));
        expect([ammo.width, ammo.height]).toEqual([4, 9]);
        // The next image has the same size but is the empty bar: the ammo bar has the green man's colours.
        const green = new Set([...pips2.getImage(7).imageData].filter(c => c && !pips2.getImage(6).imageData.includes(c)));
        expect([...ammo.imageData].some(c => green.has(c)), `${mix} ammo is green`).toBe(true);
    }
}, 120000);
