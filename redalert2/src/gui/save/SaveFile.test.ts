import { describe, expect, test } from 'bun:test';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';
import * as file from './SaveFile';
import { VERSION, type Snapshot } from '@/game/snapshot';

const entry = { scenario: 'test.map', speed: 6, difficulty: 1 as const, carryOver: { globals: [0, 49] } };
const header = { kind: 'snapshot' as const, name: 'test', savedAt: 1, gameId: 'a-1', timestamp: 1000,
    tick: 5, entry, engineVersion: 'dev', stateVersion: STATE_VERSION, dataDigest: 'abcd1234' };
const body = { snapshot: { tick: 5, version: VERSION, objects: [] } as unknown as Snapshot, ui: { speed: 4 } };

function raw(change = {}, version = 1, length?: number) {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...header, ...change }));
    const prefix = new DataView(new ArrayBuffer(10));
    prefix.setUint32(0, 0x52325356);
    prefix.setUint16(4, version, true);
    prefix.setUint32(6, length ?? bytes.length, true);
    return new Blob([prefix.buffer, bytes, 'unread']);
}

describe('R2SV', () => {
    for (const [field, value] of Object.entries({
        name: 'a'.repeat(81), gameId: '../a', timestamp: 1001, tick: -1, kind: 'other', extra: true,
        engineVersion: 3, stateVersion: -1, dataDigest: 'xyz', savedAt: -1,
    })) test(field, async () => expect((await file.readHeader(raw({ [field]: value }))).status).toBe('bad'));
    for (const [field, value] of Object.entries({
        scenario: 'https://x.map', speed: 7, difficulty: 3, carryOver: { globals: [50] }, campaignId: 1, extra: true,
    })) test('entry.' + field, async () =>
        expect((await file.readHeader(raw({ entry: { ...entry, [field]: value } }))).status).toBe('bad'));
    test('bounds and framing', async () => {
        const huge = raw();
        Object.defineProperty(huge, 'size', { value: 256 * 1024 ** 2 + 1 });
        for (const blob of [huge, raw({}, 1, 65537), raw({ timestamp: 2 ** 32 * 1000 }),
            raw({ timestamp: -1000 }), raw({ kind: 'start' }), new Blob(['wrong magic'])]) {
            expect((await file.readHeader(blob)).status).toBe('bad');
        }
    });
    test('obsolete', async () => {
        for (const blob of [raw({}, 2), raw({ stateVersion: STATE_VERSION + 1 })])
            expect((await file.readHeader(blob)).status).toBe('obsolete');
    });
    test('header slices exclude the body', async () => {
        const blob = raw();
        const slice = blob.slice.bind(blob);
        blob.slice = (start, end) => {
            expect(end).toBeLessThanOrEqual(blob.size - 6);
            return slice(start, end);
        };
        blob.arrayBuffer = async () => { throw Error('whole file'); };
        expect((await file.readHeader(blob)).status).toBe('ok');
    });
    test('snapshot and start round trip', async () => {
        for (const kind of ['start', 'snapshot'] as const) {
            const data = kind === 'start' ? undefined : body;
            const bytes = await file.writeSave({ ...header, kind }, data);
            const result = await file.readHeader(new Blob([bytes]));
            if (result.status !== 'ok') throw Error(result.status);
            expect(result.header).toEqual({ ...header, kind });
            expect(await result.readBody()).toEqual(data);
        }
    });
    test('invalid runtime speed', async () => {
        const bytes = await file.writeSave(header, { ...body, ui: { speed: -1 } });
        const result = await file.readHeader(new Blob([bytes]));
        if (result.status !== 'ok') throw Error(result.status);
        await expect(result.readBody()).rejects.toThrow('speed');
    });
});
