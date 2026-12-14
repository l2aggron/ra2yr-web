import { ObjectType } from '@/engine/type/ObjectType';
import { getAnimDurationTicks } from '@/game/art/animDuration';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { deckBridgeOnTile, placeOnBridgeLevel } from '@/game/map/bridgeLevel';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { SpeedType } from '@/game/type/SpeedType';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { NotifyTick } from './interface/NotifyTick';

import { fnv32a, pushHashString } from '@/util/math';
/** How far retail's MapClass::NearByLocation looks for somewhere to put the result. */
const NEARBY_SEARCH_RADIUS = 2;

interface PendingAnim {
    animName: string;
    tile: any;
    onBridge: boolean;
    /** The layer `tile` is held on (Terrain.reserveCell) until the entry is finished with. */
    reservedOnDeck: boolean;
    owner: any;
    ticksLeft: number;
    /**
     * Created on the first placement attempt and kept across retries, so a
     * blocked cell costs no extra object ids. Retail builds a fresh
     * InfantryClass on every attempt; the cache is rebuilt whenever the owner
     * retail would ask again (see `productOwner`) is a different house.
     */
    product?: any;
    /** The house `product` was built for; a change of answer rebuilds the product. */
    productOwner?: any;
}

/**
 * The "an animation makes a unit when it ends" hook, retail AnimClass::Update
 * @0x423AC0: an AnimTypeClass with MakeInfantry=N creates
 * Rules->AnimToInfantry[N] at the animation's cell, owned by the animation's
 * house, and rewinds a frame to retry when the cell will not take it. Stock
 * rules use it for exactly one thing - [GENDEATH], the InfDeath=9 mutation
 * animation, index 0 of the one-entry list [General] AnimToInfantry=BRUTE.
 *
 * The mutation itself is the guarded arm of InfantryClass::ReceiveDamage
 * @0x517FA0: the cell must be foot-walkable (or the man on a bridge), hold no
 * building, and NearByLocation must find somewhere to put the result. Any of
 * those failing means an ordinary Die2 death - no animation, no Brute.
 */
export class AnimToInfantryTrait {
    private pending: PendingAnim[] = [];

    /**
     * The InfDeath=9 arm. Returns whether the man mutates; false means the
     * caller falls through to the ordinary death retail plays there.
     */
    scheduleMutation(infantry: any, killer: any, game: any): boolean {
        const animName = game.rules.general.infantryMutate;
        if (!animName) {
            return false;
        }
        const tile = infantry.tile;
        const onBridge = !!infantry.onBridge;
        // GroundSpeedTable[cell->LandType * 9] != 0.0f || OnBridge - the land
        // itself must take a man; standing objects are the next two checks.
        if (!onBridge && !game.map.terrain.getPassableSpeed(tile, SpeedType.Foot, true, false, [], true)) {
            return false;
        }
        if (game.map.getGroundObjectsOnTile(tile).some((obj: any) => obj.isBuilding())) {
            return false;
        }
        if (!this.findNearbyLocation(tile, game)) {
            return false;
        }
        // InfantryClass_ReceiveDamage_0x517FA0.c:368: the GENDEATH anim marks
        // its cell's occupation bits (AnimClass::MarkAllOccupationBits 0x426270),
        // and AnimClass::Update re-marks them every frame
        // (AnimClass_Update_0x423AC0.c:83-88) until the product is placed.
        // The hold is filed under the layer the man stands on: retail writes the
        // alt flags (+0x128) only for a raised deck and +0x124 otherwise, and
        // getBridgeOnTile answers only for a raised deck (a low bridge is the
        // cell's ground, SPEC-BRDG-29).
        const reservedOnDeck = onBridge && !!game.map.tileOccupation.getBridgeOnTile(tile);
        game.map.terrain.reserveCell(tile, reservedOnDeck);
        this.pending.push({
            animName,
            tile,
            onBridge,
            reservedOnDeck,
            owner: killer,
            ticksLeft: getAnimDurationTicks(game.art.getAnimation(animName)),
        });
        return true;
    }

    /** Retail MapClass::NearByLocation: is there anywhere around to put the result? */
    private findNearbyLocation(tile: any, game: any): any {
        return new RadialTileFinder(game.map.tiles, game.map.mapBounds, tile, { width: 1, height: 1 }, 0, NEARBY_SEARCH_RADIUS, (candidate: any) => game.map.terrain.getPassableSpeed(candidate, SpeedType.Foot, true, !!candidate.onBridgeLandType) > 0 &&
            Math.abs(candidate.z - tile.z) < 2).getNextTile();
    }

    [NotifyTick.onTick](game: any): void {
        for (const entry of [...this.pending]) {
            if (entry.ticksLeft-- > 0) {
                continue;
            }
            if (this.makeInfantry(entry, game)) {
                this.pending.splice(this.pending.indexOf(entry), 1);
            }
        }
    }

