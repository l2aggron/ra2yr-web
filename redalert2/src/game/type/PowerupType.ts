export enum PowerupType {
    Armor = 0,
    Firepower = 1,
    HealBase = 2,
    Money = 3,
    Reveal = 4,
    Speed = 5,
    Veteran = 6,
    Unit = 7,
    Invulnerability = 8,
    IonStorm = 9,
    Gas = 10,
    Tiberium = 11,
    Pod = 12,
    Cloak = 13,
    Darkness = 14,
    Explosion = 15,
    ICBM = 16,
    Napalm = 17,
    Squad = 18
}

// OverlayData and trigger action 108 use retail order, not the enum values.
export const cratePowerups = [
    PowerupType.Money, PowerupType.Unit, PowerupType.HealBase, PowerupType.Cloak,
    PowerupType.Explosion, PowerupType.Napalm, PowerupType.Squad, PowerupType.Darkness,
    PowerupType.Reveal, PowerupType.Armor, PowerupType.Speed, PowerupType.Firepower,
    PowerupType.ICBM, PowerupType.Invulnerability, PowerupType.Veteran, PowerupType.IonStorm,
    PowerupType.Gas, PowerupType.Tiberium, PowerupType.Pod,
] as const;

export function cratePowerupType(type: PowerupType): PowerupType | undefined {
    switch (type) {
        case PowerupType.Squad: return PowerupType.Money;
        case PowerupType.Invulnerability:
        case PowerupType.IonStorm:
        case PowerupType.Pod: return undefined;
        default: return type;
    }
}
