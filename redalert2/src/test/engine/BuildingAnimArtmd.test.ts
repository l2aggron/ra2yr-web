import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { IniFile } from '@/data/IniFile';
import { AnimationType } from '@/engine/renderable/entity/building/AnimationType';
import {
    BuildingAnimArtProps,
    animDepthOffset,
    animSortKey,
} from '@/engine/renderable/entity/building/BuildingAnimArtProps';

// Task yr-building-anims-missing, AC-1 ("every building type with an anim key"):
// the real retail `artmd.ini`, every section that declares a building anim slot,
// run through the same reader the game uses. The file is the gitignored retail
// decompile cache, so the suite skips (visibly) where it is not checked out.

const SLOT_KEY = /^(Idle|Active|Production|Special|Super)Anim(Two|Three|Four)?$/;
/** Retail's slot table has one idle slot (SPEC-BAL-14): the Two..Four keys are never read. */
const NEVER_READ = /^IdleAnim(Two|Three|Four)$/;

function artmdPath(): string | null {
    const relative = 'kflow/sources/gamemd-decompile/cache/artmd.ini';
    try {
        const commonDir = execFileSync('git',
            ['rev-parse', '--path-format=absolute', '--git-common-dir'],
            { cwd: import.meta.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const candidate = path.join(path.dirname(commonDir), relative);
        if (existsSync(candidate)) return candidate;
    } catch (error) {
        // No git, or not a checkout: fall through to the repo-relative guess.
        console.warn(`[BuildingAnimArtmd] git could not locate the main worktree: ${(error as Error).message}`);
    }
    const guess = path.resolve(import.meta.dir, '../../../..', relative);
    return existsSync(guess) ? guess : null;
}

const file = artmdPath();

const objectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
};

describe.skipIf(!file)('every building of the retail artmd.ini', () => {
    const art = file ? new IniFile(readFileSync(file, 'utf8')) : null;
    const buildings = art
        ? [...art.sections.keys()].filter((name) =>
            [...(art.getSection(name)?.entries.keys() ?? [])].some((key) => SLOT_KEY.test(key)))
        : [];

    test('the file really holds the building population (91 sections in the 2026-09 audit)', () => {
        expect(buildings.length).toBeGreaterThan(80);
    });

    test('every declared slot is read, except the IdleAnimTwo..Four keys retail never reads', () => {
        const missing: string[] = [];
        const extra: string[] = [];
        for (const name of buildings) {
            const section = art!.getSection(name)!;
            const props = new BuildingAnimArtProps();
            props.read(section as any, objectManager);
            const read = new Set<string>();
            props.getAll().forEach((slots: any[]) => slots.forEach((slot) => read.add(slot.name)));
            const declared = [...section.entries.entries()]
                .filter(([key]) => SLOT_KEY.test(key))
                .map(([key, value]) => ({ key, value: String(value) }));
            for (const { key, value } of declared) {
                const wanted = !NEVER_READ.test(key);
                if (wanted && !read.has(value)) missing.push(`${name}.${key}=${value}`);
                if (!wanted && read.has(value) && !declared.some((other) => other.value === value && !NEVER_READ.test(other.key))) {
                    extra.push(`${name}.${key}=${value}`);
                }
            }
        }
        expect(missing).toEqual([]);
        expect(extra).toEqual([]);
    });

    test('AC-R2 [NACNST] Active precedes the tied Idle and Production pair', () => {
        const props = new BuildingAnimArtProps();
        props.read(art!.getSection('NACNST') as any, objectManager);
        const slots = [AnimationType.ACTIVE, AnimationType.IDLE, AnimationType.PRODUCTION]
            .map(type => props.getByType(type)[0]);
        expect(slots.map(slot => animDepthOffset(slot))).toEqual([1, 2, 3]);
        expect(slots.map(slot => animDepthOffset(slot, undefined, true))).toEqual([1, 3, 2]);
    });

    test('SPEC-BAL-15: a slot Position never decides between two slots of one building', () => {
        // Retail adds the slot's Position to its Y-sort (0x451890, 0x422BC0); assignDepthRanks
        // leaves it out. That is the same order only while no building with two slots declares one.
        const shifted: string[] = [];
        for (const name of buildings) {
            const props = new BuildingAnimArtProps();
            props.read(art!.getSection(name) as any, objectManager);
            const slots = [...props.getAll().values()].flat()
                .filter((slot) => slot.type !== AnimationType.BUILDUP && slot.type !== AnimationType.UNBUILD);
            for (const slot of slots) {
                if (slot.offset!.x || slot.offset!.y) shifted.push(`${name}: ${slots.length} slot`);
            }
        }
        expect(shifted).toEqual(['GAHPAD: 1 slot']);
    });

    test('AC-R6 every slot stays on its side of the body within one tile', () => {
        const wrong: string[] = [];
        for (const name of buildings) {
            const props = new BuildingAnimArtProps();
            props.read(art!.getSection(name) as any, objectManager);
            props.getAll().forEach((slots: any[]) => slots.forEach((slot) => {
                const key = animSortKey(slot);
                const expected = slot.type === AnimationType.BUILDUP || slot.type === AnimationType.UNBUILD
                    ? 0
                    : (key < 0 ? -1 : 1);
                for (const replayed of [false, true]) {
                    const depth = animDepthOffset(slot, undefined, replayed);
                    if (Math.sign(depth) !== expected || Math.abs(depth) >= 157) {
                        wrong.push(`${name}.${slot.name}: key ${key}, replayed ${replayed}, depth ${depth}`);
                    }
                }
            }));
        }
        expect(wrong).toEqual([]);
    });
});
