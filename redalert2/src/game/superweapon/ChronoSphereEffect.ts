import { hitWithC4 } from "@/game/superweapon/hitWithC4";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { DeathType } from "@/game/gameobject/common/DeathType";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { MovementZone } from "@/game/type/MovementZone";
import { SpeedType } from "@/game/type/SpeedType";
import { isOnContactWarFactoryCell } from "@/game/gameobject/task/move/ExitFactoryTask";
import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
export class ChronoSphereEffect extends SuperWeaponEffect {
    private tile2: any;
    private objectsToTeleport: Array<{
        obj: any;
        destTile: any;
    }> = [];
    private delayTicks: number = 0;
    constructor(e: any, t: any, i: any, r: any) {
        super(e, t, i);
        this.tile2 = r;
        this.objectsToTeleport = [];
    }
    onStart(t: any): void {
        this.delayTicks = t.rules.general.chronoDelay;
        // Retail Launch 0x6CC4B2 raises two events: the first-click source tile, then the warp target.
        t.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile, t);
        t.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile2, t);
        let i = t.map.tiles;
        for (let o = -1; o <= 1; o++) {
            for (let e = -1; e <= 1; e++) {
                var r = i.getByMapCoords(this.tile.rx + o, this.tile.ry + e);
                if (r) {
                    var s: any, a = !!r.onBridgeLandType, n = i.getByMapCoords(this.tile2.rx + o, this.tile2.ry + e);
                    for (s of t.map.getGroundObjectsOnTile(r)) {
                        if (!s.isUnit() ||
                            s.tile !== r ||
                            s.onBridge !== a ||
                            (s.isInfantry() &&
                                s.stance === StanceType.Paradrop &&
                                2 < s.tileElevation) ||
                            s.isDisposed) {
                            continue;
                        }
                        // Retail releases a Naval parasite (the Squid) here, ahead
                        // of every skip below: SuperClass::Launch 0x6CC390, the
                        // exit at out/SuperClass_Launch_0x6CC390.c:393-400 against
                        // the skips at :423-430. A Squid on an Iron-Curtained ship
                        // leaves too. A Terror Drone stays in its host.
                        // ceiling: the port walks the 3x3 block column by column.
                        // Retail walks the table at 0xB0C038 (filled by 0x6CAE00,
                        // gamemd.exe.c:594261-594269): the centre, then E, NE, N,
                        // NW, W, SW, S, SE. A Squid placed on a cell that the walk
                        // has yet to reach is handled there as a unit of its own
                        // (Organic, so killed) on both sides, and the two orders
                        // disagree on which cells those are. Upgrade path: walk
                        // the block in the retail order.
                        s.parasiteableTrait?.onChronoWarpLaunch(s, t);
                        if (s.invulnerableTrait.isActive()) {
                            continue;
                        }
                        if (s.rules.organic && !s.rules.teleporter) {
                            t.destroyObject(s, { player: this.owner });
                            continue;
                        }
                        // Retail checks the war-factory contact after the
                        // organic kill (c:596188-596199, no factory gate there)
                        // and before anything else happens to a vehicle
                        // (c:596038-596046), so the no-destination kill below
                        // spares it as well.
                        if (isOnContactWarFactoryCell(s, t.map)) {
                            continue;
                        }
                        if (!n) {
                            t.destroyObject(s, { player: this.owner });
                        }
                        else if (!s.warpedOutTrait.isActive()) {
                            s.warpedOutTrait.setActive(true, true, t);
                            this.objectsToTeleport.push({
                                obj: s,
                                destTile: n,
                            });
                        }
                    }
                }
            }
        }
    }
    onTick(l: any): boolean {
        if (0 < this.delayTicks) {
            this.delayTicks--;
        }
        if (this.delayTicks) {
            return false;
        }
        for (let { obj: d, destTile: g } of this.objectsToTeleport) {
            if (d.isSpawned) {
                let i = false, r = g ? l.map.tileOccupation.getBridgeOnTile(g) : undefined, s = l.map.getGroundObjectsOnTile(g), a = s.find((e: any) => e.isBuilding());
                var c = s.some((e: any) => l.rules.general.padAircraft.includes(e.name)), h = l.rules.general.padAircraft.includes(d.name) &&
                    !!a?.helipadTrait &&
                    !!a.dockTrait?.getAllDockTiles().includes(g) &&
                    !a.dockTrait.hasReservedDockAt(a.dockTrait.getDockNumberByTile(g)) &&
                    a.owner === d.owner;
                let e = false, n = d.rules.speedType, o = d.isInfantry();
                if (d.rules.movementZone === MovementZone.Fly) {
                    n = SpeedType.Wheel;
                }
                var u = l.map.mapBounds.isWithinBounds(g);
                // Retail 0x718260 tests the curtain on every object of the cell, a building too,
                // before it looks for a free cell. Its hits name no attacker and no house.
                if (!r && a?.invulnerableTrait.isActive()) {
                    hitWithC4(l, d, undefined, true);
                    e = true;
                }
                if (!e && !(h || (l.map.terrain.getPassableSpeed(g, n, o, !!r) && u))) {
                    let t = false;
                    if (!c &&
                        (0 <
                            l.map.terrain.getPassableSpeed(g, n, o, !!r, undefined, true) ||
                            !u)) {
                        if (a) {
                            i = true;
                        }
                        let e = new RadialTileFinder(l.map.tiles, l.map.mapBounds, g, { width: 1, height: 1 }, 1, 15, (e: any) => 0 <
                            l.map.terrain.getPassableSpeed(e, n, o, !!e.onBridgeLandType) &&
                            !l.map.terrain.findObstacles({ tile: e, onBridge: !!e.onBridgeLandType }, d).length);
                        u = e.getNextTile();
                        if (u) {
                            g = u;
                            r = l.map.tileOccupation.getBridgeOnTile(g);
                            s = l.map.getGroundObjectsOnTile(g);
                            t = true;
                        }
                    }
                    if (!t) {
                        d.moveTrait.teleportUnitToTile(g, r, true, false, l);
                        d.warpedOutTrait.setActive(false, true, l);
                        if (l.map.getTileZone(g) === ZoneType.Water) {
                            d.deathType = DeathType.Sink;
                        }
                        l.destroyObject(d, { player: this.owner });
                        e = true;
                    }
                }
                for (let t of s) {
                    if (!t.isDisposed &&
                        t.isUnit() &&
                        !this.objectsToTeleport.some(({ obj: e }) => e === t) &&
                        !(t.onBridge !== !!r && t.tile === g) &&
                        !(2 < Math.abs(t.tileElevation - d.tileElevation))) {
                        if (t.invulnerableTrait.isActive()) {
                            if (!e) {
                                hitWithC4(l, d, undefined, true);
                                e = true;
                            }
                            continue;
                        }
                        // teleportUnitToTile restores the intended sub-cell after movement.
                        if (o && t.isInfantry() && t.position.subCell !== d.position.desiredSubCell) {
                            continue;
                        }
                        hitWithC4(l, t, undefined, true);
                    }
                }
                if (!e) {
                    d.moveTrait.teleportUnitToTile(g, r, true, false, l);
                    if (h && a?.dockTrait) {
                        h = a.dockTrait.getAllDockTiles().indexOf(g);
                        a.dockTrait.undockUnitAt(h);
                        if (a.dockTrait.hasReservedDockAt(h)) {
                            throw new Error("Target building dock is already reserved by another unit");
                        }
                        a.dockTrait.dockUnitAt(d, h);
                    }
                    if (i) {
                        d.warpedOutTrait.setTimed(l.rules.general.chronoDelay, false, l);
                    }
                    else {
                        d.warpedOutTrait.setActive(false, true, l);
                    }
                }
            }
        }
        return true;
    }
}
