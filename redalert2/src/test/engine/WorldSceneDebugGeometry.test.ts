import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

// Task yr-desktop-scroll-artifacts, AC-2: the world scene contains no
// `THREE.AxesHelper`.
//
// A debug `AxesHelper` sat at the world origin in `WorldScene.create3DObject`
// and was removed in round 1; the live traverse that found it back then lived
// in a session scratchpad and evaporated with the session. This pins both
// halves of the check the task doc claims:
//
//  1. statically -- no non-test file under `src/` so much as names
//     `AxesHelper`, so no code path can put the cross back (a lazily created
//     helper behind a flag would still fail here);
//  2. dynamically -- a real `WorldScene`, built through its own factory and
//     initialised through `create3DObject()`, holds no object of that type.
//
// The live counterpart (a traverse of the running game's scene) is the
// `scroll-stripe-pixel-grid` scenario's AC-2 phase.

const { WorldScene } = await import('@/engine/renderable/WorldScene');
const { BoxedVar } = await import('@/util/BoxedVar');
const { ShadowQuality } = await import('@/engine/renderable/entity/unit/ShadowQuality');

// The world viewport a 1366x768 window gives at UI scale 1 -- the size the
// scenario measures at, so both halves talk about the same rect.
const VIEWPORT = { x: 0, y: 0, width: 1184, height: 642 };

const SRC_ROOT = fileURLToPath(new URL('../../', import.meta.url));
// `src/test` by PATH, not by name: a `src/engine/.../test/` helper directory
// would otherwise be skipped silently and could hide an AxesHelper from the
// sweep. `node_modules` is skipped wherever it appears, because a vendored copy
// is not ours to fix.
const TEST_ROOT = join(fileURLToPath(new URL('../../', import.meta.url)), 'test');
const SKIP_DIR_NAMES = new Set(['node_modules']);
const SOURCE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs)$/;

/** Every source file under `src/`, excluding `src/test/`. */
function sourceFiles(dir: string, found: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
            if (SKIP_DIR_NAMES.has(entry) || path === TEST_ROOT) continue;
            sourceFiles(path, found);
        } else if (SOURCE_EXTENSIONS.test(entry)) {
            found.push(path);
        }
    }
    return found;
}

describe('no debug geometry in the world scene (AC-2)', () => {
    test('no source file outside src/test names AxesHelper', () => {
        const files = sourceFiles(SRC_ROOT);
        // A sweep that walked nothing would pass vacuously; WorldScene.ts alone
        // is enough to prove the walk reached the engine.
        expect(files.length).toBeGreaterThan(100);
        expect(files.some((path) => path.endsWith(`engine${sep}renderable${sep}WorldScene.ts`))).toBe(true);

        const offenders = files.filter((path) => readFileSync(path, 'utf8').includes('AxesHelper'))
            .map((path) => relative(SRC_ROOT, path));
        expect(offenders).toEqual([]);
    });

    test('a real WorldScene holds no AxesHelper after create3DObject()', () => {
        const scene = WorldScene.factory(
            VIEWPORT,
            new BoxedVar(false),
            new BoxedVar(ShadowQuality.Off),
        );
        scene.create3DObject();

        const types: string[] = [];
        scene.scene.traverse((object: THREE.Object3D) => { types.push(object.type); });
        // The traverse has to have seen the scene the factory built: the camera
        // and the lights `create3DObject` adds are the floor.
        expect(types.length).toBeGreaterThan(2);
        expect(types.filter((type) => type === 'AxesHelper')).toEqual([]);
    });
});
