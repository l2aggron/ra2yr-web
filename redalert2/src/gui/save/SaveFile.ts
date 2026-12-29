import { leaveRules } from '@/game/gameopts/GameOpts';
import { Replay, skirmishTimestamp } from '@/network/gamestate/Replay';
import { NO_TEAM_ID, OBS_COUNTRY_ID, OBS_TEAM_ID, RANDOM_COLOR_ID, RANDOM_COUNTRY_ID, RANDOM_START_POS } from '@/game/gameopts/constants';
import { mpAllowedColors } from '@/game/rules/mpAllowedColors';
import type { GameOpts } from '@/game/gameopts/GameOpts';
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

interface CommonHeader {
    gameId: string;
    timestamp: number;
    name: string;
    savedAt: number;
    tick: number;
    engineVersion: string;
    stateVersion: number;
    dataDigest: string;
}

export type CampaignHeader = CommonHeader & { kind: 'snapshot' | 'start'; entry: CampaignInput['entry'] };
export type SaveHeader = CampaignHeader | (CommonHeader & { kind: 'skirmish'; gameOpts: GameOpts });

export interface SaveBody {
    replay?: string;
    snapshot: Snapshot;
    ui: UiState;
}

export type SaveSummary = Pick<SaveHeader, 'kind' | 'name' | 'savedAt'> & {
    entry?: Pick<CampaignHeader['entry'], 'scenario' | 'difficulty'>;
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
    const { kind, name, savedAt } = header;
    if (typeof name !== 'string' || name.length > 80 || !natural(savedAt) || savedAt > 8.64e15)
        throw Error('Invalid save summary');
    if (kind === 'skirmish') return { kind, name, savedAt };
    const { entry } = header;
    if (!['snapshot', 'start'].includes(kind) || typeof entry?.scenario !== 'string' ||
        !SCENARIO_FILE_NAME.test(entry.scenario) || !validDifficulty(entry.difficulty)) throw Error('Invalid save summary');
    return { kind, name, savedAt, entry: { scenario: entry.scenario, difficulty: entry.difficulty } };
}

function checkSkirmish(opts: GameOpts) {
    const flags = ['shortGame', 'superWeapons', 'buildOffAlly', 'mcvRepacks', 'cratesAppear',
        'destroyableBridges', 'multiEngineer', 'noDogEngiKills', 'mapOfficial'] as const;
    const seat = ['countryId', 'colorId', 'startPos', 'teamId'] as const;
    function validSeat(player: GameOpts['humanPlayers'][number] | NonNullable<GameOpts['aiPlayers'][number]>) {
        const { countryId, colorId, startPos, teamId } = player;
        const observer = 'name' in player && countryId === OBS_COUNTRY_ID;
        return (observer || countryId === RANDOM_COUNTRY_ID || natural(countryId)) &&
            (colorId === RANDOM_COLOR_ID || (natural(colorId) && colorId < mpAllowedColors.length)) &&
            (startPos === RANDOM_START_POS || (natural(startPos) && startPos < opts.maxSlots)) &&
            (teamId === NO_TEAM_ID || (observer && teamId === OBS_TEAM_ID) || (natural(teamId) && teamId < 4));
    }
    if (!keys(opts, [...flags, 'gameMode', 'gameSpeed', 'credits', 'unitCount', 'hostTeams', 'mapName',
        'mapDigest', 'mapTitle', 'mapSizeBytes', 'maxSlots', 'humanPlayers', 'aiPlayers', 'leaveRule', 'leaveVote', 'unknown']) ||
        !flags.every(key => typeof opts[key] === 'boolean') ||
        (opts.hostTeams !== undefined && typeof opts.hostTeams !== 'boolean') ||
        (opts.leaveRule !== undefined && !leaveRules.includes(opts.leaveRule)) ||
        (opts.leaveVote !== undefined && typeof opts.leaveVote !== 'boolean') ||
        (opts.unknown !== undefined && typeof opts.unknown !== 'string') ||
        !validSpeed(opts.gameSpeed) || !natural(opts.gameMode) || !opts.gameMode ||
        !natural(opts.credits) || !natural(opts.unitCount) || !natural(opts.mapSizeBytes) ||
        !natural(opts.maxSlots) || opts.maxSlots < 2 || opts.maxSlots > 8 ||
        typeof opts.mapTitle !== 'string' || typeof opts.mapDigest !== 'string' ||
        typeof opts.mapName !== 'string' || !/^[^/\\:\x00-\x1f]+\.(map|yrm|mpr)$/i.test(opts.mapName) ||
        !Array.isArray(opts.humanPlayers) || opts.humanPlayers.length !== 1 ||
        !Array.isArray(opts.aiPlayers) || opts.aiPlayers.length > 8) throw Error('Invalid skirmish options');
    const human = opts.humanPlayers[0];
    if (!keys(human, [...seat, 'name']) || !validSeat(human) || typeof human.name !== 'string' || !human.name)
        throw Error('Invalid human player');
    for (const ai of opts.aiPlayers) {
        if (ai == null) continue;
        if (!keys(ai, [...seat, 'difficulty', 'customBotId']) || !validSeat(ai) ||
            !natural(ai.difficulty) || ai.difficulty > 4 || ai.customBotId !== undefined)
            throw Error('Invalid AI player');
    }
}

function check(header: SaveHeader) {
    if (!keys(header, ['kind', 'name', 'savedAt', 'gameId', 'timestamp', 'tick', header.kind === 'skirmish' ? 'gameOpts' : 'entry',
        'engineVersion', 'stateVersion', 'dataDigest']) ||
        !natural(header.tick) ||
        !validTimestamp(header.timestamp) || !validGameId(header.gameId) ||
        typeof header.engineVersion !== 'string' || !natural(header.stateVersion) ||
        typeof header.dataDigest !== 'string' || !/^[0-9a-f]{8}$/i.test(header.dataDigest)) {
        throw Error('Invalid save header');
    }
    if (header.kind === 'skirmish') return checkSkirmish(header.gameOpts);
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
    if ((header.kind !== 'start') !== !!body) throw Error('Wrong save kind');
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
    if (!keys(body, header.kind === 'skirmish' ? ['snapshot', 'ui', 'replay'] : ['snapshot', 'ui']) || body.snapshot?.version !== VERSION ||
        body.snapshot.tick !== header.tick || !Array.isArray(body.snapshot.objects)) throw Error('Invalid snapshot');
    if (header.kind === 'skirmish') {
        if (typeof body.replay !== 'string') throw Error('Missing replay');
        const replay = new Replay();
        replay.unserialize(body.replay);
        const options = JSON.stringify(header.gameOpts);
        if (replay.gameId !== header.gameId || skirmishTimestamp(replay) !== header.timestamp ||
            replay.finishedTick !== header.tick || JSON.stringify(replay.gameOpts) !== options ||
            JSON.stringify(body.snapshot.gameOpts) !== options) throw Error('Mismatched replay or snapshot');
    }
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
        if (header.kind !== 'start' && header.stateVersion !== STATE_VERSION) {
            return { status: 'obsolete', header: list };
        }
        return { status: 'ok', header, readBody: () => readBody(blob, offset, header) };
    } catch (error) {
        return { status: 'bad', reason: String(error) };
    }
}
