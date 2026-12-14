import { fnv32a } from '@/util/math';
export class SharedDetectDisguiseTrait {
    private objects: Set<any>;
    constructor() {
        this.objects = new Set();
    }
    add(object: any): void {
        this.objects.add(object);
    }
    delete(object: any): void {
        this.objects.delete(object);
    }
    has(object: any): boolean {
        return this.objects.has(object);
    }
    dispose(): void {
        this.objects.clear();
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        const out = [this.objects.size];
        for (const object of this.objects) {
            out.push(object.id);
        }
        return fnv32a(out);
    }
    debugGetState(): { objects: number[] } {
        return { objects: [...this.objects].map((object) => object.id) };
    }
}
