import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';
import { Replay } from '@/network/gamestate/Replay';
import type { ReplayManager } from '../ReplayManager';
import { writeSave, type CampaignHeader } from './SaveFile';
import { SaveStorage } from './SaveStorage';

export function campaignStorage() {
    return SaveStorage.open();
}

type Confirm = (key: string) => Promise<boolean>;

export async function saveSlot(store: SaveStorage | undefined, description: string,
    capture: (name: string) => Promise<Uint8Array | void>, confirm: Confirm, slot?: string) {
    if (!description.trim()) return 'TXT_MUSTENTER_DESCRIPTION';
    if (slot && !await confirm('TXT_CONFIRM_SAVE')) return;
    try {
        const bytes = await capture(description);
        if (bytes) {
            if (!store) throw Error('Missing save directory');
            await store.write(slot ?? SaveStorage.newName(), bytes);
        }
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

export async function listSlots(store: SaveStorage | undefined, manager?: ReplayManager) {
    const rows: Slot[] = (await store?.list() ?? []).map(({ name, header, status }) => ({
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

type Start = Omit<CampaignHeader, 'kind' | 'savedAt' | 'tick' | 'stateVersion'>;

export async function autoSave(store: SaveStorage, input: Start, loaded: boolean) {
    if (loaded) return;
    const bytes = await writeSave({ ...input, kind: 'start', savedAt: Date.now(), tick: 0, stateVersion: STATE_VERSION });
    // The menu and mapsel.ini can spell one scenario in different case, and the storage is case-sensitive.
    const name = SaveStorage.newName(input.entry.scenario);
    const old = (await store.list()).find(row => row.name.toLowerCase() === name.toLowerCase());
    await store.write(old?.name ?? name, bytes);
}

export async function tryAutoSave(open: () => Promise<SaveStorage>, input: Start, loaded: boolean,
    warn: (error: unknown) => void = error => console.warn('[GameScreen] Campaign autosave failed', error)) {
    if (loaded) return;
    try {
        await autoSave(await open(), input, loaded);
    } catch (error) {
        warn(error);
    }
}

export type LoadedGame = Exclude<Awaited<ReturnType<typeof loadSlot>>, { error: string }>;

export async function loadSlot(store: SaveStorage | undefined, row: Slot, manager: ReplayManager) {
    try {
        if (row.legacy) {
            const replay = await manager.loadReplay(row.legacy);
            const playerName = replay.gameOpts?.humanPlayers?.[0]?.name;
            if (replay.gameOpts?.campaign) return { error: 'TXT_OBSOLETE_SAVEGAME' };
            if (!playerName) throw Error('Save has no human player');
            return { replay, playerName };
        }
        if (!store) throw Error('Missing save directory');
        const file = await store.read(row.id);
        if (file.status === 'obsolete') return { error: 'TXT_OBSOLETE_SAVEGAME' };
        if (file.status === 'bad') throw Error(file.reason);
        const { gameId, timestamp, dataDigest } = file.header;
        if (file.header.kind === 'start') return { start: { gameId, timestamp, entry: file.header.entry } };
        const body = await file.readBody();
        if (!body) throw Error('Missing snapshot');
        const state = { gameId, timestamp, dataDigest, speed: body.ui.speed, ui: body.ui, snapshot: body.snapshot };
        if (file.header.kind === 'skirmish') {
            const replay = new Replay();
            replay.unserialize(body.replay!);
            return { replay, playerName: file.header.gameOpts.humanPlayers[0].name, snapshot: state };
        }
        return { snapshot: { ...state, entry: file.header.entry } };
    } catch (error) {
        console.warn('[LoadGame]', error);
        return { error: 'TXT_ERROR_LOADING_GAME' };
    }
}
