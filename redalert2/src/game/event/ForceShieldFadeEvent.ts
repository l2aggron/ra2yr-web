import type { Tile } from "../map/Tile";
import type { Player } from "../Player";
import type { SuperWeaponRules } from "../rules/SuperWeaponRules";
import { EventType } from "./EventType";

export class ForceShieldFadeEvent {
    readonly type = EventType.ForceShieldFade;
    constructor(
        readonly superWeaponRules: SuperWeaponRules,
        readonly atTile: Tile,
        readonly owner: Player,
    ) {}
}
