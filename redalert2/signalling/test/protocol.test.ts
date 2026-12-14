import { describe, expect, test } from 'bun:test';
import { CLOSE, MAX_FRAME_BYTES, parseClientFrame } from '../protocol';

const invite = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'invite', roomId: 'r' });
const response = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'join-response' });
const frame = (data: unknown) => JSON.stringify({ t: 'signal', data });

describe('parseClientFrame', () => {
    test('accepts the invite from the host and the join-response from the guest', () => {
        expect(parseClientFrame(frame(invite), 'host')).toEqual({ ok: true, data: invite });
        expect(parseClientFrame(frame(response), 'guest')).toEqual({ ok: true, data: response });
    });

    const bad: Array<[string, unknown, 'host' | 'guest', number]> = [
        ['binary', new Uint8Array([1, 2, 3]).buffer, 'host', CLOSE.UNSUPPORTED],
        ['not JSON', 'hello', 'host', CLOSE.POLICY],
        ['JSON but not an object', '[1]', 'host', CLOSE.POLICY],
        ['null', 'null', 'host', CLOSE.POLICY],
        ['another message type', JSON.stringify({ t: 'hello', data: invite }), 'host', CLOSE.POLICY],
        ['data not a string', frame(5), 'host', CLOSE.POLICY],
        ['no prefix', frame('hello'), 'host', CLOSE.POLICY],
        ['gzip prefix', frame('ra2lan:gzip:AAAA'), 'host', CLOSE.POLICY],
        ['payload not JSON', frame('ra2lan:json:{'), 'host', CLOSE.POLICY],
        ['payload version 2', frame('ra2lan:json:' + JSON.stringify({ version: 2, kind: 'invite' })), 'host', CLOSE.POLICY],
        ['wrong kind: host sends join-response', frame(response), 'host', CLOSE.POLICY],
        ['wrong kind: guest sends invite', frame(invite), 'guest', CLOSE.POLICY],
        ['payload an array', frame('ra2lan:json:[]'), 'host', CLOSE.POLICY],
    ];
    for (const [name, raw, role, code] of bad) {
        test(`AC-8: refuses ${name}`, () => {
            expect(parseClientFrame(raw as any, role)).toEqual({ ok: false, code });
        });
    }

    test('AC-7: a frame above the limit gets 1009, text or binary', () => {
        expect(parseClientFrame('x'.repeat(MAX_FRAME_BYTES + 1), 'host')).toEqual({ ok: false, code: CLOSE.TOO_LARGE });
        expect(parseClientFrame(new ArrayBuffer(MAX_FRAME_BYTES + 1), 'host')).toEqual({ ok: false, code: CLOSE.TOO_LARGE });
    });

    test('AC-7: the limit counts UTF-8 bytes, not characters', () => {
        const text = '\u00e9'.repeat(MAX_FRAME_BYTES / 2 + 1);
        expect(text.length).toBeLessThan(MAX_FRAME_BYTES);
        expect(parseClientFrame(text, 'host')).toEqual({ ok: false, code: CLOSE.TOO_LARGE });
    });
});
