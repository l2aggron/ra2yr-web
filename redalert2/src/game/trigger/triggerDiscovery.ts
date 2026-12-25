import type { GameObject } from '@/game/gameobject/GameObject';
import type { Techno } from '@/game/gameobject/Techno';

/** SPEC-TRIG-129. First sight marks the techno before the owner and tag tests (0x6F4960). */
export function* discoveryRaises(
    objects: Iterable<GameObject>, isVisible: (obj: Techno) => boolean, discovered: Set<number>,
): Generator<Techno> {
    for (const obj of objects) {
        if (!obj.isTechno() || discovered.has(obj.id) || !isVisible(obj as Techno)) continue;
        discovered.add(obj.id);
        yield obj as Techno;
    }
}
