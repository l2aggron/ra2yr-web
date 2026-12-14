// yr-port 1.10b campaign-money-delta, AC-1 and AC-7: [General] CampaignMoneyDeltaEasy/Hard
// are read as integers (defaults 5000 / -5000, the RulesClass ctor values) and reach the start credits of a campaign house
// (0x500B40, c:217006-217030; spec kflow/specs/houses-scenario.md SPEC-HSCN-8).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';
import { campaignGame, campaignMap } from '@/test/support/campaignMap';

const TIMEOUT_MS = 120_000;

// Keys that GeneralRules.readIni refuses to go without (scaffolding).
const REQUIRED = [
    'NormalTargetingDelay=15', 'ParadropPlane=PDPLANE', 'PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR',
    'PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP', 'PrerequisiteBarracks=NAHAND,GAPILE,YABRCK',
    'PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS', 'PrerequisiteTech=GATECH,NATECH,YATECH',
    'PrerequisiteProc=GAREFN,NAREFN,YAREFN',
].join('\n');

function general(text: string): GeneralRules {
    const rules = new GeneralRules();
    rules.readIni(new IniFile(`[General]\n${REQUIRED}\n${text}\n`).getSection('General') as any);
    return rules;
}

describe('GeneralRules campaign money deltas', () => {
    test('AC-1: both keys are integers, defaults 5000 / -5000 (RulesClass ctor)', () => {
        // ReadInt defaults to the field's current value; the ctor sets +0xDFC = 5000 and
        // +0xE00 = -5000 (gamemd.exe.asm:1062361-1062362).
        expect(general('').campaignMoneyDeltaEasy).toBe(5000);
        expect(general('').campaignMoneyDeltaHard).toBe(-5000);
        const rules = general('CampaignMoneyDeltaEasy=2500\nCampaignMoneyDeltaHard=-1000');
        expect(rules.campaignMoneyDeltaEasy).toBe(2500);
        expect(rules.campaignMoneyDeltaHard).toBe(-1000);
    });
});

const gameRes = locateGameRes();
const run = gameRes.dir ? describe : describe.skip;

const HOUSES = [
    '[Houses]', '0=Americans', '1=Russians',
    // The PlayerControl key sits on Americans, NOT on the Player= house (Russians), so the
    // delta follows the section key (house+0x1ED, c:217007-217008), not the local player.
    '[Americans]', 'Country=Americans', 'Credits=100', 'PlayerControl=yes',
    '[Russians]', 'Country=Russians', 'Credits=100', 'PlayerControl=no',
].join('\n');
const DELTAS = '[General]\nCampaignMoneyDeltaEasy=4000\nCampaignMoneyDeltaHard=-20000\n';

run('campaign start credits through Game.init', () => {
    async function credits(slider: 0 | 1 | 2) {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const map = campaignMap(engine, 'Player=Russians', HOUSES + '\n' + DELTAS);
        const game = await campaignGame(map, 'Russians', 'money-delta', 1_765_670_400_000, slider);
        return [game.getPlayerByName('Russians').credits, game.getPlayerByName('Americans').credits];
    }

    test('AC-7: slider 0 adds the Easy delta to the PlayerControl house, not the Player= house', async () => {
        expect(await credits(0)).toEqual([10000, 10000 + 4000]);
    }, TIMEOUT_MS);

    test('AC-7: slider 1 adds no delta', async () => {
        expect(await credits(1)).toEqual([10000, 10000]);
    }, TIMEOUT_MS);

    test('AC-7: slider 2 adds the Hard delta and floors at 0', async () => {
        expect(await credits(2)).toEqual([10000, 0]);
    }, TIMEOUT_MS);
});
