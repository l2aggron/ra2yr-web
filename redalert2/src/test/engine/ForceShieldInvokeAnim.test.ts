import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before the effect's graph loads.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';

// SuperWeaponFxHandler pulls in the lighting FX, whose dependencies expect the global THREE.
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;

const { EventType } = await import('@/game/event/EventType');
const { SuperWeaponType } = await import('@/game/type/SuperWeaponType');
const { SuperWeaponFxHandler } = await import('@/engine/renderable/fx/handler/SuperWeaponFxHandler');
const { AudioVisualRules } = await import('@/game/rules/AudioVisualRules');
const { IniFile } = await import('@/data/IniFile');
const { Coords } = await import('@/game/Coords');

// Task yr-force-shield-retail, SPEC-SW-25: Launch case 10 plays ForceShieldInvokeAnim at Z + 5.

function fire(atTile: any, bridge?: { tileElevation: number }) {
    let handler: ((e: any) => void) | undefined;
    const created: { name: string; pos: any }[] = [];
    const game: any = {
        events: {
            subscribe: (type: number, fn: (e: any) => void) => {
                if (type === EventType.SuperWeaponActivate) handler = fn;
                return { dispose() {} };
            },
        },
        rules: { audioVisual: { forceShieldInvokeAnim: 'MYSHLD', ironCurtainInvokeAnim: 'IRONX' } },
        map: { tileOccupation: { getBridgeOnTile: () => bridge } },
    };
    const manager: any = {
        createTransientAnim: (name: string, cb: (a: any) => void) => {
            cb({ setPosition: (p: any) => created.push({ name, pos: p }) });
            return {};
        },
    };
    new SuperWeaponFxHandler(game, manager, { addEffect() {} } as any).init();
    handler!({ target: SuperWeaponType.ForceShield, atTile });
    return created;
}

describe('Force Shield invoke anim (SPEC-SW-25)', () => {
    test('AC-7 plays ForceShieldInvokeAnim five leptons above the target cell centre', () => {
        const created = fire({ rx: 12, ry: 7, z: 2 });
        const base = Coords.tile3dToWorld(12.5, 7.5, 2);
        expect(created).toHaveLength(1);
        expect(created[0].name).toBe('MYSHLD');
        expect(created[0].pos.x).toBe(base.x);
        expect(created[0].pos.z).toBe(base.z);
        expect(created[0].pos.y).toBe(base.y + 5);
    });

    test('AC-7 on a bridge cell the height counts from the deck', () => {
        const created = fire({ rx: 12, ry: 7, z: 2 }, { tileElevation: 4 });
        const deck = Coords.tile3dToWorld(12.5, 7.5, 6);
        expect(created[0].pos.y).toBe(deck.y + 5);
    });

    test('AC-7 on a sloped cell the height is the floor at the cell centre (CellClass::GetCoords 0x480A30)', () => {
        // rampType 1 rises half a level at the centre.
        const created = fire({ rx: 12, ry: 7, z: 2, rampType: 1 });
        const floor = Coords.tile3dToWorld(12.5, 7.5, 2.5);
        expect(created[0].pos.y).toBeCloseTo(floor.y + 5, 9);
    });

    test('AC-7 AudioVisualRules reads ForceShieldInvokeAnim, default FORCSHLD', () => {
        const withKey = new AudioVisualRules().readIni(new IniFile('[AudioVisual]\nForceShieldInvokeAnim=OTHERANIM\n').getSection('AudioVisual') as any);
        expect(withKey.forceShieldInvokeAnim).toBe('OTHERANIM');
        const without = new AudioVisualRules().readIni(new IniFile('[AudioVisual]\nBehind=BEHIND\n').getSection('AudioVisual') as any);
        expect(without.forceShieldInvokeAnim).toBe('FORCSHLD');
    });
});
