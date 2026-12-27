import { fnv32a } from '@/util/math';

interface Cell { rx: number; ry: number }
interface Tiles {
    getMapSize(): { width: number };
    getByMapCoords(rx: number, ry: number): Cell | undefined;
}

/** Cell+0x7C, one signed sensor count per house. */
export class CloakSensorMap {
    private counts = new Map<number, number>();

    constructor(private tiles: Tiles) {}

    private key(tile: Cell): number {
        return tile.ry * this.tiles.getMapSize().width + tile.rx;
    }

    senses(tile: Cell): boolean {
        return (this.counts.get(this.key(tile)) ?? 0) > 0;
    }

    add(tile: Cell, radius: number): void {
        this.change(tile, radius, 1);
    }

    remove(tile: Cell, radius: number): void {
        this.change(tile, radius, -1);
    }

    private change(center: Cell, radius: number, delta: number): void {
        for (let dy = -radius; dy < radius; dy++) {
            for (let dx = -radius; dx < radius; dx++) {
                if (dx * dx + dy * dy >= radius * radius) continue;
                const tile = this.tiles.getByMapCoords(center.rx + dx, center.ry + dy);
                if (!tile) continue;
                const key = this.key(tile);
                const count = (this.counts.get(key) ?? 0) + delta;
                if (count === 0) this.counts.delete(key);
                else this.counts.set(key, count);
            }
        }
    }

    /** SPEC-NET-HASHCOV-6. The same coverage can arise in different orders. */
    getHash(): number {
        return fnv32a([this.counts.size, ...this.debugGetState().flat()]);
    }

    debugGetState(): [number, number][] {
        return [...this.counts].sort(([a], [b]) => a - b);
    }
}
