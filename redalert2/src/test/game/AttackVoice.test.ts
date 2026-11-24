import { describe, expect, test } from 'bun:test';
// AttackOrder pulls AttackTask -> MoveTask; load the harvester head first (import cycle, see BerserkGates.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WeaponType } from '@/game/WeaponType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { AttackOrder } from '@/game/order/AttackOrder';
import { OrderFeedbackType } from '@/game/order/OrderFeedbackType';
import { SoundHandler, selectAttackVoice } from '@/gui/screen/game/SoundHandler';

// Lines copied from retail rulesmd.ini ([TELE] 8612-8613, [BORIS] 4621-4624).
const INI = `
[TELE]
VoiceAttack=MagnetronAttackCommand
VoiceSecondaryWeaponAttack=MagnetronMagneShakeVoice
[BORIS]
VoiceAttack=BorisAttackCommand
VoiceSecondaryWeaponAttack=BorisAirstrikeVoice
[PLAIN]
VoiceAttack=PlainAttack
[KEYS]
VoiceAttack=A
VoicePrimaryWeaponAttack=P
VoicePrimaryEliteWeaponAttack=PE
VoiceSecondaryWeaponAttack=S
VoiceSecondaryEliteWeaponAttack=SE
`;
const rules = (name: string) => new TechnoRules(ObjectType.Vehicle, new IniFile(INI).getSection(name) as any, 0, {} as any);
const primary = { type: WeaponType.Primary };
const secondary = { type: WeaponType.Secondary };

describe('attack order voice by picked weapon', () => {
    test('AC-1/AC-2: the four keys are parsed', () => {
        expect(rules('TELE').voiceSecondaryWeaponAttack).toBe('MagnetronMagneShakeVoice');
        const k = rules('KEYS');
        expect(k.voicePrimaryWeaponAttack).toBe('P');
        expect(k.voicePrimaryEliteWeaponAttack).toBe('PE');
        expect(k.voiceSecondaryWeaponAttack).toBe('S');
        expect(k.voiceSecondaryEliteWeaponAttack).toBe('SE');
        expect(rules('PLAIN').voiceSecondaryWeaponAttack).toBeUndefined();
    });
    test('AC-3: Magnetron secondary weapon plays MagneShake line', () => {
        expect(selectAttackVoice(rules('TELE'), secondary, false)).toBe('MagnetronMagneShakeVoice');
    });
    test('AC-4: Boris Flare plays BorisAirstrikeVoice', () => {
        expect(selectAttackVoice(rules('BORIS'), secondary, false)).toBe('BorisAirstrikeVoice');
    });
    test('AC-5: primary weapon without a primary key plays VoiceAttack', () => {
        expect(selectAttackVoice(rules('TELE'), primary, false)).toBe('MagnetronAttackCommand');
        expect(selectAttackVoice(rules('TELE'), undefined, false)).toBe('MagnetronAttackCommand');
    });
    test('AC-6: secondary weapon without the key plays VoiceAttack', () => {
        expect(selectAttackVoice(rules('PLAIN'), secondary, false)).toBe('PlainAttack');
    });
    test('AC-7: elite falls back to VoiceAttack when the elite key is absent, and uses it when present', () => {
        expect(selectAttackVoice(rules('BORIS'), secondary, true)).toBe('BorisAttackCommand');
        expect(selectAttackVoice(rules('KEYS'), secondary, true)).toBe('SE');
        expect(selectAttackVoice(rules('KEYS'), primary, true)).toBe('PE');
        expect(selectAttackVoice(rules('KEYS'), primary, false)).toBe('P');
    });
    test('AC-3/AC-7: the sound handler plays the line through handleOrderPushed', () => {
        const played: string[] = [];
        const handler: any = Object.create(SoundHandler.prototype);
        handler.sound = { play: (name: string) => played.push(name) };
        const unit = (veteranLevel: VeteranLevel) => ({ rules: rules('BORIS'), veteranLevel, owner: undefined, isDestroyed: false });
        const attack = (u: any, w: any) => { handler.lastFeedbackTime = undefined; handler.handleOrderPushed(u, 1, OrderFeedbackType.Attack, w); };
        attack(unit(VeteranLevel.None), secondary);
        attack(unit(VeteranLevel.Elite), secondary);
        attack(unit(VeteranLevel.None), undefined);
        expect(played).toEqual(['BorisAirstrikeVoice', 'BorisAttackCommand', 'BorisAttackCommand']);
    });
});

describe('AttackOrder.feedbackWeapon', () => {
    const picked = { type: WeaponType.Secondary };
    const make = (c4: boolean) => {
        const building = { isBuilding: () => true, c4ChargeTrait: {}, cabHutTrait: undefined };
        const game: any = {
            map: { tileOccupation: {}, tiles: {}, getGroundObjectsOnTile: () => [], isWithinBounds: () => true },
            isValidTarget: () => true,
            areFriendly: () => false,
            mapShroudTrait: { getPlayerShroud: () => null },
            rules: {},
        };
        const source: any = {
            c4,
            attackTrait: { selectWeaponVersus: () => picked },
            isBuilding: () => false,
            isUnit: () => true,
            moveTrait: { isDisabled: () => false },
        };
        const order = new AttackOrder(game, { forceAttack: true });
        order.set(source, { obj: building, tile: {} });
        return { order, source };
    };
    test('AC-8: a valid attack exposes the picked weapon', () => {
        const { order } = make(false);
        // weapon.warhead is read after the pick; the stub carries one.
        (picked as any).warhead = { rules: {} };
        expect(order.isValid()).toBe(true);
        expect(order.feedbackWeapon).toBe(picked);
    });
    test('AC-9: a C4 placement exposes no weapon, even after a normal pick', () => {
        const { order, source } = make(false);
        (picked as any).warhead = { rules: {} };
        order.isValid();
        source.c4 = true;
        expect(order.isValid()).toBe(true);
        expect(order.feedbackType).toBe(OrderFeedbackType.SpecialAttack);
        expect(order.feedbackWeapon).toBeUndefined();
    });
});
