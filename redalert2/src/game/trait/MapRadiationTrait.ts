import { Coords } from '../Coords';
import { StanceType } from '../gameobject/infantry/StanceType';
import type { Tile } from '../map/TileCollection';
import { X87Chop } from '../math/X87Chop';
import { rampCentreHeight } from '../theater/rampHeights';
import type { Rules } from '../rules/Rules';
import { Warhead } from '../Warhead';
import { EventDispatcher } from '../../util/event';
import { NotifyTick } from './interface/NotifyTick';
import { fnv32a, pushHashDouble } from '@/util/math';

type Cell = Pick<Tile, 'rx' | 'ry' | 'z' | 'rampType'>;
/** Leptons per height level (0x89E7C0). */
const LEVEL_LEPTONS = 104;
/** 0x65B9C0: the 3D distance between two cell centres in leptons, truncated. */
function centreDistance(a: Cell, b: Cell): number {
    const height = (cell: Cell) => LEVEL_LEPTONS * (cell.z + rampCentreHeight(cell.rampType));
    const dx = (a.rx - b.rx) * Coords.LEPTONS_PER_TILE, dy = (a.ry - b.ry) * Coords.LEPTONS_PER_TILE;
    const dz = height(a) - height(b);
    return Math.trunc(Math.sqrt(dx * dx + dy * dy + dz * dz));
}
interface RadSite {
    radLevel: number;
    spread: number;
    duration: number;
    timeLeft: number;
    levelTimer: number;
}

export class MapRadiationTrait {
    private radSites = new Map<Cell, RadSite>();
    private radLevelByTile = new Map<Cell, number>();
    private _onChange = new EventDispatcher();

    constructor(private map: any, private rules: Pick<Rules, 'radiation'>) {}

    get onChange() {
        return this._onChange.asEvent();
    }

    // ceiling: MapRenderable follows the cell level. Retail fades a separate
    // site light on RadLightDelay (0x65B800); give lights their own timer for parity.
    getRadLevel(tile: Cell): number | undefined {
        const level = this.radLevelByTile.get(tile) ?? 0;
        return Math.trunc(Math.min(this.rules.radiation.radLevelMax, level)) || undefined;
    }

    getRadSiteLevel(position: Cell): number | undefined {
        const site = this.radSites.get(position);
        return site && Math.trunc(site.radLevel * site.timeLeft / site.duration);
    }

    createRadSite(position: Cell, level: number, spread: number): void {
        const { radDurationMultiple, radLevelDelay } = this.rules.radiation;
        const affected = new Set<Cell>();
        const old = this.radSites.get(position);
        if (old) {
            level += this.getRadSiteLevel(position)!;
            spread = old.spread;
            // Deactivate (0x65BB50) includes the current step even at a boundary.
            this.changeCells(position, old, affected, Math.trunc(old.timeLeft / radLevelDelay) + 1);
        }
        const duration = level * radDurationMultiple;
        const site = { radLevel: level, spread, duration, timeLeft: duration, levelTimer: radLevelDelay };
        this.radSites.set(position, site);
        this.changeCells(position, site, affected);
        if (affected.size) this._onChange.dispatch(this, affected);
    }

    [NotifyTick.onTick](game: any): void {
        if (!this.radSites.size && !this.radLevelByTile.size) return;
        // End of port tick T is the start of retail frame T+1 (0x55AFB0):
        // walk sites newest first, then apply that frame's damage.
        const { radLevelDelay, radApplicationDelay } = this.rules.radiation;
        const affected = new Set<Cell>();
        for (const [position, site] of [...this.radSites].reverse()) {
            site.timeLeft--;
            if (--site.levelTimer <= 0) {
                this.changeCells(position, site, affected, 1);
                site.levelTimer = radLevelDelay;
            }
            if (site.timeLeft <= 0) this.radSites.delete(position);
        }
        if (affected.size) this._onChange.dispatch(this, affected);
        if (this.radLevelByTile.size && (game.currentTick + 1) % radApplicationDelay === 0)
            this.applyDamage(game);
    }

    private changeCells(base: Cell, site: RadSite, affected: Set<Cell>, removeSteps = 0): void {
        const { spread, radLevel, duration } = site;
        const radius = (spread + 0.5) * Coords.LEPTONS_PER_TILE;
        const steps = Math.trunc(duration / this.rules.radiation.radLevelDelay);
        for (let y = base.ry - spread; y <= base.ry + spread; y++) {
            for (let x = base.rx - spread; x <= base.rx + spread; x++) {
                const tile = this.map.tiles.getByMapCoords(x, y);
                if (!tile) continue;
                const distance = centreDistance(base, tile);
                if (distance > radius) continue;
                // The x87 works under the chop control word, in this order (0x65B9C0, 0x65BB50).
                const share = X87Chop.mul(X87Chop.div(radius - distance, radius), radLevel);
                const level = this.radLevelByTile.get(tile) ?? 0;
                // Zero steps intentionally divide by zero. The retail comparison
                // at 0x487D00 clears both negative results and NaN.
                const value = removeSteps
                    ? X87Chop.sub(level, X87Chop.mul(X87Chop.div(share, steps), removeSteps))
                    : X87Chop.add(level, share);
                if (value > 0) this.radLevelByTile.set(tile, value);
                else this.radLevelByTile.delete(tile);
                affected.add(tile);
            }
        }
    }

    private applyDamage(game: any): void {
        const radiation = this.rules.radiation;
        const warhead = new Warhead(game.rules.getWarhead(radiation.radSiteWarhead));
        for (const tile of this.radLevelByTile.keys()) {
            const level = this.getRadLevel(tile);
            if (!level) continue;
            const damage = Math.trunc(X87Chop.mul(level, radiation.radLevelFactor));
            for (const unit of game.map.getGroundObjectsOnTile(tile).filter((obj: any) => obj.isUnit() &&
                !(obj.isInfantry() && obj.stance === StanceType.Paradrop && obj.tileElevation > 1))) {
                if (warhead.canDamage(unit, tile, unit.zone)) {
                    const computedDamage = warhead.computeDamage(damage, unit, game);
                    if (computedDamage > 0) {
                        warhead.inflictDamage(computedDamage, unit, undefined, game, true, true);
                    }
                }
            }
        }
    }

    // SPEC-NET-HASHCOV-6: map and rules are references, _onChange carries events.
    getHash(): number {
        const out = [this.radSites.size];
        for (const [position, site] of this.radSites) {
            out.push(position.rx, position.ry, site.radLevel, site.spread, site.duration, site.timeLeft, site.levelTimer);
        }
        out.push(this.radLevelByTile.size);
        for (const [tile, level] of this.radLevelByTile) {
            out.push(tile.rx, tile.ry);
            pushHashDouble(out, level);
        }
        return fnv32a(out);
    }

    debugGetState() {
        return {
            radSites: [...this.radSites].map(([p, s]) => [p.rx, p.ry, s.radLevel, s.spread, s.duration, s.timeLeft, s.levelTimer]),
            radLevelByTile: [...this.radLevelByTile].map(([tile, level]) => [tile.rx, tile.ry, level]),
        };
    }
}
