import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import * as data from './CampaignData';

const ini = (n: number) => new IniFile({ Test: { Key: String(n) } });

test('fixture AC-46 checks each source including a changed map byte', () => {
    const make = (changed: number) => {
        const part = (n: number) => ini(Number(n === changed));
        return data.campaignData(new Uint8Array([Number(changed === 0)]),
            part(1), part(2), part(3), part(4), [part(5)], part(6)).dataDigest;
    };
    for (let i = 0; i <= 6; i++) expect(make(i)).not.toBe(make(-1));
});

test('fixture two games share engine inputs without sharing synthesized sections', () => {
    const rules = ini(1), art = ini(2), ai = ini(3);
    const load = () => data.campaignData(new Uint8Array([1]), rules, art, ai, ini(4), [], ini(5));
    const first = load();
    first.rules.getOrCreateSection('Generated');
    first.art.getOrCreateSection('Generated');
    expect(load().dataDigest).toBe(first.dataDigest);
});

test('fixture part boundaries affect the digest', () => {
    const digest = (a: string, b: string) => data.digestParts([a, b]);
    expect(digest('ab', 'c')).not.toBe(digest('a', 'bc'));
});
