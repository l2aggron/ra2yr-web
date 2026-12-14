import { MapShroud, ShroudFlag } from "@/game/map/MapShroud";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { NotifyOwnerChange } from "@/game/trait/interface/NotifyOwnerChange";
import { NotifyAllianceChange } from "@/game/trait/interface/NotifyAllianceChange";
import { isNotNullOrUndefined } from "@/util/typeGuard";
import { NotifySpawn } from "@/game/trait/interface/NotifySpawn";
import { NotifyUnspawn } from "@/game/trait/interface/NotifyUnspawn";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { RadarEventType } from "@/game/rules/general/RadarRules";
import { NotifyPower } from "@/game/trait/interface/NotifyPower";
import { NotifyElevationChange } from "@/game/trait/interface/NotifyElevationChange";
import { controlsHouse } from "@/game/playerControl";
import { fnv32a, pushHashString } from '@/util/math';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { SpySatChangeEvent } from '@/game/event/SpySatChangeEvent';
export class MapShroudTrait implements NotifyTick, NotifyOwnerChange, NotifyAllianceChange, NotifySpawn, NotifyUnspawn, NotifyPower, NotifyElevationChange {
    private map: any;
    private alliances: any;
    private shroudByPlayer: Map<any, any>;
    private revealedToAll: Set<any>;
    private gapGenerators: Set<any>;
    /** Houses whose retail flag +0x577A (SpySat active) is set; see updateSpySat. */
    private spySatActive: Set<any> = new Set();
    private isCampaign: boolean = false;
    private getCombatants: () => any[] = () => [];
    private handleTileOccupationUpdate: (params: {
        object: any;
        type: string;
    }) => void;
    constructor(map: any, alliances: any) {
        this.map = map;
        this.alliances = alliances;
        this.shroudByPlayer = new Map();
        this.revealedToAll = new Set();
        this.gapGenerators = new Set();
        this.handleTileOccupationUpdate = ({ object: e, type: t }) => {
            if ("removed" !== t && e.isTechno()) {
                for (const i of this.sightRecipients(e.owner)) {
                    this.shroudByPlayer.get(i)?.revealFrom(e);
                }
            }
        };
    }
    getPlayerShroud(player: any) {
        return this.shroudByPlayer.get(player);
    }
    /**
     * The houses a techno of `owner` reveals the map for. Retail TechnoClass
     * sight reveal 0x6FB170 reveals for the player when the owner passes
     * ControlledByPlayer 0x50B6F0 or `Owner->IsAlliedWith(HouseClass_Player)`
     * (c:631127-631129, c:631149-631151): `this` is the unit's owner and the
     * player is the argument, so a one-way edge reveals from its source to
     * its target (getAlliesOf). In a campaign a `PlayerControl=yes` owner
     * passes the first test for the human (controlsHouse).
     */
    private sightRecipients(owner: any): Set<any> {
        const recipients = new Set<any>([owner, ...this.alliances.getAlliesOf(owner)]);
        if (this.isCampaign && owner.isInPlayerControl) {
            for (const combatant of this.getCombatants()) {
                if (controlsHouse(combatant, owner, true)) {
                    recipients.add(combatant);
                }
            }
        }
        return recipients;
    }
    init(gameState: any) {
        this.isCampaign = !!gameState.isCampaign;
        this.getCombatants = () => gameState.getCombatants();
        gameState.map.tileOccupation.onChange.subscribe(this.handleTileOccupationUpdate);
        const baseShroud = new MapShroud().fromTiles(this.map.tiles);
        for (const combatant of gameState.getCombatants()) {
            const playerShroud = baseShroud.clone();
            this.shroudByPlayer.set(combatant, playerShroud);
            this.revealObjects(playerShroud, combatant, gameState);
            playerShroud.update();
        }
        // The shrouds exist now; a flag computed earlier would be set without the reveal.
        this.spySatActive.clear();
        for (const combatant of gameState.getCombatants()) {
            this.updateSpySat(combatant, gameState);
        }
    }
    [NotifyElevationChange.onElevationChange](object: any, gameState: any, previousElevation: number) {
        if (Math.floor(object.tileElevation) !== Math.floor(previousElevation)) {
            for (const ally of this.sightRecipients(object.owner)) {
                this.shroudByPlayer.get(ally)?.revealFrom(object);
            }
        }
    }
    [NotifyTick.onTick](gameState: any) {
        for (const [player, shroud] of this.shroudByPlayer) {
            if (player.defeated && !player.isObserver) {
                this.shroudByPlayer.delete(player);
            }
            else {
                // ceiling: retail recomputes only on the RecheckRadar flag (HouseClass::AI c:210165-210175); the port
                // walks every house's buildings each tick. Same result while the flag catches every change; upgrade
                // path: a dirty flag set by the building events.
                // ceiling: only houses with a shroud (combatants) are recomputed here; a non-combatant house that
                // gains a SpySat (a ChangeHouse trigger) keeps its flag until an unspawn or owner change. Retail runs
                // 0x508F60 for every house. Both clients agree, so no desync; upgrade path: walk the SpySat owners.
                this.updateSpySat(player, gameState);
                shroud.update();
            }
        }
    }
    [NotifyOwnerChange.onChange](object: any, previousOwner: any, gameState: any) {
        if (object.isBuilding() && object.rules.spySat) {
            this.updateSpySat(object.owner, gameState);
            this.updateSpySat(previousOwner, gameState);
        }
        if (object.isSpawned) {
            for (const ally of this.sightRecipients(object.owner)) {
                this.shroudByPlayer.get(ally)?.revealFrom(object);
            }
        }
    }
    [NotifyAllianceChange.onChange](alliance: any, isFormed: boolean, gameState: any) {
        if (isFormed) {
            const firstPlayerShroud = this.getPlayerShroud(alliance.players.first);
            const alliedShrouds = gameState.alliances
                .getAllies(alliance.players.first)
                .map((player: any) => this.getPlayerShroud(player))
                .filter(isNotNullOrUndefined);
            for (const alliedShroud of alliedShrouds) {
                firstPlayerShroud.merge(alliedShroud);
            }
            firstPlayerShroud.invalidateFull();
            for (const alliedShroud of alliedShrouds) {
                alliedShroud.copy(firstPlayerShroud);
                alliedShroud.invalidateFull();
            }
        }
    }
    [NotifySpawn.onSpawn](object: any, gameState: any) {
        if (object.isBuilding()) {
            if (object.rules.spySat) {
                // ceiling: the spawn and unspawn hooks recompute at once, so a flag that turns on and off within one
                // frame raises two SpySatChange events and two sounds; retail recomputes once per HouseClass::AI
                // (RecheckRadar) and plays none. Both peers agree, so no desync; upgrade path: the dirty-flag recompute
                // of the onTick ceiling.
                this.updateSpySat(object.owner, gameState);
            }
            if (object.rules.revealToAll) {
                this.revealedToAll.add(object);
                for (const combatant of gameState.getCombatants()) {
                    if (combatant === object.owner || gameState.alliances.areAllied(object.owner, combatant)) {
                        continue;
                    }
                    this.shroudByPlayer.get(combatant)?.revealObject(object);
                    gameState.traits
                        .get(RadarTrait)
                        .addEventForPlayer(RadarEventType.EnemyObjectSensed, combatant, object.centerTile, gameState, true);
                }
            }
            if (object.gapGeneratorTrait) {
                this.gapGenerators.add(object);
            }
        }
    }
    [NotifyUnspawn.onUnspawn](object: any, gameState: any) {
        if (object.isBuilding()) {
            if (object.rules.spySat) {
                this.updateSpySat(object.owner, gameState);
            }
            if (object.rules.revealToAll) {
                this.revealedToAll.delete(object);
            }
            if (object.gapGeneratorTrait) {
                this.gapGenerators.delete(object);
            }
        }
    }
    [NotifyPower.onPowerLow](player: any, gameState: any) {
        this.updateGaps(gameState, player);
    }
    [NotifyPower.onPowerRestore](player: any, gameState: any) {
        this.updateGaps(gameState, player);
    }
    [NotifyPower.onPowerChange](player: any, gameState: any) { }
    /** Retail house flag +0x577A for `player`. */
    isSpySatActive(player: any): boolean {
        return this.spySatActive.has(player);
    }
    /**
     * Retail sub_508F60 (c:222915-222977, asm:469576-469690). The FIRST building of the house that has the SpySat
     * type flag, is not in limbo, is on the map and is not being sold decides; the flag is on when that building's
     * warped-out byte is clear (vtbl+0x1D4 = BuildingClass [ecx+270h], asm:1344261-1344264). A house with no such
     * building has the flag off. Power is never read. The flag goes on BEFORE revealMap (its updateGaps reads it) and
     * off BEFORE resetShroud.
     * ceiling: the retail next-mission = Selling test and the campaign byte +0x41B test are not ported; selling is
     * BuildStatus.BuildDown. Upgrade path: read the mission fields once buildings carry them.
     * Each change raises one SpySatChange event for the house (every peer, so the TriggerManager hash agrees); the
     * retail sounds (Rules+0x220/0x224 via PlayVocClass 0x750920, asm:469656-469661 / 469686-469691) are played by the
     * SoundHandler for the local player only, after the reveal / reset.
     * ceiling: a flag raised in Game.init (SpySat standing from the map start) has no subscriber yet, so it is silent;
     * retail raises it on the first HouseClass::AI. Upgrade path: init only clears the set and the first tick
     * recomputes, which moves the map reveal to tick 1 and may move the campaign pins.
     */
    updateSpySat(player: any, gameState: any): void {
        let first: any;
        for (const building of player.buildings) {
            if (building.rules.spySat && !building.limboData && building.isSpawned && building.buildStatus !== BuildStatus.BuildDown) {
                first = building;
                break;
            }
        }
        const want = !!first && !first.warpedOutTrait.isActive();
        const has = this.spySatActive.has(player);
        if (want && !has) {
            this.spySatActive.add(player);
            this.revealMap(player, gameState);
            gameState.events.dispatch(new SpySatChangeEvent(player, true));
        }
        else if (!want && has) {
            this.spySatActive.delete(player);
            this.resetShroud(player, gameState);
            gameState.events.dispatch(new SpySatChangeEvent(player, false));
        }
    }
    /** Retail ReshroudMap 0x50BD10 (c:225264-225271): resets the shroud only while the flag is off. */
    reshroudMap(player: any, gameState: any): void {
        if (!this.spySatActive.has(player)) {
            this.resetShroud(player, gameState);
        }
    }
    revealMap(player: any, gameState: any) {
        this.shroudByPlayer.get(player)?.revealAll();
        this.markOwnGapTiles(gameState, player);
        this.updateGaps(gameState);
    }
    resetShroud(player: any, gameState: any) {
        const shroud = this.shroudByPlayer.get(player);
        if (shroud) {
            shroud.reset();
            this.markOwnGapTiles(gameState, player);
            this.revealObjects(shroud, player, gameState);
        }
    }
    /**
     * The reveal pass over existing objects for `player` (retail 0x4ADFF0 /
     * 0x4ADCD0): the player's own objects, those of every house allied to
     * the player (mutual, or a one-way edge to it), and in a campaign those
     * of every house the player controls (`PlayerControl=yes`, controlsHouse).
     *
     * ceiling: the port reveals every object of every house allied to the
     * player (now also one-way sources). Retail 0x4ADFF0 (c:146150-146157)
     * reveals any object of a player-controlled house (House::IsHumanPlayer,
     * plus a per-object byte at +1051), but of a house allied to the player
     * only buildings (kind 6), and only when a RulesClass flag is set
     * (HIBYTE of RulesClass+RadarEventDurations[2] in ReSource's layout;
     * the ini key is not identified). Upgrade path: read c:146150-146157,
     * identify the flag and the +1051 byte, and gate the allied sources on
     * buildings and that flag.
     */
    revealObjects(shroud: any, player: any, gameState: any) {
        const sources = new Set<any>([player, ...gameState.alliances.getHousesAlliedTo(player)]);
        if (gameState.isCampaign) {
            for (const house of gameState.getAllPlayers()) {
                if (controlsHouse(player, house, true)) {
                    sources.add(house);
                }
            }
        }
        const objectsToReveal = [...sources].map((house: any) => house.getOwnedObjects()).flat();
        for (const object of objectsToReveal) {
            shroud.revealFrom(object);
        }
        this.revealedToAll.forEach((object) => shroud.revealObject(object));
    }
    updateGaps(gameState: any, specificPlayer?: any) {
        for (const gapGenerator of this.gapGenerators) {
            if (!specificPlayer || gapGenerator.owner === specificPlayer) {
                gapGenerator.gapGeneratorTrait.update(gapGenerator, gameState);
            }
        }
    }
    markOwnGapTiles(gameState: any, player: any) {
        for (const gapGenerator of this.gapGenerators) {
            if (gapGenerator.owner === player || gameState.alliances.areAllied(gapGenerator.owner, player)) {
                this.getPlayerShroud(player)?.toggleFlagsAround(gapGenerator.tile, gapGenerator.gapGeneratorTrait.radiusTiles, ShroudFlag.Darken, true);
            }
        }
    }
    dispose() {
        this.map.tileOccupation.onChange.unsubscribe(this.handleTileOccupationUpdate);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. A house goes in as its name and its
     * shroud as MapShroud.getHash. Skipped: map, alliances, getCombatants and
     * handleTileOccupationUpdate (references and callbacks).
     */
    getHash(): number {
        const out = [this.isCampaign ? 1 : 0, this.revealedToAll.size];
        for (const object of this.revealedToAll) {
            out.push(object.id);
        }
        out.push(this.gapGenerators.size);
        for (const object of this.gapGenerators) {
            out.push(object.id);
        }
        out.push(this.shroudByPlayer.size);
        for (const [player, shroud] of this.shroudByPlayer) {
            pushHashString(out, player?.name);
            out.push(shroud.getHash());
        }
        // Only when non-empty, so a game without a SpySat keeps its hash array (skirmish pin 597318738).
        if (this.spySatActive.size > 0) {
            out.push(this.spySatActive.size);
            for (const player of this.spySatActive) {
                pushHashString(out, player?.name);
            }
        }
        return fnv32a(out);
    }
    debugGetState(): { isCampaign: boolean; revealedToAll: number[]; gapGenerators: number[]; shrouds: Array<[string | null, number]>; spySatActive?: string[] } {
        return {
            isCampaign: this.isCampaign,
            revealedToAll: [...this.revealedToAll].map((object) => object.id),
            gapGenerators: [...this.gapGenerators].map((object) => object.id),
            shrouds: [...this.shroudByPlayer].map(([player, shroud]): [string | null, number] => [player?.name ?? null, shroud.getHash()]),
            ...(this.spySatActive.size > 0 ? { spySatActive: [...this.spySatActive].map((player) => player?.name) } : {}),
        };
    }
}
