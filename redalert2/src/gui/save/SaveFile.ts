import type { UiState } from './uiState';
import { SCENARIO_FILE_NAME, validDifficulty, validGameId, validSpeed, validTimestamp } from '@/game/gameopts/CampaignGameOpts';
import { GameSpeed } from '@/game/GameSpeed';
import { compress, decompress, VERSION, type Snapshot } from '@/game/snapshot';
import type { CampaignInput } from '@/game/snapshot/loadCampaign';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';

const FORMAT_VERSION = 1;
const PREFIX = 10;
const MAX_HEADER = 64 * 1024;
const MAX_FILE = 256 * 1024 * 1024;
const MAGIC = 0x52325356; // R2SV in byte order

export interface SaveHeader extends Omit<CampaignInput, 'speed'> {
    kind: 'snapshot' | 'start';
    name: string;
    savedAt: number;
    tick: number;
    engineVersion: string;
    stateVersion: number;
    dataDigest: string;
}

export interface SaveBody {
    snapshot: Snapshot;
    ui: UiState;
}

export type SaveSummary = Pick<SaveHeader, 'kind' | 'name' | 'savedAt'> & {
    entry: Pick<SaveHeader['entry'], 'scenario' | 'difficulty'>;
};

export type SaveResult =
    | { status: 'bad'; reason: string }
    | { status: 'obsolete'; header: SaveSummary }
    | { status: 'ok'; header: SaveHeader; readBody(): Promise<SaveBody | undefined> };

function keys(value: object, allowed: string[]) {
    return value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every(key => allowed.includes(key));
}

function natural(value: number) {
    return Number.isSafeInteger(value) && value >= 0;
}

function summary(header: SaveHeader): SaveSummary {
    const { kind, name, savedAt, entry } = header;
    if (!['snapshot', 'start'].includes(kind) || typeof name !== 'string' || name.length > 80 ||
        !natural(savedAt) || savedAt > 8.64e15 || typeof entry?.scenario !== 'string' ||
        !SCENARIO_FILE_NAME.test(entry.scenario) || !validDifficulty(entry.difficulty)) throw Error('Invalid save summary');
    return { kind, name, savedAt, entry: { scenario: entry.scenario, difficulty: entry.difficulty } };
}

function check(header: SaveHeader) {
    if (!keys(header, ['kind', 'name', 'savedAt', 'gameId', 'timestamp', 'tick', 'entry',
        'engineVersion', 'stateVersion', 'dataDigest']) ||
        !natural(header.tick) ||
        !validTimestamp(header.timestamp) || !validGameId(header.gameId) ||
        typeof header.engineVersion !== 'string' || !natural(header.stateVersion) ||
        typeof header.dataDigest !== 'string' || !/^[0-9a-f]{8}$/i.test(header.dataDigest)) {
        throw Error('Invalid save header');
    }
    const entry = header.entry;
    if (!keys(entry, ['campaignId', 'scenario', 'difficulty', 'speed', 'carryOver']) ||
        (entry.campaignId !== undefined && typeof entry.campaignId !== 'string') ||
        !validSpeed(entry.speed)) throw Error('Invalid mission entry');
    const carry = entry.carryOver;
    if (carry !== undefined && (!keys(carry, ['globals']) || !Array.isArray(carry.globals) ||
        !carry.globals.every(id => natural(id) && id < 50))) throw Error('Invalid campaign globals');
}

export async function writeSave(header: SaveHeader, body?: SaveBody) {
    summary(header);
    check(header);
    if (body) checkBody(body, header);
    if ((header.kind === 'snapshot') !== !!body) throw Error('Wrong save kind');
    const json = new TextEncoder().encode(JSON.stringify(header));
    if (json.length > MAX_HEADER) throw Error('Save header too large');
    const payload = body ? await compress(body) : new Uint8Array();
    const size = PREFIX + json.length + payload.length;
    if (size > MAX_FILE) throw Error('Save too large');
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, MAGIC);
    view.setUint16(4, FORMAT_VERSION, true);
    view.setUint32(6, json.length, true);
    bytes.set(json, PREFIX);
    bytes.set(payload, PREFIX + json.length);
    return bytes;
}

async function readBody(blob: Blob, offset: number, header: SaveHeader) {
    if (header.kind === 'start') return;
    const body = await decompress<SaveBody>(new Uint8Array(await blob.slice(offset).arrayBuffer()));
    checkBody(body, header);
    return body;
}

function checkBody(body: SaveBody, header: SaveHeader) {
    if (!keys(body, ['snapshot', 'ui']) || body.snapshot?.version !== VERSION ||
        body.snapshot.tick !== header.tick || !Array.isArray(body.snapshot.objects)) throw Error('Invalid snapshot');
    const ui = body.ui;
    if (!keys(ui, ['speed', 'timerMs', 'camera', 'zoom', 'tab', 'inputLocked']) ||
        !Number.isFinite(ui.timerMs) || ui.timerMs < 0 ||
        !keys(ui.camera, ['x', 'y']) || !Number.isFinite(ui.camera.x) || !Number.isFinite(ui.camera.y) ||
        !Number.isFinite(ui.zoom) || ui.zoom <= 0 || ![0, 1, 2, 3].includes(ui.tab) ||
        typeof ui.inputLocked !== 'boolean' ||
        ![0, 1, 2, 3, 4, 5, 6].some(n => GameSpeed.computeGameSpeed(n) === ui.speed)) {
        throw Error('Invalid saved screen state');
    }
}

export async function readHeader(blob: Blob): Promise<SaveResult> {
    try {
        if (blob.size > MAX_FILE || blob.size < PREFIX) throw Error('Invalid save size');
        const prefix = new DataView(await blob.slice(0, PREFIX).arrayBuffer());
        if (prefix.getUint32(0) !== MAGIC) throw Error('Invalid save signature');
        const length = prefix.getUint32(6, true);
        const offset = PREFIX + length;
        if (length > MAX_HEADER || offset > blob.size) throw Error('Invalid header length');
        const bytes = await blob.slice(PREFIX, offset).arrayBuffer();
        const header: SaveHeader = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        const list = summary(header);
        if (prefix.getUint16(4, true) !== FORMAT_VERSION) return { status: 'obsolete', header: list };
        check(header);
        if ((header.kind === 'start') !== (blob.size === offset)) throw Error('Wrong save body length');
        if (header.kind === 'snapshot' && header.stateVersion !== STATE_VERSION) {
            return { status: 'obsolete', header: list };
        }
        return { status: 'ok', header, readBody: () => readBody(blob, offset, header) };
    } catch (error) {
        return { status: 'bad', reason: String(error) };
    }
}
