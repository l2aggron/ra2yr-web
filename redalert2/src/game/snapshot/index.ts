import AppLogger from '@/util/logger';
import type { Game } from '../Game';
import { QuadTree } from '@/util/QuadTree';
import { classes, classIds } from './classes';
import { afterRestore, bindCallbacks, taskCallback, bindings, omit, packGraphs, restoreGraphs, references } from './hooks';

const loggerPrototype = Object.getPrototypeOf(AppLogger.get('move'));
const VERSION = 1;
type Value = string | number | boolean | null | ['ref' | 'taskCallback', number] | ['path' | 'logger', string]
    | ['undefined' | '-0' | 'NaN' | 'Infinity' | '-Infinity'];
interface Row {
    type: string;
    anchor?: string;
    fields?: Record<string, Value>;
    items?: Value[];
    bytes?: string;
    buffer?: Value;
    offset?: number;
    length?: number;
    countAttached?: boolean;
}

export interface Snapshot {
    version: number;
    gameOpts: Game['gameOpts'];
    tick: number;
    hash: number;
    objects: Row[];
    weapons: string[];
    projectiles: string[];
}

export function encode(game: Game): Snapshot {
    const { anchors, keep } = bindings(game);
    const paths = references(game);
    const ids = new Map<object, number>();
    const pending: { value: any; path: string }[] = [];
    const objects: Row[] = [];
    const callbacks = new Map<Function, any>();
    const configs = new Set<object>();
    const tags = new Set((game.triggers as any)?.tagInstances?.values());

    function pack(value: any, path: string): Value {
        if (value === undefined) return ['undefined'];
        if (typeof value === 'number') {
            if (Object.is(value, -0)) return ['-0'];
            if (!Number.isFinite(value)) return [Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity'];
        }
        if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) return value;
        if (callbacks.has(value)) return ['taskCallback', ids.get(callbacks.get(value))!];
        if (typeof value !== 'object') throw Error('Unsupported ' + typeof value + ' at ' + path);
        if (Object.getPrototypeOf(value) === loggerPrototype) return ['logger', value.context.name];
        const external = paths.get(value);
        if (external) return ['path', external];
        let id = ids.get(value);
        if (id === undefined) {
            id = pending.length;
            ids.set(value, id);
            pending.push({ value, path });
        }
        return ['ref', id];
    }

    pack(game, 'game');
    for (const { value, path } of pending) {
        bindCallbacks(value, callbacks);
        const anchor = anchors.get(value);
        const type = classIds.get(Object.getPrototypeOf(value));
        if (!type) throw Error('Unknown class at ' + path + ' (' + value.constructor?.name + ')');
        const row: Row = { type, anchor };
        objects.push(row);
        if (value instanceof ArrayBuffer) {
            const bytes = new Uint8Array(value);
            let binary = '';
            for (let i = 0; i < bytes.length; i += 8192) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            }
            row.bytes = btoa(binary);
            continue;
        }
        // ceiling: registered numeric views use native byte order. Add an
        // endian marker before exchanging snapshots with big-endian hosts.
        if (ArrayBuffer.isView(value)) {
            row.buffer = pack(value.buffer, path + '.buffer');
            row.offset = value.byteOffset;
            row.length = (value as Uint8Array).length;
            continue;
        }
        if (value instanceof QuadTree) configs.add((value as any).config);
        if (value instanceof Map) {
            row.items = [];
            let i = 0;
            for (const [key, entry] of value) {
                row.items.push(pack(key, path + '.key.' + i), pack(entry, path + '.value.' + i++));
            }
        } else if (value instanceof Set) {
            row.items = Array.from(value, (item, i) => pack(item, path + '.' + i));
        } else if (Array.isArray(value)) {
            row.length = value.length;
        }
        const preserved = keep.get(value);
        for (const key of Reflect.ownKeys(value)) {
            if (typeof key !== 'string') throw Error('Unsupported symbol at ' + path);
            if (key === 'length' && Array.isArray(value)) continue;
            if (omit(value, key, preserved) || (key === 'getKey' && configs.has(value))) continue;
            const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
            if (descriptor.get && key === 'instanceCount' && tags.has(value)) {
                row.countAttached = true;
                continue;
            }
            if (!('value' in descriptor)) throw Error('Unsupported accessor at ' + path + '.' + key);
            if (anchor && typeof descriptor.value === 'function') continue;
            (row.fields ??= Object.create(null))[key] = pack(
                value === game.map?.terrain && key === 'passabilityGraphs'
                    ? packGraphs(descriptor.value) : descriptor.value, path + '.' + key);
        }
    }
    return {
        weapons: Array.from((game.rules as any).cachedWeaponRules?.keys() ?? []),
        projectiles: Array.from((game.rules as any).cachedProjectileRules?.keys() ?? []),
        version: VERSION, gameOpts: JSON.parse(JSON.stringify(game.gameOpts)),
        tick: game.currentTick, hash: game.getHash(), objects,
    };
}

