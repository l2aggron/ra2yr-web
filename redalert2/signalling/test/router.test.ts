import { describe, expect, test } from 'bun:test';
import { createHostRoom, routeRequest } from '../router';

const ORIGINS = ['https://play.example'];
const req = (path: string, extra: Partial<{ upgrade: string | null; origin: string | null; method: string }> = {}) => ({
    method: 'GET', path, upgrade: 'websocket', origin: 'https://play.example', ...extra,
});

describe('routeRequest', () => {
    test('AC-12: routes the two paths', () => {
        expect(routeRequest(req('/v1/host'), ORIGINS)).toEqual({ kind: 'host' });
        expect(routeRequest(req('/v1/join/ab3-k9x'), ORIGINS)).toEqual({ kind: 'join', code: 'AB3K9X' });
    });
    const errors: Array<[string, ReturnType<typeof req>, number]> = [
        ['unknown path', req('/v2/host'), 404],
        ['unknown deep path', req('/v1/host/extra'), 404],
        ['POST', req('/v1/host', { method: 'POST' }), 404],
        ['no Upgrade header', req('/v1/host', { upgrade: null }), 426],
        ['Upgrade of another kind', req('/v1/host', { upgrade: 'h2c' }), 426],
        ['foreign Origin', req('/v1/host', { origin: 'https://evil.example' }), 403],
        ['missing Origin', req('/v1/host', { origin: null }), 403],
        ['prefix of an allowed Origin', req('/v1/host', { origin: 'https://play.example.evil.com' }), 403],
        ['short code', req('/v1/join/ABC'), 400],
        ['code with the symbol 0', req('/v1/join/AB30CD'), 400],
        ['code with a bad escape', req('/v1/join/%E0%A4%A'), 400],
        ['empty code', req('/v1/join/'), 400],
    ];
    for (const [name, request, status] of errors) {
        test(`AC-12: ${name} answers ${status}`, () => {
            expect(routeRequest(request, ORIGINS)).toEqual({ kind: 'error', status, body: expect.any(String) });
        });
    }
    test('AC-12: the order is 404, then 426, then 403, then 400', () => {
        expect((routeRequest(req('/nope', { upgrade: null, origin: 'x' }), ORIGINS) as any).status).toBe(404);
        expect((routeRequest(req('/v1/join/x', { upgrade: null, origin: 'x' }), ORIGINS) as any).status).toBe(426);
        expect((routeRequest(req('/v1/join/x', { origin: 'x' }), ORIGINS) as any).status).toBe(403);
    });
    test('an empty allow list refuses every browser', () => {
        expect((routeRequest(req('/v1/host'), []) as any).status).toBe(403);
    });
});

describe('createHostRoom', () => {
    const codes = () => {
        let n = 0;
        return () => `CODE${++n}`;
    };
    test('AC-13: retries a new code on 409, at most 3 attempts in all', async () => {
        const tried: string[] = [];
        const result = await createHostRoom(codes(), async (code) => {
            tried.push(code);
            return { status: 409 };
        });
        expect(tried).toEqual(['CODE1', 'CODE2', 'CODE3']);
        expect(result).toEqual({ ok: false, status: 503 });
    });
    test('AC-13: stops at the first success and returns its code', async () => {
        const tried: string[] = [];
        const result = await createHostRoom(codes(), async (code) => {
            tried.push(code);
            return { status: tried.length < 2 ? 409 : 101 };
        });
        expect(tried).toEqual(['CODE1', 'CODE2']);
        expect(result).toEqual({ ok: true, code: 'CODE2', status: 101 });
    });
    test('another status is returned as it is, without a retry', async () => {
        const tried: string[] = [];
        const result = await createHostRoom(codes(), async (code) => {
            tried.push(code);
            return { status: 500 };
        });
        expect(tried).toHaveLength(1);
        expect(result).toEqual({ ok: false, status: 500 });
    });
});
