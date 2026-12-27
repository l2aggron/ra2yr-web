import { describe, expect, test } from 'bun:test';
// Warhead sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { ParticleRules } from '@/game/rules/ParticleRules';
import { Warhead } from '@/game/Warhead';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { GasParticle } from '@/game/gas/GasParticle';
import { GasParticleSystem } from '@/game/gas/GasParticleSystem';
import { GasCloudTrait } from '@/game/trait/GasCloudTrait';

// Task yr-gas-cloud-spawn-unwired: the particle's starting state is the type's
// StartStateAI (retail ParticleClass ctor 0x62B5E0:72), not a hardcoded 0, and
// the resolved type carries the Image the renderable draws.

const VIRUS_GAS_INI = `
[VirusGas]
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,0%
`;

const warhead = new Warhead(new WarheadRules(new IniFile(VIRUS_GAS_INI).getSection('VirusGas') as any));

function type(overrides: any = {}) {
    return {
        image: 'TXGASG',
        translucency: 0,
        startStateAI: 0,
        maxDC: 9999,
        maxEC: 9999,
        damage: 0,
        warhead,
        windEffect: 0,
        stateAIAdvance: 4,
        endStateAI: 20,
        deleteOnStateLimit: false,
        nextParticle: undefined,
        nextParticleOffset: undefined,
        ...overrides,
    };
}

function makeGame(overrides: any = {}) {
    return {
        currentTick: 0,
        generateRandomInt: (min: number) => min,
        rules: { general: { windDirection: 0 } },
        map: { getObjectsOnTile: () => [], tiles: { getByMapCoords: () => undefined } },
        ...overrides,
    };
}

const tile = { rx: 0, ry: 0, objects: [] };

describe('GasParticle start state', () => {
    test('AC-1: a constructed particle holds state === type.startStateAI', () => {
        const p = new GasParticle(0, type({ startStateAI: 7 }), tile, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, 100);
        expect(p.state).toBe(7);
        const q = new GasParticle(1, type({ startStateAI: 0 }), tile, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, 100);
        expect(q.state).toBe(0);
    });

    test('AC-2: a NextParticle successor starts at its own type StartStateAI', () => {
        const successorType = type({ startStateAI: 5 });
        const first = type({ startStateAI: 2, nextParticle: successorType, nextParticleOffset: { x: 0, y: 0 } });
        const game = makeGame();
        const system = new GasParticleSystem({ name: 'GasHouse' });
        const p = system.spawnParticle(first, tile, { x: 0, y: 0 }, { x: 0, y: 0 }, 0, game);
        expect(p.state).toBe(2);
        p.remainingEC = 1;

        game.currentTick++;
        system[NotifyTick.onTick](game);

        expect(system.particles).toHaveLength(1);
        expect(system.particles[0]).not.toBe(p);
        expect(system.particles[0].state).toBe(5);
    });

    test('AC-3: the type resolved for VirusCloud1 carries image TXGASG, translucency and startStateAI', () => {
        const section = (entries: string) => new IniFile(entries).getSection('VirusCloud1') as any;
        const particleRules = new ParticleRules().readIni(section('[VirusCloud1]\nImage=TXGASG\nStartStateAI=3\nTranslucency=50\nWarhead=VirusGas\nMaxDC=30\nMaxEC=1000\nEndStateAI=20\nStateAIAdvance=4\n'));
        const rules = {
            getParticle: () => particleRules,
            getWarhead: () => new WarheadRules(new IniFile(VIRUS_GAS_INI).getSection('VirusGas') as any),
        };
        const art = { imageName: 'VIRUSD', spawnsParticle: 'VirusCloud1', numParticles: 1, art: { getNumber: (_k: string, d: number) => d } };
        const game: any = { rules, art: { getAnimation: () => art }, currentTick: 0, generateRandomInt: (min: number) => min };
        const trait = new GasCloudTrait({ name: 'GasHouse' });

        trait.playAnimation('VIRUSD', tile, game);
        for (let i = 0; i < 18; i++) {
            game.currentTick++;
            trait[NotifyTick.onTick](game);
        }

        const resolved = trait.system.particles[0];
        expect(resolved.type.image).toBe('TXGASG');
        expect(resolved.type.translucency).toBe(50);
        expect(resolved.type.startStateAI).toBe(3);
        expect(resolved.state).toBe(3);
    });
});
