import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { SuperWeaponRules } from '@/game/rules/SuperWeaponRules';
import { TechnoRules } from '@/game/rules/TechnoRules';

// Task yr-missing-yr-sounds, group A: the sound keys as retail rulesmd.ini spells them
// (kflow/sources/gamemd-decompile/cache/rulesmd.ini: [AudioVisual] 722/724/727/729,
// [ForceShieldSpecial] 30882-30883, [ROBO] 7440, [SMIN] 9074), trailing comments included.
const INI = `
[AudioVisual]
PsychicDominatorActivateSound=PsychicDominatorActivate
PsychicRevealActivateSound=PsychicRevealActivate
EnterGrinderSound= GrinderGrinding	; default sound to play when a unit enters the grinder building
EnterBioReactorSound= BioReactorEnter	; default sound to play when a unit enters the bio reactor building
[ForceShieldSpecial]
Type=ForceShield
SpecialSound=ForceShieldFading;gs wildcard sound hook.
StartSound=ForceShieldStarting;gs no anim to hook this on to, so hook it here.
[IronCurtainSpecial]
Type=IronCurtain
[ROBO]
VoiceSelectDeactivated=RobotTankSelectDeactivated
[SMIN]
VoiceDeploy=SlaveMinerDeployVoice
[HTNK]
VoiceSelect=X
`;
const ini = new IniFile(INI);
const techno = (name: string) => new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);

describe('yr sound keys', () => {
    test('AC-1: [AudioVisual] reads the four stock sounds', () => {
        const av = new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
        expect(av.psychicDominatorActivateSound).toBe('PsychicDominatorActivate');
        expect(av.psychicRevealActivateSound).toBe('PsychicRevealActivate');
        expect(av.enterGrinderSound).toBe('GrinderGrinding');
        expect(av.enterBioReactorSound).toBe('BioReactorEnter');
    });
    test('AC-2: [ForceShieldSpecial] StartSound and SpecialSound; absent keys are undefined', () => {
        const fs = new SuperWeaponRules(0).readIni(ini.getSection('ForceShieldSpecial') as any);
        expect(fs.startSound).toBe('ForceShieldStarting');
        expect(fs.specialSound).toBe('ForceShieldFading');
        const ic = new SuperWeaponRules(1).readIni(ini.getSection('IronCurtainSpecial') as any);
        expect(ic.startSound).toBeUndefined();
        expect(ic.specialSound).toBeUndefined();
    });
    test('AC-3: VoiceDeploy and VoiceSelectDeactivated', () => {
        expect(techno('SMIN').voiceDeploy).toBe('SlaveMinerDeployVoice');
        expect(techno('ROBO').voiceSelectDeactivated).toBe('RobotTankSelectDeactivated');
        expect(techno('HTNK').voiceDeploy).toBeUndefined();
        expect(techno('HTNK').voiceSelectDeactivated).toBeUndefined();
    });
});
