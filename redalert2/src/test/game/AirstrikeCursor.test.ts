import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { PointerType } from '@/engine/type/PointerType';
import { AttackOrder } from '@/game/order/AttackOrder';
import { WeaponRules } from '@/game/rules/WeaponRules';

// rulesmd.ini:23270-23275
const flare = new WeaponRules(new IniFile(`[Flare]
Damage=1
ROF=60
Range=12
Warhead=AirstrikeFlare
MigAttackCursor=yes;like Tanya's SabotageCursor override
`).getSection('Flare'));

test('AC-1 retail Flare requests a MiG cursor', () => {
    expect(flare.migAttackCursor).toBe(true);
    expect(new WeaponRules(new IniFile('[AKM]\nDamage=65').getSection('AKM')).migAttackCursor).toBe(false);
});

function cursor({ building = true, canC4 = true, invisibleInGame = false, inRange = true,
    mini = false, sabotageCursor = false, migAttackCursor = flare.migAttackCursor } = {}) {
    const weapon = { rules: { sabotageCursor, migAttackCursor }, warhead: { rules: {} } };
    const source = { rules: {}, attackTrait: { isDisabled: () => false, selectWeaponVersus: () => weapon } };
    const obj = { isBuilding: () => building, rules: { canC4, invisibleInGame } };
    const order = new AttackOrder({ map: {} });
    order.set(source, { obj });
    Object.assign(order, { rangeHelper: { isInWeaponRange: () => inRange }, losHelper: { hasLineOfSight: () => true } });
    return order.getPointerType(mini, [source]);
}

test('row 82 in range', () => expect(cursor()).toBe(PointerType.AirStrike));
test('row 82 outside range', () => expect(cursor({ inRange: false })).toBe(PointerType.AirStrike));
test('AC-3 unit', () => expect(cursor({ building: false })).toBe(PointerType.AttackRange));
test('AC-3 CanC4=no', () => expect(cursor({ canC4: false })).toBe(PointerType.AttackRange));
test('AC-3 invisible building', () => expect(cursor({ invisibleInGame: true })).toBe(PointerType.AttackRange));
test('AC-3 ordinary weapon', () => expect(cursor({ migAttackCursor: false })).toBe(PointerType.AttackRange));
test('sabotage takes precedence', () => expect(cursor({ sabotageCursor: true })).toBe(PointerType.C4));
test('minimap: row 82 has no MiniFrame, so the full cursor stays', () => expect(cursor({ mini: true })).toBe(480));
