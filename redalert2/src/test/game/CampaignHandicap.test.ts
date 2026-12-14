// yr-port 1.10 difficulty, AC-4..AC-8: a campaign house takes its difficulty
// index from the slider and the retail campaign branch of AssignHandicap
// (0x4F6EC0, c:208997-209007). Spec: kflow/specs/difficulty.md SPEC-DIFF-14,
// kflow/specs/houses-scenario.md SPEC-HSCN-38..40.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { Country } from '@/game/Country';
import { CountryRules } from '@/game/rules/CountryRules';
import { PlayerFactory } from '@/game/player/PlayerFactory';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';
import { campaignGame as campaignGameOn, campaignMap } from '@/test/support/campaignMap';

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
const run = gameRes.dir ? describe : describe.skip;

/** A country with Firepower=1.5 and ROF=1.5, to show the campaign branch drops the country term. */
function country(): Country {
    const ini = '[Americans]\nUIName=Name:Americans\nSide=GDI\nMultiplay=yes\nFirepower=1.5\nROF=1.5\n';
    return new Country(new CountryRules(0 as any).readIni(new IniFile(ini).getSection('Americans') as any) as any);
}

const SECTIONS = [
    { firePower: 1.25, rof: 0.5 },
    { firePower: 1.5, rof: 1 },
    { firePower: 2, rof: 1.5 },
];

function factory(): PlayerFactory {
    const rules = {
        difficulty: SECTIONS,
        ai: { compEasyBonus: false },
        iq: { maxIqLevels: 5 },
        mpDialogSettings: { techLevel: 10 },
        general: { maximumQueuedObjects: 5 },
        countryRules: new Map(),
        colors: new Map(),
    };
    return new PlayerFactory(rules, { humanPlayers: [], aiPlayers: [] }, []);
}

describe('campaign AssignHandicap branch', () => {
    for (const d of [0, 1, 2] as const) {
        test(`AC-7 AC-8: index ${d} copies ROF[d] and FirePower[d], with no country term`, () => {
            const house = factory().createCombatant('h', country(), undefined, 'Gold', true, undefined, undefined, undefined, d);
            expect(house.difficultyIndex).toBe(d);
            expect(house.rofMultiplier).toBe(SECTIONS[d].rof);
            expect(house.firepowerMultiplier).toBe(SECTIONS[d].firePower);
        });
    }

    test('AC-9: with no campaign index the multiplayer branch still multiplies by the country', () => {
        const house = factory().createCombatant('h', country(), 1, 'Gold', false, undefined);
        expect(house.difficultyIndex).toBe(1);
        expect(house.rofMultiplier).toBe(1.5);
        expect(house.firepowerMultiplier).toBe(2.25);
    });
});

const HOUSES = [
    '[Houses]', '0=Americans', '1=Russians', '2=Rebels',
    '[Americans]', 'Country=Americans', 'PlayerControl=no',
    '[Russians]', 'Country=Russians', 'PlayerControl=yes',
    '[Rebels]', 'Country=Russians', 'PlayerControl=yes',
].join('\n');

run('campaign house index from the slider', () => {
    async function game(player: string, houses: string, slider: 0 | 1 | 2) {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const map = campaignMap(engine, `Player=${player}`, houses);
        return campaignGameOn(map, player, 'difficulty-handicap', 1_765_670_400_000, slider);
    }
    const indexOf = (g: any, name: string) => g.getPlayerByName(name).difficultyIndex;

    for (const s of [0, 1, 2] as const) {
        test(`AC-4 AC-5: slider ${s}: PlayerControl=yes takes ${s}, the others ${2 - s}`, async () => {
            const g = await game('Russians', HOUSES, s);
            expect(indexOf(g, 'Russians')).toBe(s);
            // A computer house with PlayerControl=yes is a PlayerControl house too (c:216925).
            expect(indexOf(g, 'Rebels')).toBe(s);
            expect(indexOf(g, 'Americans')).toBe(2 - s);
            // The multipliers are the section's own, with no country term (AC-7, AC-8).
            for (const name of ['Russians', 'Americans']) {
                const p = g.getPlayerByName(name);
                expect(p.rofMultiplier).toBe(g.rules.difficulty[p.difficultyIndex].rof);
                expect(p.firepowerMultiplier).toBe(g.rules.difficulty[p.difficultyIndex].firePower);
            }
        }, TIMEOUT_MS);
    }

    test('AC-6: a player house without PlayerControl=yes takes 2 - s', async () => {
        const g = await game('Americans', HOUSES, 0);
        expect(g.getPlayerByName('Americans').isAi).toBe(false);
        expect(indexOf(g, 'Americans')).toBe(2);
        expect(indexOf(g, 'Russians')).toBe(0);
    }, TIMEOUT_MS);
});
