import { expect, test } from 'bun:test';
import { Parser } from './Parser';
import { Serializer } from './Serializer';

test('AC-18 preserve old option tails and carry the host rule and vote', () => {
    const parser = new Parser();
    const serializer = new Serializer();
    const old = '0,0,0,10000,0,1,1,0,1,1,1,0,,2,0,55,test.map,,1,0,0,old,tail:human,0,0,0,0,0,0,0:@:1,1,1,1,1,';
    const opts = parser.parseOptions(old);
    expect(opts.leaveRule).toBeUndefined();
    expect(opts.leaveVote).toBeUndefined();
    expect(serializer.serializeOptions(opts)).toBe(old);
    for (const leaveRule of ['classic', 'strongest', 'weakest', 'noBuild'] as const) {
        for (const leaveVote of [true, false]) {
            const part = 'leave=' + leaveRule + (leaveVote ? '+vote' : '');
            const wire = serializer.serializeOptions({ ...opts, leaveRule, leaveVote });
            expect(wire).toBe(old.replace('old,tail', part + ',old,tail'));
            expect(parser.parseOptions(old.replace('tail', part + ',tail'))).toMatchObject({ leaveRule, leaveVote, unknown: 'old,tail' });
        }
    }
    expect(() => parser.parseOptions(old.replace('tail', 'leave=other'))).toThrow();
});
