import { describe, expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectArt } from '@/game/art/ObjectArt';
import { ParticleSystemRules } from '@/game/rules/ParticleSystemRules';
import { ParticleRules } from '@/game/rules/ParticleRules';

// Task yr-gas-cloud-particles (particle-rules slice). Retail keeps two
// DIFFERENT hardcoded BehavesLike string tables: ParticleSystemTypeClass's
// (.data:00836EE0, Smoke=0/Gas=1/Fire=2/Spark=3/Railgun=4) and
// ParticleTypeClass's own (.data:008370BC, Gas=0/Smoke=1/Fire=2/Spark=3/
// Railgun=4). Sharing one enum between the two loaders reproduces the YRpp
// bug and turns every damaging gas cloud into smoke.

function particleSystemSection(entries: Record<string, string>): IniSection {
    const section = new IniSection('GasCloudSys');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return section;
}

function particleSection(entries: Record<string, string>): IniSection {
    const section = new IniSection('VirusCloud1');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return section;
}

function animArt(entries: Record<string, string>): ObjectArt {
    const section = new IniSection('VIRUSD');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return new ObjectArt(ObjectType.Animation, { imageName: 'VIRUSD' } as any, section as any);
}

describe('ParticleSystemRules', () => {
    test('AC-1: [GasCloudSys]-shaped section exposes HoldsWhat and resolves BehavesLike=Gas to ordinal 1 in the system table', () => {
        const rules = new ParticleSystemRules().readIni(particleSystemSection({
            HoldsWhat: 'GasCloud1',
            BehavesLike: 'Gas',
        }));
        expect(rules.holdsWhat).toBe('GasCloud1');
        // Retail system table: Smoke=0, Gas=1, Fire=2, Spark=3, Railgun=4.
        expect(rules.behavesLike).toBe(1);
    });

    test('AC-2: a particle-system section with no Lifetime reports -1', () => {
        const rules = new ParticleSystemRules().readIni(particleSystemSection({
            HoldsWhat: 'GasCloud1',
            BehavesLike: 'Gas',
        }));
        expect(rules.lifetime).toBe(-1);
    });
});

describe('ParticleRules', () => {
    test('AC-3: [VirusCloud1]-shaped section exposes its fields', () => {
        const rules = new ParticleRules().readIni(particleSection({
            Image: 'TXGASG',
            MaxDC: '30',
            MaxEC: '1000',
            Damage: '5',
            Warhead: 'VirusGas',
            EndStateAI: '20',
            StartStateAI: '2',
            StateAIAdvance: '4',
            DeleteOnStateLimit: 'yes',
            Translucency: '50',
            WindEffect: '0',
            NextParticle: 'VirusCloudD1',
            NextParticleOffset: '10,20,30',
            Velocity: '1.5',
            Deacc: '0.01',
        }));
        expect(rules.image).toBe('TXGASG');
        expect(rules.maxDC).toBe(30);
        expect(rules.maxEC).toBe(1000);
        expect(rules.damage).toBe(5);
        expect(rules.warhead).toBe('VirusGas');
        expect(rules.endStateAI).toBe(20);
        expect(rules.startStateAI).toBe(2);
        expect(rules.stateAIAdvance).toBe(4);
        expect(rules.deleteOnStateLimit).toBe(true);
        expect(rules.translucency).toBe(50);
        expect(rules.windEffect).toBe(0);
        expect(rules.nextParticle).toBe('VirusCloudD1');
        expect(rules.nextParticleOffset).toEqual([10, 20, 30]);
        expect(rules.velocity).toBe(1.5);
        expect(rules.deacc).toBe(0.01);
    });

    test('AC-4: BehavesLike resolves through the particle type\'s own table (Gas=0, Smoke=1, Fire=2, Spark=3, Railgun=4)', () => {
        const ordinals: Record<string, number> = { Gas: 0, Smoke: 1, Fire: 2, Spark: 3, Railgun: 4 };
        for (const [name, ordinal] of Object.entries(ordinals)) {
            const rules = new ParticleRules().readIni(particleSection({ BehavesLike: name }));
            expect(rules.behavesLike).toBe(ordinal);
        }
    });
});

describe('ObjectArt SpawnsParticle/NumParticles', () => {
    test('AC-5: [VIRUSD]-shaped art exposes SpawnsParticle and NumParticles', () => {
        const art = animArt({ SpawnsParticle: 'VirusCloud1', NumParticles: '3' });
        expect(art.spawnsParticle).toBe('VirusCloud1');
        expect(art.numParticles).toBe(3);
    });

    test('AC-6: an animation with no SpawnsParticle reports no particle and a count of 0', () => {
        const art = animArt({});
        expect(art.spawnsParticle).toBeUndefined();
        expect(art.numParticles).toBe(0);
    });
});
