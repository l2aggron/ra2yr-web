import { RadarTrait } from "@/game/trait/RadarTrait";
import { Coords } from "@/game/Coords";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { IonBlastEvent } from "@/game/event/IonBlastEvent";
import { TriggerAnimEvent } from "@/game/event/TriggerAnimEvent";
import { Warhead } from "@/game/Warhead";
import { AnimFrameClock } from "@/game/art/animDuration";
import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
import { Game } from "@/game/Game";

/** Retail PsyDom status values (PsyDom::Update). */
enum DominatorStatus {
    /** The first anim was just created; one frame to settle. */
    Charging = 1,
    /** Waiting for the first anim to reach DominatorFireAtPercentage. */
    Ready = 2,
    /** Fired; the second anim runs down to its last 11 frames. */
    Fired = 3,
    /** The second anim is within its last 11 frames; done under 2. */
    Winding = 4,
}

// Retail caps the capture sweep at 10 cells whatever the ini says.
const MAX_CAPTURE_RANGE = 10;

/**
 * Yuri's Psychic Dominator, paced by its own animations the way retail's
 * PsyDom is: the strike fires when DominatorFirstAnim reaches
 * DominatorFireAtPercentage, then the effect lives until DominatorSecondAnim
 * is about to end. Fire() deals DominatorDamage with DominatorWarhead (its own
 * CellSpread/Verses pick the radius and the targets - buildings, in stock
 * rules) and permanently captures every unit within DominatorCaptureRange.
 */
export class PsychicDominatorEffect extends SuperWeaponEffect {
    private phase = DominatorStatus.Charging;
    private clock?: AnimFrameClock;

    onStart(game: Game): void {
        // Retail SuperClass::Launch raises SuperweaponActivated at the target (0x6CC390).
        game.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile, game);
        const { dominatorFirstAnim, dominatorSecondAnim } = game.rules.general;
        // PsyDom::Start bails out unless both anims are set.
        if (!dominatorFirstAnim || !dominatorSecondAnim) {
            console.warn(`Psychic Dominator needs both DominatorFirstAnim and DominatorSecondAnim; got "${dominatorFirstAnim}" / "${dominatorSecondAnim}". Doing nothing.`);
            return;
        }
        this.clock = this.startAnim(game, dominatorFirstAnim);
        this.phase = DominatorStatus.Charging;
    }

    onTick(game: Game): boolean {
        if (!this.clock) {
            return true;
        }
        this.clock.tick();
        switch (this.phase) {
            case DominatorStatus.Charging:
                this.phase = DominatorStatus.Ready;
                return false;
            case DominatorStatus.Ready:
                // A percentage above 100 can never be reached: fire at the latest
                // when the first anim has run out, so the effect always ends.
                if (game.rules.general.dominatorFireAtPercentage * 0.01 <= this.clock.progress() ||
                    this.clock.framesLeft() === 0) {
                    this.phase = DominatorStatus.Fired;
                    this.fire(game);
                }
                return false;
            case DominatorStatus.Fired:
                if (this.clock.framesLeft() < 11) {
                    this.phase = DominatorStatus.Winding;
                }
                return false;
            case DominatorStatus.Winding:
                return this.clock.framesLeft() < 2;
        }
    }

    private startAnim(game: Game, name: string): AnimFrameClock {
        game.events.dispatch(new TriggerAnimEvent(name, this.tile));
        return new AnimFrameClock(game.art.getAnimation(name));
    }

    /** PsyDom::Fire, in retail order. */
    private fire(game: Game): void {
        // SPEC-SW-65: the ground wave precedes the second animation.
        game.events.dispatch(new IonBlastEvent(this.tile));
        this.clock = this.startAnim(game, game.rules.general.dominatorSecondAnim);
        this.detonate(game);
        // Retail queues Mission::Hunt for an AI owner's captures; here the bot's
        // mission controller picks up unassigned units on its next pass, so no order is issued (D-pd4).
        this.captureUnits(game);
    }

    private detonate(game: Game): void {
        const { dominatorWarhead, dominatorDamage } = game.rules.general;
        if (!dominatorWarhead) {
            console.warn("Psychic Dominator: [General] DominatorWarhead is empty, skipping the blast.");
            return;
        }
        let warheadRules;
        try {
            warheadRules = game.rules.getWarhead(dominatorWarhead);
        }
        catch (error) {
            console.warn(`Psychic Dominator: warhead "${dominatorWarhead}" not found, skipping the blast.`, error);
            return;
        }
        const warhead = new Warhead(warheadRules);
        const tile = this.tile;
        const bridge = game.map.tileOccupation.getBridgeOnTile(tile);
        const elevation = bridge?.tileElevation ?? 0;
        const zone = game.map.getTileZone(tile);
        // Retail credits the blast to the stale LightningStorm::Owner; we
        // credit the Dominator's owner (D-pd1, documented departure).
        warhead.detonate(game as any, dominatorDamage, tile, elevation, Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + elevation), zone, bridge ? CollisionType.OnBridge : CollisionType.None, game.createTarget(bridge, tile), { player: this.owner, weapon: undefined } as any, false, undefined, undefined);
    }

    /**
     * Retail's capture sweep: every non-building within the capture range
     * that is not psionic-immune, iron-curtained, a BalloonHover or airborne
     * becomes the owner's for good. No controller link is made - the capture
     * consumes no capacity and is never released. Own and allied units are
     * marked permanent too; only the owner change is skipped for the owner's
     * own (D-pd2).
     */
    private captureUnits(game: Game): any[] {
        const range = Math.min(Math.max(0, Math.ceil(game.rules.general.dominatorCaptureRange)), MAX_CAPTURE_RANGE);
        const captured: any[] = [];
        // Retail sweeps CellSpreadCount[range] cells - the rounded footprint
        // (9, 21, 37 for 1, 2, 3), not the (2r+1)^2 square RadialTileFinder
        // yields. Warhead.detonate has no reusable tile filter (it compares per
        // object distance), so keep a cell when its centre is within range+0.5:
        // matches the table for 1..3 (the r=2 corners sit at 2.83 > 2.5).
        const tileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, this.tile, { width: 1, height: 1 }, 0, range, () => true);
        let tile;
        while ((tile = tileFinder.getNextTile())) {
            if (Math.sqrt((tile.rx - this.tile.rx) * (tile.rx - this.tile.rx) + (tile.ry - this.tile.ry) * (tile.ry - this.tile.ry)) > range + 0.5) {
                continue;
            }
            for (const object of game.map.getGroundObjectsOnTile(tile)) {
                if (object.tile !== tile || object.isDestroyed || !this.isCapturable(object)) {
                    continue;
                }
                const controllable = object.mindControllableTrait;
                // Sever any existing link without restoring the previous owner.
                controllable.getController()?.mindControllerTrait?.cleanTarget(object);
                controllable.makePermanent();
                if (object.owner !== this.owner) {
                    game.changeObjectOwner(object, this.owner);
                }
                captured.push(object);
            }
        }
        return captured;
    }

    private isCapturable(object: any): boolean {
        return object.isUnit() &&
            !object.rules.immuneToPsionics &&
            !!object.mindControllableTrait &&
            !object.invulnerableTrait?.isActive() &&
            !object.rules.balloonHover &&
            object.zone !== ZoneType.Air;
    }
}
