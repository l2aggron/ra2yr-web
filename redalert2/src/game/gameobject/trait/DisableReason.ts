export enum DisableReason {
    General = 1,
    Stance = 1 << 1,
    BuildingState = 1 << 2,
    Lift = 1 << 3,
    Paralysis = 1 << 4,
    Offline = 1 << 5,
    Drain = 1 << 6,
    Occupancy = 1 << 7,
}
