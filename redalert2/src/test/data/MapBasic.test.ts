// scenario-load AC-1: the [Basic] reader exposes every key that retail
// ScenarioClass::ReadMapINI 0x689E90 reads, plus Player, with retail's
// defaults, and clamps CarryOverMoney to at most 1.0 (SPEC-HSCN-14).
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapBasic } from '@/data/map/MapBasic';

const read = (text: string) => new MapBasic().read(new IniFile(text).getSection('Basic'));

describe('MapBasic (AC-1)', () => {
    test('an absent key takes the retail default', () => {
        const basic = read('[Basic]\nName=Test map\n');
        expect({ ...basic }).toEqual({
            nextScenario: '', altNextScenario: '',
            intro: '', brief: '', win: '', lose: '', action: '', postScore: '', preMapSelect: '',
            multiplayerOnly: false, timerInherit: false, endOfGame: false,
            theme: '', newIniFormat: 0, carryOverMoney: 0, carryOverCap: 0,
            skipScore: false, oneTimeOnly: false, skipMapSelect: false,
            truckCrate: false, trainCrate: false, fillSilos: false, ignoreGlobalAITriggers: false,
            percent: 0, startingDropships: 0, allowableUnits: [], allowableUnitMaximums: [],
            tiberiumGrowthEnabled: true, veinGrowthEnabled: true, iceGrowthEnabled: true,
            tiberiumDeathToVisceroid: true, freeRadar: false,
            homeCell: 699, altHomeCell: 699, civEvac: false, player: '',
        });
    });

    test('a map with no [Basic] section takes every default', () => {
        expect({ ...new MapBasic().read(undefined) }).toEqual({ ...new MapBasic() });
    });

    test('every key is read with its type', () => {
        const basic = read([
            '[Basic]',
            'NextScenario=GDI2A.map', 'AltNextScenario=GDI9C.MAP',
            'Intro=I1', 'Brief=S06_F00e', 'Win=W1', 'Lose=L1', 'Action=A1', 'PostScore=P1', 'PreMapSelect=M1',
            'MultiplayerOnly=1', 'TimerInherit=yes', 'EndOfGame=true', 'Theme=No theme', 'NewINIFormat=4',
            'CarryOverMoney=0.25', 'CarryOverCap=5000', 'SkipScore=yes', 'OneTimeOnly=yes', 'SkipMapSelect=yes',
            'TruckCrate=yes', 'TrainCrate=yes', 'FillSilos=yes', 'IgnoreGlobalAITriggers=yes',
            'Percent=50', 'StartingDropships=3', 'AllowableUnits=E1,HTNK', 'AllowableUnitMaximums=2,4',
            'TiberiumGrowthEnabled=no', 'VeinGrowthEnabled=no', 'IceGrowthEnabled=no', 'TiberiumDeathToVisceroid=no',
            'FreeRadar=yes', 'HomeCell=0', 'AltHomeCell=7', 'CivEvac=yes', 'Player=Russians',
        ].join('\n'));
        expect({ ...basic }).toEqual({
            nextScenario: 'GDI2A.map', altNextScenario: 'GDI9C.MAP',
            intro: 'I1', brief: 'S06_F00e', win: 'W1', lose: 'L1', action: 'A1', postScore: 'P1', preMapSelect: 'M1',
            multiplayerOnly: true, timerInherit: true, endOfGame: true,
            theme: 'No theme', newIniFormat: 4, carryOverMoney: 0.25, carryOverCap: 5000,
            skipScore: true, oneTimeOnly: true, skipMapSelect: true,
            truckCrate: true, trainCrate: true, fillSilos: true, ignoreGlobalAITriggers: true,
            percent: 50, startingDropships: 3, allowableUnits: ['E1', 'HTNK'], allowableUnitMaximums: [2, 4],
            tiberiumGrowthEnabled: false, veinGrowthEnabled: false, iceGrowthEnabled: false,
            tiberiumDeathToVisceroid: false, freeRadar: true,
            homeCell: 0, altHomeCell: 7, civEvac: true, player: 'Russians',
        });
    });

    test('CarryOverMoney of 1.0 or more is clamped to 1.0', () => {
        expect(read('[Basic]\nCarryOverMoney=2.5\n').carryOverMoney).toBe(1);
        expect(read('[Basic]\nCarryOverMoney=1.0\n').carryOverMoney).toBe(1);
        expect(read('[Basic]\nCarryOverMoney=0.5\n').carryOverMoney).toBe(0.5);
    });

    test('Player keeps at most 19 characters (a 0x14 GetString buffer)', () => {
        expect(read('[Basic]\nPlayer=ABCDEFGHIJKLMNOPQRSTUVWXYZ\n').player).toBe('ABCDEFGHIJKLMNOPQRS');
    });
});
