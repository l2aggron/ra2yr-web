import { expect, test } from 'bun:test';
import * as match from './botMatch.mjs';

for (const lost of [null, new Error('page.evaluate: Execution context was destroyed')]) {
    test(`bot poll reports reload and last tick for ${lost ?? 'missing tap'}`, async () => {
        const read = async () => {
            if (lost) throw lost;
            return null;
        };
        await expect(match.pollBotState(read, 4907)).rejects.toThrow(/reload.*4907/i);
    });
}
