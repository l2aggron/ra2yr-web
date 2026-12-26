import AppLogger from '@/util/logger';
import type { Game } from '../Game';
import { QuadTree } from '@/util/QuadTree';
import { classes, classIds } from './classes';
import { afterRestore, bindings, isScreenEvent, omit, packGraphs, restoreGraphs, references } from './hooks';

const loggerPrototype = Object.getPrototypeOf(AppLogger.get('move'));
export const VERSION = 1;
type Value = string | number | boolean | null | ['ref', number] | ['path' | 'logger', string]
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
    holes?: string;
    // Column-major triples: last update, raw distance, live distance.
    distances?: (number | null)[];
}

export interface Snapshot {
    version: number;
    gameOpts: Game['gameOpts'];
    tick: number;
    hash: number;
    objects: Row[];
    weapons: string[];
    projectiles: string[];
    warheads: string[];
    landTypes: number[];
    ruleSections: string[];
    artSections: string[];
}

function isIndex(key: string) {
    return /^(0|[1-9]\d*)$/.test(key) && Number(key) < 0xffffffff;
}

function ruleNames(cache?: Map<string, { name: string }>) {
    return Array.from(cache?.values() ?? [], rule => rule.name);
}

export function encode(game: Game): Snapshot {
    const { anchors, keep } = bindings(game);
    const paths = references(game);
    const ids = new Map<object, number>();
    const pending: { value: any; path: string }[] = [];
    const objects: Row[] = [];
    const configs = new Set<object>();
    const screenEvents = new Set<object>();
    const tags = new Set((game.triggers as any)?.tagInstances?.values());

    function pack(value: any, path: string): Value {
        if (value === undefined) return ['undefined'];
        if (typeof value === 'number') {
            if (Object.is(value, -0)) return ['-0'];
            if (!Number.isFinite(value)) return [Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity'];
        }
        if (value === null || ['number', 'string', 'boolean'].includes(typeof value)) return value;
        const external = paths.get(value);
        if (external) return ['path', external];
        if (typeof value !== 'object') throw Error('Unsupported ' + typeof value + ' at ' + path);
        if (Object.getPrototypeOf(value) === loggerPrototype) return ['logger', value.context.name];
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
        const anchor = anchors.get(value);
        const type = classIds.get(Object.getPrototypeOf(value));
        if (!type) throw Error('Unknown class at ' + path + ' (' + value.constructor?.name + ')');
        const row: Row = { type, anchor };
        objects.push(row);
        if (anchor?.endsWith('.distance')) {
            row.distances = [];
            for (const column of value.cells) {
                for (const cell of column) {
                    row.distances.push(cell.lastUpdatedTick, cell.value.rawValue, cell.value.liveValue);
                }
            }
        }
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
            // Account for sparse slots in the payload without turning holes into undefined.
            const holes = value.length - Object.keys(value).filter(key => isIndex(key)).length;
            if (holes) row.holes = '.'.repeat(holes);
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
            if (isScreenEvent(value, key, descriptor.value)) screenEvents.add(descriptor.value);
            if (key === 'listeners' && screenEvents.has(value) && descriptor.value instanceof Set) {
                (row.fields ??= Object.create(null))[key] = pack(new Set(), path + '.' + key);
                continue;
            }
            (row.fields ??= Object.create(null))[key] = pack(
                value === game.map?.terrain && key === 'passabilityGraphs'
                    ? packGraphs(descriptor.value) : descriptor.value, path + '.' + key);
        }
    }
    return {
        weapons: ruleNames((game.rules as any).cachedWeaponRules),
        projectiles: ruleNames((game.rules as any).cachedProjectileRules),
        warheads: ruleNames(game.rules.warheadRules),
        landTypes: Array.from((game.rules as any).landRules?.keys() ?? []),
        // Synthesized projectile, land and debris sections also have positional paths.
        ruleSections: Array.from((game.rules.getIni?.() as any)?.sections?.keys() ?? []),
        artSections: Array.from(game.art?.getIni?.()?.sections?.keys() ?? []),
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
    for (const { anchor, distances } of snapshot.objects) {
        if (!anchor?.endsWith('.distance')) continue;
        const grid = fresh.get(anchor);
        if (!grid || !Array.isArray(distances) || distances.length !== 3 * grid.width * grid.height) {
            throw Error('Invalid build space grid');
        }
        for (let i = 0; i < distances.length; i++) {
            if (typeof distances[i] !== 'number' && !(i % 3 === 0 && distances[i] === null)) {
                throw Error('Invalid build space grid');
            }
        }
    }
    // Replay lazy rule lookups in their original insertion order before indexing paths.
    for (const name of snapshot.ruleSections) game.rules.getIni().getOrCreateSection(name);
    for (const name of snapshot.artSections) game.art.getIni().getOrCreateSection(name);
    for (const type of snapshot.landTypes) game.rules.getLandRules(type);
    for (const name of snapshot.warheads) game.rules.getWarhead(name);
    for (const name of snapshot.weapons) game.rules.getWeapon(name);
    for (const name of snapshot.projectiles) game.rules.getProjectile(name);
    const paths = reverse(references(game));
    const getKey = game.map?.technosByTile?.config.getKey;
    const objects = snapshot.objects.map(({ type, anchor, length, bytes, fields, holes }) => {
        if (anchor) {
            const target = fresh.get(anchor);
            if (!target || classIds.get(Object.getPrototypeOf(target)) !== type) {
                throw Error('Missing or incompatible anchor ' + anchor);
            }
            return target;
        }
        const ctor = classes.get(type);
        if (!ctor) throw Error('Unknown snapshot class ' + type);
        if (ctor === Array) {
            const keys = Object.keys(fields ?? {}).filter(isIndex);
            if (typeof holes !== 'undefined' && typeof holes !== 'string' ||
                length !== keys.length + (holes?.length ?? 0) || keys.some(key => Number(key) >= length!) ||
                Object.hasOwn(fields ?? {}, 'length')) throw Error('Invalid snapshot array');
            return new Array(length);
        }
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
                if (Number.isInteger(value[1]) && objects[value[1]] !== undefined) return objects[value[1]];
                break;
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
        if (!Array.isArray(buffer) || buffer[0] !== 'ref' || !Number.isInteger(buffer[1]) ||
            !(objects[buffer[1]] instanceof ArrayBuffer) || !Number.isInteger(offset) || !Number.isInteger(length)) {
            throw Error('Invalid snapshot view buffer');
        }
        objects[i] = new View(objects[buffer[1]], offset, length);
    });
    // Resolve every edge before touching anchors. Repeat lookups during wiring
    // to avoid retaining a second copy of all the fields of a campaign map.
    snapshot.objects.forEach(({ fields, items }, i) => {
        const target = objects[i];
        if (items !== undefined) {
            if (!Array.isArray(items) || !(target instanceof Map || target instanceof Set) ||
                (target instanceof Map && items.length % 2)) throw Error('Unexpected collection entries');
            for (const item of items) unpack(item);
        }
        for (const key in fields) unpack(fields[key]);
    });
    snapshot.objects.forEach(({ fields, items, countAttached, distances, anchor }, i) => {
        const target = objects[i];
        if (anchor?.endsWith('.distance')) {
            let offset = 0;
            for (const column of target.cells) {
                for (const cell of column) {
                    cell.lastUpdatedTick = distances![offset++];
                    cell.value.rawValue = distances![offset++];
                    cell.value.liveValue = distances![offset++];
                }
            }
        }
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
            } else {
                target.clear();
                for (const item of items) target.add(unpack(item));
            }
        }
        for (const key in fields) {
            if (preserved?.has(key)) continue;
            Object.defineProperty(target, key, {
                value: unpack(fields[key]), writable: true, enumerable: true, configurable: true,
            });
        }
        if (countAttached) Object.defineProperty(target, 'instanceCount', {
            get: () => target.attached.size, enumerable: true, configurable: true,
        });
    });
    for (const value of objects) afterRestore(value, getKey, game.art);
    restoreGraphs(game.map?.terrain);
    const hash = game.getHash();
    if (hash !== snapshot.hash || game.currentTick !== snapshot.tick) {
        const message = 'Snapshot hash mismatch at tick ' + game.currentTick + ': ' + hash + ' expected ' + snapshot.hash;
        console.error(message);
        throw Error(message);
    }
}

const MAX_JSON_BYTES = 256 * 1024 * 1024;

export async function compress(snapshot: unknown): Promise<Uint8Array> {
    const json = new Blob([JSON.stringify(snapshot)]);
    if (json.size > MAX_JSON_BYTES) throw Error('Snapshot JSON limit exceeded');
    const stream = json.stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decompress<T = Snapshot>(bytes: Uint8Array, limit = MAX_JSON_BYTES): Promise<T> {
    const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let remaining = Number.isSafeInteger(limit) ? Math.min(limit, MAX_JSON_BYTES) : 0;
    let text = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (done) return JSON.parse(text + decoder.decode());
        remaining -= value.byteLength;
        if (remaining < 0) {
            await reader.cancel();
            throw Error('Snapshot decompression limit exceeded');
        }
        text += decoder.decode(value, { stream: true });
    }
}
