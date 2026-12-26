import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';
import type { ReplayManager } from '../ReplayManager';
import { writeSave, type SaveHeader } from './SaveFile';
import { SaveStorage } from './SaveStorage';

// Keep the memory fallback alive across screen transitions.
let storage: Promise<SaveStorage> | undefined;
export function campaignStorage() {
    return storage ??= SaveStorage.open().catch(error => {
        storage = undefined;
        throw error;
    });
}

type Confirm = (key: string) => Promise<boolean>;

export async function saveSlot(store: SaveStorage, description: string,
    capture: (name: string) => Promise<Uint8Array>, confirm: Confirm, slot?: string) {
    const name = description.trim();
    if (!name) return 'TXT_MUSTENTER_DESCRIPTION';
    if (slot && !await confirm('TXT_CONFIRM_SAVE')) return;
    try {
        await store.write(slot ?? SaveStorage.newName(), await capture(name));
        return 'TXT_GAME_WAS_SAVED';
    } catch (error) {
        if (error instanceof StorageQuotaError) return 'TXT_DISKFULL';
        throw error;
    }
}

export async function deleteSlot(confirm: Confirm, remove: () => Promise<void>) {
    if (await confirm('TXT_DELETE_FILE_QUERY')) await remove();
}

export function canSave(result: unknown, ending: boolean, chrono: boolean, running: boolean) {
    return result === undefined && !ending && !chrono && running;
}

type Legacy = Awaited<ReturnType<ReplayManager['loadList']>>[number];
export interface Slot {
    id: string;
    name: string;
    start: boolean;
    timestamp: number;
    time: string;
    obsolete: boolean;
    legacy?: Legacy;
}

export async function listSlots(store: SaveStorage, manager?: ReplayManager) {
    const rows: Slot[] = (await store.list()).map(({ name, header, status }) => ({
        id: name, name: header.name, start: header.kind === 'start', obsolete: status === 'obsolete',
        timestamp: header.savedAt, time: new Date(header.savedAt).toLocaleString(),
    }));
    // The manifest predates campaigns. Read one replay at a time to bound memory.
    if (manager) for (const legacy of await manager.loadList(true)) {
        if (!legacy.name.startsWith('[SAVE] ')) continue;
        try {
            const replay = await manager.loadReplay(legacy);
            if (!replay.gameOpts?.campaign && !replay.gameOpts?.humanPlayers?.[0]?.name) continue;
            rows.push({ ...legacy, legacy, start: false, obsolete: !!replay.gameOpts?.campaign,
                time: new Date(legacy.timestamp).toLocaleString() });
        } catch (error) {
            console.warn('[LoadGame] Invalid replay', legacy.id, error);
        }
    }
    return rows.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function recordGame(snapshot: boolean, startFile: boolean) {
    return !snapshot && !startFile;
}

type Start = Omit<SaveHeader, 'kind' | 'savedAt' | 'tick' | 'stateVersion'>;

export async function autoSave(store: SaveStorage, input: Start, loaded: boolean) {
    if (loaded) return;
    const bytes = await writeSave({ ...input, kind: 'start', savedAt: Date.now(), tick: 0, stateVersion: STATE_VERSION });
    await store.write(SaveStorage.newName(input.entry.scenario), bytes);
}

export async function tryAutoSave(open: () => Promise<SaveStorage>, input: Start, loaded: boolean,
    warn: (error: unknown) => void = error => console.warn('[GameScreen] Campaign autosave failed', error)) {
    try {
        await autoSave(await open(), input, loaded);
    } catch (error) {
        warn(error);
    }
}

export async function loadSlot(store: SaveStorage, row: Slot, manager: ReplayManager) {
    try {
        if (row.legacy) {
            const replay = await manager.loadReplay(row.legacy);
            const playerName = replay.gameOpts?.humanPlayers?.[0]?.name;
            if (replay.gameOpts?.campaign) return { error: 'TXT_OBSOLETE_SAVEGAME' };
            if (!playerName) throw Error('Save has no human player');
            return { replay, playerName };
        }
        const file = await store.read(row.id);
        if (file.status === 'obsolete') return { error: 'TXT_OBSOLETE_SAVEGAME' };
        if (file.status === 'bad') throw Error(file.reason);
        const { gameId, timestamp, entry, dataDigest, kind } = file.header;
        if (kind === 'start') return { start: { gameId, timestamp, entry } };
        const body = await file.readBody();
        if (!body) throw Error('Missing campaign snapshot');
        return { snapshot: { gameId, timestamp, entry, dataDigest, speed: body.ui.speed, ...body } };
    } catch (error) {
        console.warn('[LoadGame]', error);
        return { error: 'TXT_ERROR_LOADING_GAME' };
    }
}
