import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SoundSpecs } from '@/engine/sound/SoundSpecs';

// Retail finds a sound by name with __strcmpi (VocClass::FindIndex 0x7514D0).
// Stock rulesmd.ini relies on it: [MissileLauncher] Report=GuardianGIDeployedAttack
// against soundmd.ini's [GuardianGiDeployedAttack].
const specs = () => new SoundSpecs(new IniFile(`
[Defaults]
MinVolume=0
Range=10
Volume=80
Limit=3
Type=NORMAL
Priority=NORMAL
[SoundList]
1=GuardianGiDeployedAttack
2=SpyPlaneSnapShot
[GuardianGiDeployedAttack]
Sounds=$ggiatta
Volume=61
[SpyPlaneSnapShot]
Sounds=$snap
Volume=62
`));

describe('SoundSpecs names', () => {
    test('a name in another letter case finds its own section', () => {
        expect(specs().getSpec('GuardianGIDeployedAttack')?.volume).toBe(61);
        expect(specs().getSpec('SpyPlaneSnapshot')?.volume).toBe(62);
    });
    test('the exact name still resolves and an unknown name does not', () => {
        expect(specs().getSpec('GuardianGiDeployedAttack')?.volume).toBe(61);
        expect(specs().getSpec('SILENCER')).toBeUndefined();
    });
    test('each listed sound is held once', () => {
        expect(specs().getAll().length).toBe(2);
    });
});
