import { pushHashDouble } from '@/util/math';
export class CrateBonuses {
    firepower: number;
    armor: number;
    speed: number;
    constructor() {
        this.firepower = 1;
        this.armor = 1;
        this.speed = 1;
    }
}

interface UnitHashFields {
    onBridge: boolean;
    zone: number;
    crateBonuses: CrateBonuses;
}

/**
 * SPEC-NET-HASHCOV-7: the fields Infantry, Vehicle and Aircraft share, in the key order of
 * `unitHashFieldsState`: onBridge, zone, then the three crate bonuses as doubles.
 */
export function pushUnitHashFields(out: number[], unit: UnitHashFields): void {
    out.push(unit.onBridge ? 1 : 0, unit.zone);
    addCrateBonuses(out, unit.crateBonuses);
}

export function addCrateBonuses(out: number[], bonuses: CrateBonuses): void {
    pushHashDouble(out, bonuses.firepower);
    pushHashDouble(out, bonuses.armor);
    pushHashDouble(out, bonuses.speed);
}

export function unitHashFieldsState(unit: UnitHashFields): Record<string, unknown> {
    return {
        onBridge: unit.onBridge,
        zone: unit.zone,
        ...crateBonusState(unit.crateBonuses),
    };
}

export function crateBonusState(bonuses: CrateBonuses): Record<string, number> {
    return {
        crateFirepower: bonuses.firepower,
        crateArmor: bonuses.armor,
        crateSpeed: bonuses.speed,
    };
}
