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
    pushHashDouble(out, unit.crateBonuses.firepower);
    pushHashDouble(out, unit.crateBonuses.armor);
    pushHashDouble(out, unit.crateBonuses.speed);
}

export function unitHashFieldsState(unit: UnitHashFields): Record<string, unknown> {
    return {
        onBridge: unit.onBridge,
        zone: unit.zone,
        crateFirepower: unit.crateBonuses.firepower,
        crateArmor: unit.crateBonuses.armor,
        crateSpeed: unit.crateBonuses.speed,
    };
}
