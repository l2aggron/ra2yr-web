import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SoundSpecs } from '@/engine/sound/SoundSpecs';

// Task yr-minor-render-every-match AC-4/AC-5. A backlog note claimed [Explosion14]
// has no section in soundmd.ini. Retail's soundmd.ini (ra2md.mix -> localmd.mix)
// does carry it, with a comment after the header, and audio.idx in audiomd.mix lists
// gexp14a..d. The excerpt below is verbatim from those lines (SoundList 288, the
// section at 2611); the pin is that a header with a trailing comment and a
// SoundList value with one both resolve, so S_CLSN58's Report=Explosion14 plays.
const SOUND_INI = `[Defaults]
MinVolume=10
Range=10
Volume=100
Limit=1
Type=global
Priority=normal

[SoundList]
287=Explosion13		;3 animations
288=Explosion14		;5 animations
289=Explosion15		;5 animations

[Explosion13]
Sounds= gexpifva gexpifvb gexpifvc
Control= interrupt random
FShift= -10 10
Limit=3
VShift=15
Volume=70

[Explosion14]	;this is for all the tank shots
Sounds= gexp14a gexp14b gexp14c gexp14d
FShift= -10 10
Control= random interrupt

[Explosion15]
Sounds= gexp15a
FShift= -10 10
Limit=3
Control= interrupt
`;

describe('[Explosion14] resolves from the retail sound ini', () => {
    const specs = new SoundSpecs(new IniFile(SOUND_INI));
    test('the commented section header and the commented SoundList value both resolve', () => {
        expect(specs.getSpec('Explosion14')?.sounds).toEqual(['gexp14a', 'gexp14b', 'gexp14c', 'gexp14d']);
    });
});