    /** Returns whether the entry is finished with - spawned, or nothing to spawn. */
    private makeInfantry(entry: PendingAnim, game: any): boolean {
        const index = game.art.getAnimation(entry.animName).makeInfantry;
        const animToInfantry: string[] = game.rules.general.animToInfantry;
        if (index < 0 || index >= animToInfantry.length) {
            this.releaseCell(entry, game);
            return true;
        }
        const typeName = animToInfantry[index];
        if (!game.rules.hasObject(typeName, ObjectType.Infantry)) {
            console.warn(`[AnimToInfantryTrait] ${entry.animName} MakeInfantry=${index} names "${typeName}", which is not an infantry type; nothing created.`);
            this.releaseCell(entry, game);
            return true;
        }
        // Retail AnimClass_Update_0x423AC0.c:513 asks this on EVERY attempt,
        // including each retry after `--Animation` (:537-539), so the owner
        // can change between a blocked attempt and the one that lands.
        const owner = entry.owner && !entry.owner.defeated ? entry.owner : game.getCivilianPlayer();
        if (!owner) {
            // ceiling: a campaign map may hold no house of side Civilian
            // (map-houses 1.2a), so the fallback finds none. Retail's path for
            // a null house here was not read; the port makes no unit and ends
            // the entry, as for a MakeInfantry index with nothing to make.
            this.releaseCell(entry, game);
            return true;
        }
        if (!entry.product || entry.productOwner !== owner) {
            // Retail AnimClass_Update_0x423AC0.c:513: `if (!Owner ||
            // Owner->+0x1F5) Owner = the Civilian house`. +0x1F5 is HouseClass::Defeated (YRpp
            // HouseClass.h:847), so an unowned GENDEATH, or one whose house
            // was defeated during the animation, still produces a Brute -
            // a civilian one.
            const product = game.createUnitForPlayer(game.rules.getObject(typeName, ObjectType.Infantry), owner);
            // Wiki-backed only (cnc-wiki-genetic-mutator-wikitext.md:62): the
            // Brute starts veteran when its owner can train veteran infantry of
            // that type. The retail site was not read; this is the rule every
            // other unit the engine hands a house follows (ParadropEffect.ts:146,
            // FactoryTrait.ts:186). The Civilian house trains nothing.
            if (owner.isCombatant() && product.rules.trainable && owner.canProduceVeteran(product.rules)) {
                product.veteranTrait?.setVeteranLevel(VeteranLevel.Veteran);
            }
            entry.product = product;
            entry.productOwner = owner;
        }
        // Retail AnimClass::Update 0x423AC0 (AnimClass_Update_0x423AC0.c:541-554)
        // re-reads the cell after Unlimbo and, when the cell carries a bridge
        // and its floor is STRICTLY below the animation's Z, marks the new man
        // OnBridge. The animation's Z is the victim's own Location
        // (InfantryClass_ReceiveDamage_0x517FA0.c:303-306,347-350), which our
        // pending entry does not carry - `entry.onBridge`, captured from the
        // victim, stands in for that comparison. A man on a low bridge is not
        // marked in the first place (the low bridge is his cell's ground,
        // SPEC-BRDG-29), and `deckBridgeOnTile` keeps the strictness for a
        // deck that was destroyed during the animation.
        //
        // Derived ONCE, because the obstacle test below and the placement have
        // to be talking about the same layer: the deck can be destroyed during
        // the animation's ~60 ticks, and asking twice would let the man be
        // cleared against the deck and then put down on the ground.
        const deck = entry.onBridge ? deckBridgeOnTile(game.map.tileOccupation, entry.tile) : undefined;
        if (game.map.terrain.findObstacles({ tile: entry.tile, onBridge: deck }, entry.product).length) {
            // Retail's `--this->Animation; return`: the animation replays its
            // last frame and tries again, so the unit arrives late, not never.
            return false;
        }
        // AnimClass_Update_0x423AC0.c:510 unmarks the cell just before the
        // Unlimbo; a failed attempt above keeps the hold, which is retail's
        // re-mark on the next frame (:83-88).
        this.releaseCell(entry, game);
        placeOnBridgeLevel(game.map, entry.product, entry.tile, deck);
        game.spawnObject(entry.product, entry.tile);
        // AnimClass_Update_0x423AC0.c:557-559: when the owner (after the
        // Civilian fallback above) is not IsHumanPlayer (HouseClass+0x1EC),
        // the product is queued on Mission::Hunt (QueueMission(0xF)). A house
        // here is human when it is neither AI nor neutral.
        if (owner.isAi || owner.isNeutral) {
            entry.product.unitOrderTrait.addTask(new HuntTask(game));
        }
        return true;
    }

    private releaseCell(entry: PendingAnim, game: any): void {
        game.map.terrain.releaseCell(entry.tile, entry.reservedOnDeck);
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. Houses go in as their names, the product as its id. */
    getHash(): number {
        const out = [this.pending.length];
        for (const entry of this.pending) {
            pushHashString(out, entry.animName);
            out.push(entry.tile?.rx ?? -1, entry.tile?.ry ?? -1, entry.onBridge ? 1 : 0, entry.reservedOnDeck ? 1 : 0);
            pushHashString(out, entry.owner?.name);
            out.push(entry.ticksLeft, entry.product?.id ?? -1);
            pushHashString(out, entry.productOwner?.name);
        }
        return fnv32a(out);
    }
    debugGetState(): { pending: Array<Record<string, unknown>> } {
        return {
            pending: this.pending.map((entry) => ({
                animName: entry.animName,
                tileRx: entry.tile?.rx ?? -1,
                tileRy: entry.tile?.ry ?? -1,
                onBridge: entry.onBridge,
                reservedOnDeck: entry.reservedOnDeck,
                owner: entry.owner?.name ?? null,
                ticksLeft: entry.ticksLeft,
                product: entry.product?.id ?? -1,
                productOwner: entry.productOwner?.name ?? null,
            })),
        };
    }
}