function reverse(paths: Map<any, string>) {
    const result = new Map<string, any>();
    for (const [value, path] of paths) result.set(path, value);
    return result;
}

// Call after start(), before the first tick or any screen subscriptions.
// Discard the fresh game on failure. The overlay can already have replaced fields.
export function restore(game: Game, snapshot: Snapshot): void {
    if (snapshot.version !== VERSION) throw Error('Unsupported snapshot version');
    const { anchors, keep } = bindings(game);
    const fresh = reverse(anchors);
    // Replay lazy rule lookups in their original insertion order before indexing paths.
    for (const name of snapshot.weapons) game.rules.getWeapon(name);
    for (const name of snapshot.projectiles) game.rules.getProjectile(name);
    const paths = reverse(references(game));
    const getKey = game.map?.technosByTile?.config.getKey;
    const objects = snapshot.objects.map(({ type, anchor, length, bytes }) => {
        if (anchor) {
            const target = fresh.get(anchor);
            if (!target || classIds.get(Object.getPrototypeOf(target)) !== type) {
                throw Error('Missing or incompatible anchor ' + anchor);
            }
            return target;
        }
        const ctor = classes.get(type);
        if (!ctor) throw Error('Unknown snapshot class ' + type);
        if (ctor === Array) return new Array(length);
        if (ctor === Map) return new Map();
        if (ctor === Set) return new Set();
        if (ctor === ArrayBuffer) {
            const binary = atob(bytes!);
            const data = new Uint8Array(binary.length);
            for (let i = 0; i < data.length; i++) data[i] = binary.charCodeAt(i);
            return data.buffer;
        }
        if (ctor.prototype.BYTES_PER_ELEMENT) return undefined;
        return Object.create(ctor.prototype);
    });
    if (objects[0] !== game) throw Error('Missing snapshot root');
    function unpack(value: Value): any {
        if (!Array.isArray(value)) return value;
        switch (value[0]) {
            case 'ref':
                if (objects[value[1]] !== undefined) return objects[value[1]];
                break;
            case 'taskCallback': return taskCallback(objects[value[1]], game);
            case 'logger': return AppLogger.get(value[1]);
            case 'path':
                if (paths.has(value[1])) return paths.get(value[1]);
                break;
            case 'undefined': return undefined;
            case '-0': return -0;
            case 'NaN': return NaN;
            case 'Infinity': return Infinity;
            case '-Infinity': return -Infinity;
        }
        throw Error('Invalid snapshot value ' + value);
    }
    // Buffers can occur after their views. Allocate every view before wiring any edges.
    snapshot.objects.forEach(({ type, buffer, offset, length }, i) => {
        if (objects[i] !== undefined) return;
        const View = classes.get(type) as Uint8ArrayConstructor;
        objects[i] = new View(unpack(buffer!), offset, length);
    });
    snapshot.objects.forEach(({ fields, items, countAttached }, i) => {
        const target = objects[i];
        const preserved = keep.get(target);
        if (preserved) {
            for (const key of Object.keys(target)) {
                if (!preserved.has(key) && typeof target[key] !== 'function' &&
                    !Object.prototype.hasOwnProperty.call(fields ?? {}, key)) delete target[key];
            }
        }
        if (items) {
            if (target instanceof Map) {
                target.clear();
                for (let j = 0; j < items.length; j += 2) target.set(unpack(items[j]), unpack(items[j + 1]));
            } else if (target instanceof Set) {
                target.clear();
                for (const item of items) target.add(unpack(item));
            } else {
                throw Error('Unexpected collection entries');
            }
        }
        for (const key in fields) {
            Object.defineProperty(target, key, {
                value: unpack(fields[key]), writable: true, enumerable: true, configurable: true,
            });
        }
        if (countAttached) Object.defineProperty(target, 'instanceCount', {
            get: () => target.attached.size, enumerable: true, configurable: true,
        });
    });
    for (const value of objects) afterRestore(value, getKey);
    restoreGraphs(game.map?.terrain);
    const hash = game.getHash();
    if (hash !== snapshot.hash || game.currentTick !== snapshot.tick) {
        const message = 'Snapshot hash mismatch at tick ' + game.currentTick + ': ' + hash + ' expected ' + snapshot.hash;
        console.error(message);
        throw Error(message);
    }
}

export async function compress(snapshot: Snapshot): Promise<Uint8Array> {
    const stream = new Blob([JSON.stringify(snapshot)]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decompress(bytes: Uint8Array): Promise<Snapshot> {
    const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
}
