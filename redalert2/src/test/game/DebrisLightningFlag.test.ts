import { describe, expect, test } from 'bun:test';
// Debris -> GameObject sits in an import cycle with the trait registry; loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { Debris } from '@/game/gameobject/Debris';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Vector3 } from '@/game/math/Vector3';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { EventType } from '@/game/event/EventType';
import { LightningStormEffect } from '@/game/superweapon/LightningStormEffect';
import { PsychicDominatorEffect } from '@/game/superweapon/PsychicDominatorEffect';

// Task yr-debris-lightning-flag: `isWeatherStorm` (the 13th argument of
// Warhead.detonate) is the Weather Control storm's own flag — it suppresses the
// AnimList explosion, skips verses against bridges/walls, and marks the
// WarheadDetonateEvent so the renderer draws a WCLBOLT and plays thunder.
// Only LightningStormEffect may set it.

// Retail rulesmd.ini [HE] (kflow/sources/gamemd-decompile/cache/rulesmd.ini),
// trimmed to the keys this path reads. Damage 100 -> AnimList index
// clamp(floor(100/25), 0, 7) = 4 -> XGRYMED2.
const WARHEAD_INI = `[HE]
CellSpread=.5
PercentAtMax=.5
Wall=yes
Wood=yes
Verses=100%,100%,100%,70%,70%,35%,75%,40%,20%,80%,100%
Conventional=yes
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
[DominatorWH]
CellSpread=7
PercentAtMax=.2
Verses=0%,0%,0%,0%,0%,0%,100%,100%,6%,0%,0%
`;

function makeTile(rx: number, ry: number) {
    return {
        rx, ry, z: 0, dx: rx, dy: rx + ry,
        terrainType: TerrainType.Clear,
        landType: LandType.Clear,
        rampType: 0,
    };
}

/**
 * A world stub reaching just far enough for Warhead.detonate: an empty map of
 * one tile, so the object sweep finds nothing and the run reaches the
 * animation pick and the event dispatch.
 */
function world() {
    const tile = makeTile(5, 5);
    const events: any[] = [];
    const warheadIni = new IniFile(WARHEAD_INI);
    const tileOccupation = {
        getBridgeOnTile: () => undefined,
        getObjectsOnTile: () => [],
        getBridgeOverlayOnTile: () => undefined,
    };
    const game: any = {
        traits: { get: () => ({ addSuperweaponActivatedEvent: () => undefined }) },
        currentTick: 0,
        rules: {
            general: {
                flightLevel: 0,
                // Retail rulesmd.ini [General], the keys PsychicDominatorEffect reads.
                dominatorWarhead: 'DominatorWH',
                dominatorDamage: 1000,
                dominatorCaptureRange: 1,
                dominatorFirstAnim: 'PDFXCLD',
                dominatorSecondAnim: 'PDFXLOC',
                dominatorFireAtPercentage: 20,
                lightningStorm: {
                    deferment: 0,
                    damage: 100,
                    duration: 100,
                    warhead: 'HE',
                    // One direct hit over the whole test window.
                    hitDelay: 1000,
                    scatterDelay: 1000,
                    cellSpread: 0,
                    separation: 1,
                },
            },
            audioVisual: {
                weaponNullifyAnim: 'IRONFX',
                weatherConBoltExplosion: 'EXPLOLB',
                weatherConBolts: ['WCLBOLT1', 'WCLBOLT2', 'WCLBOLT3'],
                weatherConClouds: ['WCCLOUD1'],
            },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead' },
            animationNames: new Set<string>(),
            getWarhead: (name: string) => new WarheadRules(warheadIni.getSection(name)),
        },
        // No art is loaded, so smudges and craters stay no-ops.
        art: {
            hasObject: () => false,
            getAnimation: () => ({ art: { getNumber: (_key: string, fallback: number) => fallback } }),
        },
        map: {
            tileOccupation,
            tiles: {
                getByMapCoords: (x: number, y: number) => (x === tile.rx && y === tile.ry ? tile : undefined),
                getNeighbourTile: () => undefined,
            },
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: () => [],
            getGroundObjectsOnTile: () => [],
            getTileZone: () => ZoneType.Ground,
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        events: { dispatch: (event: any) => events.push(event) },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        destroyObject: () => undefined,
        generateRandomInt: (min: number) => min,
        generateRandom: () => 0,
    };
    return { game, events, tile, tileOccupation };
}

function detonations(events: any[]) {
    return events.filter((event) => event.type === EventType.WarheadDetonate);
}

describe('debris detonation is not a lightning strike', () => {
    test('AC-1 debris raises a plain detonation carrying its warhead animation', () => {
        const { game, events, tile, tileOccupation } = world();
        // Debris.factory(name, rules, art, tileOccupation) — the parameter names
        // in Debris.ts are a decompilation artefact.
        const debris: any = Debris.factory('DBRIS1LG', { warhead: 'HE', damage: 100 }, {}, tileOccupation);
        debris.position = { worldPosition: new Vector3(0, 0, 0), tile, tileElevation: 0 };

        debris.detonate(game);

        const detonated = detonations(events);
        expect(detonated).toHaveLength(1);
        expect(detonated[0].isLightningStrike).toBe(false);
        expect(detonated[0].explodeAnim).toBe('XGRYMED2');
    });
});

describe('psychic dominator detonation is not a lightning strike', () => {
    function fire() {
        const { game, events, tile } = world();
        const effect = new PsychicDominatorEffect(undefined, { name: 'yuri' } as any, tile);
        effect.onStart(game);
        // The art stub has no Rate/End: 60 frames at one frame per tick, so
        // the blast lands at frame 12 (20%) and the run ends 59 ticks later (tick 71).
        for (let i = 0; i < 80 && !effect.onTick(game); i++);
        return events;
    }

    test('AC-2 the dominator blast carries no lightning flag', () => {
        const detonated = detonations(fire());
        expect(detonated).toHaveLength(1);
        expect(detonated[0].isLightningStrike).toBe(false);
    });

    test('AC-2 the dominator shows PDFXLOC and no warhead explosion', () => {
        const events = fire();
        const anims = events
            .filter((event) => event.type === EventType.TriggerAnim)
            .map((event) => event.animName ?? event.name ?? event.anim);
        expect(anims).toContain('PDFXLOC');
        // Retail [DominatorWH] has no AnimList: the epicentre visual is PDFXLOC alone.
        expect(detonations(events)[0].explodeAnim).toBeUndefined();
    });
});

describe('the weather storm keeps its flag', () => {
    test('AC-3 a lightning storm strike is still marked as one', () => {
        const { game, events, tile } = world();
        const effect = new LightningStormEffect(undefined, { name: 'allied' } as any, tile);
        effect.onStart(game);
        // Cloud spawn, then the strike at half the cloud's duration.
        for (let i = 0; i < 40 && !detonations(events).length; i++) {
            effect.onTick(game);
        }

        const detonated = detonations(events);
        expect(detonated).toHaveLength(1);
        expect(detonated[0].isLightningStrike).toBe(true);
    });
});
