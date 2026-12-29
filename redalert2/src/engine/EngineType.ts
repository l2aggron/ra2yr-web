export enum EngineType {
    AutoDetect = 0,
    TiberianSun = 1,
    Firestorm = 2,
    RedAlert2 = 3,
    YurisRevenge = 4
}

export function resolveEdition(query: string, config: string): EngineType {
    const edition = new URLSearchParams(query).get("edition");
    if (edition === "ra2") return EngineType.RedAlert2;
    if (edition === "yr") return EngineType.YurisRevenge;
    return config === "yr" ? EngineType.YurisRevenge : EngineType.RedAlert2;
}
