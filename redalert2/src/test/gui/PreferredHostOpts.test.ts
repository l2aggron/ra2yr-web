import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MpDialogSettings } from '@/game/rules/MpDialogSettings';
import { PreferredHostOpts } from '@/gui/screen/mainMenu/lobby/PreferredHostOpts';

// Task skirmish-superweapons-default. Retail opens the skirmish lobby with the
// Superweapons box checked: RulesClass::RulesClass sets SuperWeaponsAllowed
// (Rules+0x14B9) to 1, Dialog::ReadMultiplayerDialogSettings (0x671EA0) keeps
// it unless [MultiplayerDialogSettings] has the key SuperWeaponsAllowed
// (string at 0x83CF94), InitRules copies it to the session flag and
// InitSkirmishDialogControls checks box 0x69A from that flag. ModEnc
// SuperWeaponsAllowed: default=yes.

// Retail rulesmd.ini [MultiplayerDialogSettings], lines 3017-3042, verbatim.
const RETAIL_SECTION = `[MultiplayerDialogSettings]
MinMoney=5000
Money=10000
MaxMoney=10000
MoneyIncrement=100
MinUnitCount=0
UnitCount=10
MaxUnitCount=10
TechLevel=10
GameSpeed=1
AIDifficulty=0
AIPlayers=0
BridgeDestruction=yes
ShadowGrow=no
Shroud=yes
Bases=yes
TiberiumGrows=yes
Crates=yes
CaptureTheFlag=no
HarvesterTruce=no
MultiEngineer=no
AlliesAllowed=no
ShortGame=yes
FogOfWar=no
MCVRedeploys=yes
AllyChangeAllowed=yes
`;

function readSettings(iniText: string): MpDialogSettings {
    return new MpDialogSettings().readIni(new IniFile(iniText).getOrCreateSection('MultiplayerDialogSettings'));
}

// The branch PregameController takes when it builds the skirmish lobby: a
// saved choice (StorageKey.PreferredGameOpts) wins, else the rules defaults.
function lobbyOpts(mpDialogSettings: MpDialogSettings, savedOpts?: string): PreferredHostOpts {
    const opts = new PreferredHostOpts();
    return savedOpts ? opts.unserialize(savedOpts) : opts.applyMpDialogSettings(mpDialogSettings);
}

describe('skirmish lobby Superweapons default (skirmish-superweapons-default)', () => {
    test('AC-1: with retail rules and no saved choice the lobby opens with Superweapons on', () => {
        expect(lobbyOpts(readSettings(RETAIL_SECTION)).superWeapons).toBe(true);
    });

    test('AC-2: [MultiplayerDialogSettings] SuperWeaponsAllowed=no turns the default off', () => {
        const settings = readSettings(RETAIL_SECTION + 'SuperWeaponsAllowed=no\n');
        expect(settings.superWeapons).toBe(false);
        expect(lobbyOpts(settings).superWeapons).toBe(false);
    });

    test('AC-3: the key SuperWeapons, which retail does not read, leaves the default on', () => {
        const settings = readSettings(RETAIL_SECTION + 'SuperWeapons=no\n');
        expect(settings.superWeapons).toBeUndefined();
        expect(lobbyOpts(settings).superWeapons).toBe(true);
    });

    test('AC-4: a saved lobby choice with Superweapons off wins over the on default, and survives a save round trip', () => {
        const saved = new PreferredHostOpts();
        saved.superWeapons = false;
        const restored = lobbyOpts(readSettings(RETAIL_SECTION), saved.serialize());
        expect(restored.superWeapons).toBe(false);
        expect(new PreferredHostOpts().unserialize(restored.serialize()).superWeapons).toBe(false);
    });

    test('AC-4: a saved lobby choice with Superweapons on stays on', () => {
        const saved = new PreferredHostOpts();
        saved.superWeapons = true;
        saved.shortGame = false;
        const restored = lobbyOpts(readSettings(RETAIL_SECTION + 'SuperWeaponsAllowed=no\n'), saved.serialize());
        expect(restored.superWeapons).toBe(true);
        expect(restored.shortGame).toBe(false);
    });
});
test('departure preferences survive storage and old or invalid fields reset them', () => {
    const old = '6;10000;10;1;1;1;1;0;2,3;0;1;0;0';
    const opts = new PreferredHostOpts();
    opts.applyGameOpts({ ...opts, leaveRule: 'noBuild', leaveVote: true } as any);
    expect(new PreferredHostOpts().unserialize(opts.serialize())).toMatchObject({ leaveRule: 'noBuild', leaveVote: true });
    for (const data of [old, old + ';bad;2']) {
        expect(opts.unserialize(data)).toMatchObject({ leaveRule: 'classic', leaveVote: false });
        expect([...opts.slotsClosed]).toEqual([2, 3]);
    }
});
