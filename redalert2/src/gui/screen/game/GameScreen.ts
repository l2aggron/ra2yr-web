import { installDialogBackdrop } from './DialogBackdrop';
import { capture, apply, type UiState } from '@/gui/save/uiState';
import { bindScriptedView } from "@/gui/screen/game/ScriptedCameraPan";
import { powerFrameCap } from '@/engine/PowerState';
import { RootScreen } from '@/gui/screen/RootScreen';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { MedianPing } from './MedianPing';
import { ScreenType, MainMenuScreenType } from '@/gui/screen/ScreenType';
import { sleep } from '@puzzl/core/lib/async/sleep';
import { type Game, GameStatus, countsAsShortGameBuilding, countsAsShortGameOffAsset, isShortGameBaseUnit } from '@/game/Game';
import { GameTurnManager } from '@/game/GameTurnManager';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionQueue } from '@/game/action/ActionQueue';
import { DevToolsApi } from '@/tools/DevToolsApi';
import { GameAnimationLoop } from '@/engine/GameAnimationLoop';
import { GameResultPopup } from '@/gui/screen/game/component/GameResultPopup';
import { gameResultPresentation } from '@/gui/screen/game/gameResultPresentation';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { forwardLockedClicks } from '@/gui/lockedPanelClicks';
import { LeaveVotePanel, voteRows } from './component/LeaveVotePanel';
import { jsx } from '@/gui/jsx/jsx';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { StorageKey } from '@/LocalPrefs';
import { CombatantUi } from '@/gui/screen/game/CombatantUi';
import { ObserverUi } from '@/gui/screen/game/ObserverUi';
import { GameMenu, quitRoute } from '@/gui/screen/game/GameMenu';
import { WorldView } from '@/gui/screen/game/WorldView';
import { Eva } from '@/engine/sound/Eva';
import { ChronoScreenPass } from '@/engine/gfx/ChronoScreenPass';
import { ChronoInputLock, ChronoScreenEffect, chronoGamePause } from '@/gui/screen/game/ChronoScreenEffect';
import { EvaSpecs, VoxType } from '@/engine/sound/EvaSpecs';
import { SideType } from '@/game/SideType';
import { HudFactory } from '@/gui/screen/game/HudFactory';
import { Minimap } from '@/gui/screen/game/component/Minimap';
import { Replay, skirmishTimestamp } from '@/network/gamestate/Replay';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { LanDesyncInfo, LanLagDialogEvent, LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';
import { saveDesyncReport } from '@/network/desync/DesyncSave';
import { writeDesyncReport } from '@/network/desync/DesyncStorage';
import { LanConInfoSource } from '@/network/lan/LanPeerTimeout';
import { LanMatchSession } from '@/network/lan/LanMatchSession';
import { CombatantSidebarModel } from '@/gui/screen/game/component/hud/viewmodel/CombatantSidebarModel';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { MessageList, retailMessageTimeoutTicks } from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { ChannelType } from '@/engine/sound/ChannelType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChatNetHandler } from '@/gui/screen/game/ChatNetHandler';
import { ChatTypingHandler } from '@/gui/screen/game/ChatTypingHandler';
import { IrcConnection } from '@/network/IrcConnection';
import { CancellationTokenSource, OperationCanceledError } from '@puzzl/core/lib/async/cancellation';
import { MusicType } from '@/engine/sound/Music';
import { ActionType } from '@/game/action/ActionType';
import { EventType } from '@/game/event/EventType';
import { GameSpeed } from '@/game/GameSpeed';
import { CommandBarButtonList } from '@/gui/screen/game/component/hud/commandBar/CommandBarButtonList';
import { CommandBarButtonType } from '@/gui/screen/game/component/hud/commandBar/CommandBarButtonType';
import { LoadingScreenType } from '@/gui/screen/game/loadingScreen/LoadingScreenApiFactory';
import { MapFile } from '@/data/MapFile';
import { VirtualFile } from '@/data/vfs/VirtualFile';
import { base64StringToUint8Array, binaryStringToUint8Array } from '@/util/string';
import { MapDigest } from '@/engine/MapDigest';
import { MapSupport } from '@/engine/MapSupport';
import { OBS_COUNTRY_ID } from '@/game/gameopts/constants';
import { MainMenuRoute } from '@/gui/screen/mainMenu/MainMenuRoute';
import { RootRoute } from '@/gui/screen/RootRoute';
import { ChatHistory } from '@/gui/chat/ChatHistory';
import { PingMonitor } from '@/gui/screen/game/PingMonitor';
import { SidebarModel } from '@/gui/screen/game/component/hud/viewmodel/SidebarModel';
import { MissionTimer, missionScore, readRanking } from '../mainMenu/score/MissionScore';
import { RadarTransmission } from './RadarTransmission';
import { RadarVideo } from './RadarVideo';
import { MoviePlayer, actionMovies, MovieHold } from './MoviePlayer';
import { readMovieList } from '@/game/campaign/Movies';
import { finishCampaign } from '@/game/campaign/CampaignOutcome';
import { nextScenario } from '@/game/campaign/MissionProgression';
import { readMissionInfo } from '@/game/campaign/MissionInfo';
import { campaignStorage, canSave, recordGame, tryAutoSave } from '@/gui/save/SaveActions';
import { readHeader, writeSave } from '@/gui/save/SaveFile';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';
import { encode, type Snapshot } from '@/game/snapshot';
import { SUPALOSA_BOTS } from '@/game/ai/thirdpartbot/builtIn/botProfiles';
import { canSnapshot } from '@/game/snapshot/hooks';
import { pauseForSave, resumeSnapshot, resumeCampaign, type CampaignSave } from '@/game/snapshot/loadCampaign';
import { createCampaignGameOpts, startMission, type MissionEntry } from '@/game/gameopts/CampaignGameOpts';
import type { MapBasic } from '@/data/map/MapBasic';
import { disposeSnapshotGame } from './GameLoader';
import { TauntHandler } from './TauntHandler';
import { TauntPlayback } from './TauntPlayback';
import { Engine } from '@/engine/Engine';
import * as A from '@/gui/screen/game/worldInteraction/WorldInteractionFactory';
import { ChatMessageFormat } from '@/gui/chat/ChatMessageFormat';
import { ActionsApi } from '@/game/api/ActionsApi';
import { OrderType } from '@/game/order/OrderType';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { Coords } from '@/game/Coords';
import { inGameViewportActive, mapViewportActive } from '@/gui/inGameViewport';
import { isNativeShell } from '@/shell/iosSeed';

/** Compact on-screen crash detail for the native shell (no devtools on device). */
function formatShellCrashDetail(error: any): string {
    const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const stackLines = (error?.stack ?? '')
        .split('\n')
        .slice(1, 5)
        .map((l: string) => l.trim().replace(/https?:\/\/[^)]*\/(src|assets)\//, '').replace(/\?[^:) ]*/, ''))
        .join('\n');
    return `[${msg}]\n${stackLines}`.slice(0, 600);
}
import * as THREE from 'three';
export class GameScreen extends RootScreen {
    private disposables = new CompositeDisposable();
    private avgPing = new MedianPing();
    private preventUnload = true;
    protected controller?: any;
    private game?: any;
    private replay?: any;
    private replayRecorderInstance?: ReplayRecorder;
    private gameTurnMgr?: any;
    private gameAnimationLoop?: any;
    private hud?: any;
    private hudFactory?: any;
    private minimap?: any;
    private worldView?: any;
    private activeWorldScene?: any;
    private playerUi?: any;
    private menu?: any;
    private sidebarModel?: any;
    private loadingScreenApi?: any;
    private lagState = false;
    private chatTypingHandler?: any;
    private chatNetHandler?: any;
    private lanMatchSession?: LanMatchSession;
    private isSinglePlayer = false;
    private isLanGame = false;
    private isTournament = false;
    private playerName = '';
    private returnTo?: any;
    private debugMapFile?: any;
    /** CRC of the map and the rules data this game started from; a save carries it. */
    private saveDigest?: string;
    private chronoPause?: ReturnType<typeof chronoGamePause>;
    private pausedAtSpeed?: number;
    private missionBasic?: MapBasic;
    private radar?: RadarTransmission;
    private moviePlayer?: MoviePlayer;
    private movies?: ReturnType<typeof readMovieList>;
    private ranking?: ReturnType<typeof readRanking>;
    private saveCamera?: () => UiState["camera"];
    private missionTimer?: MissionTimer;
    private gameEndHandled = false;
    // The result shown when the game flagged it (SPEC-END-11, SPEC-END-22).
    private gameResult?: { isVictory: boolean; isObserver: boolean; popup?: any };
    constructor(private workerHostApi: any, private gservCon: any, private wgameresService: any, private wolService: any, private mapTransferService: any, private engineVersion: string, private engineModHash: string, private errorHandler: any, private gameMenuSubScreens: any, private loadingScreenApiFactory: any, private gameOptsParser: any, private gameOptsSerializer: any, private config: any, private strings: any, private renderer: any, private uiScene: any, private runtimeVars: any, private messageBoxApi: any, private toastApi: any, private uiAnimationLoop: any, private viewport: any, private jsxRenderer: any, private pointer: any, private sound: any, private music: any, private mixer: any, private keyBinds: any, private generalOptions: any, private localPrefs: any, private actionLogger: any, private lockstepLogger: any, private replayManager: any, private fullScreen: any, private mapFileLoader: any, private mapDir: any, private mapList: any, private gameLoader: any, private vxlGeometryPool: any, private buildingImageDataCache: any, private mutedPlayers: any, private tauntsEnabled: any, private speedCheat: any, private sentry: any, private battleControlApi: any) {
        super();
        this.onGservClose = (error: any) => {
            if (this.replay) {
                this.replay.finish(this.game.currentTick);
                this.saveReplay(this.replay);
            }
            this.handleError(error, this.strings.get('TXT_YOURE_DISCON'));
            if (this.game) {
                this.sendGameRes(this.game, {
                    disconnect: true,
                    desync: false,
                    quit: false,
                    finished: false,
                });
            }
        };
    }
    setController(controller: any): void {
        this.controller = controller;
    }
    private usesServerConnection(): boolean {
        return !this.isSinglePlayer && !this.isLanGame;
    }
    async onEnter(params: any): Promise<void> {
        try {
            await this.loadScreen(params);
        } catch (error) {
            mapViewportActive.value = false;
            throw error;
        }
    }
    private async loadScreen(params: any): Promise<void> {
        if (!params.loaded && !params.campaignSave) return this.enterGame(params);
        // RootController has already awaited onLeave, including the previous turn manager.
        this.isSinglePlayer = true;
        try {
            const loaded = params.loaded;
            if (loaded?.replay) {
                const { replay, playerName } = loaded;
                return await this.enterGame({
                    create: true, gameId: replay.gameId, timestamp: skirmishTimestamp(replay),
                    playerName, gameOpts: replay.gameOpts, singlePlayer: true, tournament: false,
                    mapTransfer: false, createPrivateGame: false, gservUrl: '', resumeReplay: replay,
                    returnTo: new MainMenuRoute(MainMenuScreenType.Home, {}),
                }, loaded.snapshot);
            }
            const save = loaded?.snapshot ?? params.campaignSave;
            const input = save ?? loaded.start;
            const { speed, ...campaign } = input.entry;
            const gameOpts = createCampaignGameOpts(campaign.scenario, speed, campaign.difficulty);
            gameOpts.campaign = campaign;
            await this.enterGame({
                create: true, singlePlayer: true, playerName: 'Player', gameOpts,
                gameId: input.gameId, timestamp: input.timestamp, startFile: !!loaded?.start,
            }, save);
        } catch (error) {
            mapViewportActive.value = false;
            if (error instanceof OperationCanceledError) return;
            // The menu transition calls onLeave, including the fresh game's disposables.
            this.handleError(error, this.strings.get('TXT_ERROR_LOADING_GAME'));
        }
    }
    private async enterGame(params: any, save?: (CampaignSave | { snapshot: Snapshot; speed: number }) & { dataDigest: string; ui: UiState }): Promise<void> {
        this.gameEndHandled = false;
        this.pausedAtSpeed = undefined;
        this.evaPaused = false;
        this.gameResult = undefined;
        inGameViewportActive.value = true;
        this.pointer.lock();
        this.pointer.setVisible(false);
        const campaign = params.create && params.singlePlayer && params.gameOpts?.campaign;
        if (!campaign) await this.music?.play(MusicType.Loading);
        const cancellationTokenSource = new CancellationTokenSource();
        this.disposables.add(() => cancellationTokenSource.cancel());
        const cancellationToken = cancellationTokenSource.token;
        let gameOpts: any;
        const lanLaunch = params.lanLaunch;
        this.lanMatchSession = params.lanMatchSession;
        const gameId = lanLaunch?.gameId ?? params.gameId;
        const timestamp = lanLaunch?.timestamp ?? params.timestamp;
        this.returnTo = params.returnTo ?? lanLaunch?.returnRoute;
        this.isTournament = params.tournament;
        let playerName = this.playerName = lanLaunch?.localPlayerName ?? params.playerName;
        const isSinglePlayer = this.isSinglePlayer = params.create && params.singlePlayer;
        const isLanGame = this.isLanGame = Boolean(lanLaunch);
        if (isSinglePlayer) {
            gameOpts = params.gameOpts;
        }
        else if (isLanGame) {
            gameOpts = lanLaunch.gameOpts;
        }
        else {
            const credentials = this.wolService.getCredentials();
            if (!credentials || credentials.user !== playerName) {
                this.localPrefs.removeItem(StorageKey.LastConnection);
                this.controller?.goToScreen(ScreenType.MainMenuRoot, {
                    route: new MainMenuRoute(MainMenuScreenType.Login, {
                        forceUser: playerName,
                        afterLogin: (user: any) => new RootRoute(ScreenType.Game, params)
                    })
                });
                return;
            }
            this.wolService.setAutoReconnect(true);
            this.gservCon.onClose.subscribe(this.onGservClose);
            try {
                gameOpts = await this.connectToServerInstance(params, credentials, cancellationToken);
            }
            catch (error) {
                this.handleGservConError(error);
                return;
            }
            const { returnTo, ...connectionParams } = params;
            this.localPrefs.setItem(StorageKey.LastConnection, JSON.stringify(connectionParams));
        }
        if (this.config.devMode) {
            this.runtimeVars.cheatsEnabled.value = this.isSinglePlayer;
        }
        else if (!this.isSinglePlayer) {
            this.runtimeVars.cheatsEnabled.value = false;
        }
        let mapFile: any;
        let saveMap: Uint8Array | undefined;
        try {
            const mapFileData = await this.transferAndLoadMapFile(params, gameOpts.mapName, gameOpts.mapDigest, cancellationToken);
            if (!gameOpts.mapOfficial) {
                this.debugMapFile = mapFileData;
                this.disposables.add(() => this.debugMapFile = undefined);
            }
            if (isSinglePlayer) saveMap = mapFileData.getBytes();
            mapFile = new MapFile(mapFileData);
            this.missionBasic = gameOpts.campaign ? mapFile.basic : undefined;
            this.ranking = gameOpts.campaign ? readRanking(mapFile) : undefined;
            const mapSupportError = MapSupport.check(mapFile, this.strings, Boolean(gameOpts.campaign));
            if (mapSupportError) {
                if (save || params.startFile) throw mapSupportError;
                this.handleError(mapSupportError, mapSupportError);
                return;
            }
        }
        catch (error) {
            if (campaign && (save || params.startFile)) throw error;
            this.handleMapLoadError(error, gameOpts.mapName);
            return;
        }
        const enableMovies = isSinglePlayer && new URLSearchParams(window.location.search).get('movies') !== '0';
        this.movies = enableMovies ? readMovieList(Engine.getIni(Engine.getFileNameVariant('art.ini'))) : undefined;
        this.moviePlayer = enableMovies ? new MoviePlayer(this.mixer) : undefined;
        if (campaign) {
            const intro = !save && !params.startFile && this.movies?.before(mapFile.basic, !!params.resumeReplay);
            if (intro) {
                this.music?.stopPlaying();
                await this.moviePlayer!.play(intro);
                if (cancellationToken.isCancelled()) return;
            }
            // ceiling: all 14 YR maps leave Basic.Action empty (0x683AB0, c:534763).
            await this.music?.play(MusicType.Loading);
        }
        const loadingScreenType = gameOpts.campaign ? LoadingScreenType.Campaign :
            isSinglePlayer
                ? LoadingScreenType.SinglePlayer
                : isLanGame
                    ? LoadingScreenType.Lan
                    : LoadingScreenType.MultiPlayer;
        const loadingScreenApi = this.loadingScreenApiFactory.create(loadingScreenType, this.lanMatchSession, gameOpts.campaign);
        this.loadingScreenApi = loadingScreenApi;
        this.disposables.add(loadingScreenApi, () => this.loadingScreenApi = undefined);
        this.disposables.add(() => this.gameLoader.clearStaticCaches());
        if (cancellationToken.isCancelled()) {
            return;
        }
        let gameLoadResult: any;
        try {
            gameLoadResult = await this.gameLoader.load(gameId, timestamp, gameOpts, mapFile, playerName, this.isSinglePlayer, loadingScreenApi, cancellationToken, !!save, saveMap);
        }
        catch (error) {
            console.error('[GameScreen] Failed to load game', {
                isLanGame: this.isLanGame,
                isSinglePlayer: this.isSinglePlayer,
                playerName,
                gameId,
                timestamp,
                gameOpts,
                error,
            });
            if (save || params.startFile) throw error;
            this.handleGameLoadError(error, params, gameOpts);
            return;
        }
        if (cancellationToken.isCancelled()) {
            if (save) {
                disposeSnapshotGame(gameLoadResult.game);
                Engine.unloadTheater(gameLoadResult.theater.type);
            }
            return;
        }
        const { game, theater, hudSide, cameoFilenames } = gameLoadResult;
        this.game = game;
        this.disposables.add(save ? () => disposeSnapshotGame(game) : game,
            () => this.game = undefined, () => Engine.unloadTheater(theater.type));
        this.saveDigest = gameLoadResult.dataDigest;
        if (save) {
            // ceiling: Only the loaded map gives us the digest. Unlike retail, a mismatch here
            // returns to the menu after the previous mission or score has closed.
            if (!this.saveDigest || this.saveDigest !== save.dataDigest) throw Error(campaign ? 'Campaign data changed' : 'Skirmish data changed');
            if ('entry' in save) resumeCampaign(game, save);
            else {
                resumeSnapshot(game, save);
                if (game.isCampaign || JSON.stringify(game.gameOpts) !== JSON.stringify(gameOpts))
                    throw Error('Snapshot differs from skirmish input');
            }
        }
        let localPlayer: any;
        // A campaign plays the house that the map names, so its name replaces
        // the lobby name for the rest of the session (orders, replay, stats).
        if (gameOpts.campaign) {
            playerName = this.playerName = gameLoadResult.localPlayer.name;
        }
        try {
            localPlayer = game.getPlayerByName(playerName);
        }
        catch (error) {
            console.error('[GameScreen] Failed to resolve local player after load', {
                isLanGame: this.isLanGame,
                playerName,
                players: game.getAllPlayers?.().map((player: any) => player.name),
                gameOpts,
                error,
            });
            throw error;
        }
        let uiInitResult: any;
        try {
            uiInitResult = this.loadUi(game, theater, localPlayer, hudSide, cameoFilenames);
        }
        catch (error) {
            mapViewportActive.value = false;
            if (save || params.startFile) throw error;
            const errorMessage = error.message?.match(/memory|allocation/i)
                ? this.strings.get('TS:GameInitOom')
                : this.strings.get('TS:GameInitError') +
                    (game.gameOpts.mapOfficial ? '' : '\n\n' + this.strings.get('TS:CustomMapCrash'));
            this.handleGameError(error, errorMessage, game);
            return;
        }
        const actionFactory = new ActionFactory();
        new ActionFactoryReg().register(actionFactory, game, playerName);
        const actionQueue = new ActionQueue();
        const resumeReplay = this.isSinglePlayer ? params.resumeReplay : undefined;
        let replay: Replay | undefined;
        let replayRecorder: ReplayRecorder | undefined;
        if (recordGame(!!save && !!campaign, !!params.startFile)) {
            replay = this.replay = new Replay();
            replay.gameId = gameId;
            replay.gameTimestamp = Math.floor(timestamp / 1000);
            replay.gameOpts = gameOpts;
            replay.engineVersion = this.engineVersion;
            replay.modHash = this.engineModHash;
            replay.timestamp = Date.now();
            const playerNames = (gameOpts.humanPlayers ?? []).map((p: any) => p.name).join(' vs ');
            const mapTitle = gameOpts.mapTitle ?? gameOpts.mapName ?? 'Unknown';
            replay.name = Replay.sanitizeFileName(`${playerNames} - ${mapTitle}`);
            this.disposables.add(() => this.replay = undefined);
            if (resumeReplay) {
                replay.copyHistory(resumeReplay);
                replay.name = resumeReplay.name?.replace(/^\[SAVE\] /, '') ?? replay.name;
            }
            replayRecorder = this.replayRecorderInstance = new ReplayRecorder(game, replay);
            this.disposables.add(() => this.replayRecorderInstance = undefined);
        }
        if (this.isSinglePlayer) {
            this.gameTurnMgr = new SoloPlayTurnManager(game, localPlayer, actionQueue, this.actionLogger, replayRecorder, !save && resumeReplay
                ? { records: resumeReplay.actionRecords, untilTick: resumeReplay.finishedTick, actionFactory }
                : undefined);
        }
        else if (this.isLanGame) {
            if (!this.lanMatchSession) {
                mapViewportActive.value = false;
                this.handleError(new Error('Missing LAN match session'), this.strings.get('TS:ConnectFailed'));
                return;
            }
            this.gameTurnMgr = this.initLockstep(game, localPlayer, actionFactory, actionQueue, replayRecorder, this.lanMatchSession);
            this.lagState = false;
        }
        else {
            this.gameTurnMgr = new GameTurnManager(game, actionQueue);
            this.lagState = false;
            if (localPlayer.isObserver) {
                try {
                }
                catch (error) {
                    if (error instanceof IrcConnection.SocketError) {
                        return;
                    }
                    throw error;
                }
            }
            else {
                this.disposables.add(game.events.subscribe(EventType.PlayerDefeated, (event: any) => {
                    if (event.target === localPlayer && localPlayer.isObserver) {
                    }
                }));
            }
        }
        this.gameTurnMgr.init();
        const startGameHandler = () => {
            if (save || game.status !== GameStatus.Started) {
                try {
                    this.onGameStart(localPlayer, game, uiInitResult, actionQueue, actionFactory, replay, save?.ui);
                    // Gui mounts the UI scene directly under the GameRes root.
                    if (gameLoadResult.dialogBackdrop && !cancellationToken.isCancelled()) {
                        const root = this.uiScene.getHtmlContainer().getElement().parentElement;
                        this.disposables.add(installDialogBackdrop(root.style, gameLoadResult.dialogBackdrop));
                    }
                    if (campaign && !params.resumeReplay) {
                        void this.saveStart(game, !!save || !!params.startFile);
                    }
                }
                catch (error) {
                    mapViewportActive.value = false;
                    if (save || params.startFile) throw error;
                    const errorMessage = error.message?.match(/memory|allocation/i)
                        ? this.strings.get('TS:GameInitOom')
                        : this.strings.get('TS:GameInitError') +
                            (game.gameOpts.mapOfficial ? '' : '\n\n' + this.strings.get('TS:CustomMapCrash'));
                    this.handleGameError(error, errorMessage, game);
                }
            }
        };
        if (isSinglePlayer) {
            if (gameOpts.campaign) {
                loadingScreenApi.onLoadProgress(100);
                // Give the overlay a paint before onGameStart removes it.
                await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
                if (cancellationToken.isCancelled()) return;
            }
            startGameHandler();
            DevToolsApi.registerCommand('reset', async () => {
                await this.onLeave();
                await this.onEnter(params);
            });
            DevToolsApi.registerVar('speed', game.desiredSpeed);
            this.disposables.add(() => DevToolsApi.unregisterCommand('reset'), () => DevToolsApi.unregisterVar('speed'));
            DevToolsApi.registerVar('cheats', this.runtimeVars.cheatsEnabled);
            this.disposables.add(() => DevToolsApi.unregisterVar('cheats'));
        }
        else if (isLanGame) {
            loadingScreenApi.onLoadProgress(100);
            await this.waitForLanPlayersLoaded(cancellationToken);
            if (cancellationToken.isCancelled()) {
                return;
            }
            startGameHandler();
        }
        else if (this.gservCon.isOpen()) {
            const rateChangeHandler = (rate: number) => this.gameTurnMgr.setRate(rate);
            this.gservCon.onRateChange.subscribe(rateChangeHandler);
            this.disposables.add(() => this.gservCon.onRateChange.unsubscribe(rateChangeHandler));
            this.gservCon.onGameStart.subscribe(startGameHandler);
            this.disposables.add(() => this.gservCon.onGameStart.unsubscribe(startGameHandler));
            this.gservCon.sendLoadedPercent(100);
        }
    }

    private async waitForLanPlayersLoaded(cancellationToken: any): Promise<void> {
        while (!cancellationToken.isCancelled() && this.lanMatchSession && !this.lanMatchSession.areAllPlayersLoaded()) {
            await sleep(50);
        }
    }

    async onLeave(): Promise<void> {
        this.saveCamera = undefined;
        if (this.pausedAtSpeed !== undefined) {
            this.mixer.setMuted(ChannelType.Effect, false);
            this.mixer.setMuted(ChannelType.Ambient, false);
            this.pausedAtSpeed = undefined;
        }
        this.radar?.dispose();
        inGameViewportActive.value = false;
        this.pointer.unlock();
        const hadGameAnimationLoop = Boolean(this.gameAnimationLoop);
        if (this.gameAnimationLoop) {
            this.gameAnimationLoop.destroy();
            this.gameAnimationLoop = undefined;
        }
        this.restoreRendererToUiOnly();
        this.clearDebugBridge();
        if (this.hud) {
            this.uiScene.remove(this.hud);
            this.hud.destroy();
            this.hud = undefined;
        }
        mapViewportActive.value = false;
        this.gameTurnMgr?.dispose();
        this.gameTurnMgr = undefined;
        this.lanMatchSession?.leaveRoom();
        this.lanMatchSession?.dispose();
        this.lanMatchSession = undefined;
        this.disposables.dispose();
        this.activeWorldScene = undefined;
        if (hadGameAnimationLoop) {
            this.uiAnimationLoop.start();
        }
        if (this.usesServerConnection()) {
            this.wolService.setAutoReconnect(false);
            this.gservCon.onClose.unsubscribe(this.onGservClose);
            this.gservCon.close();
        }
    }
    private restoreRendererToUiOnly(): void {
        if (!this.renderer) {
            return;
        }
        const scenesBefore = this.renderer.getScenes?.() ?? [];
        console.log('[GameScreen.onLeave] restoring renderer to UI-only mode', scenesBefore.map((scene: any) => ({
            type: scene?.constructor?.name,
            viewport: scene?.viewport,
        })));
        if (this.activeWorldScene) {
            this.renderer.removeScene(this.activeWorldScene);
        }
        const scenesAfterRemoval = this.renderer.getScenes?.() ?? [];
        if (!scenesAfterRemoval.includes(this.uiScene)) {
            this.renderer.addScene(this.uiScene);
        }
        this.renderer.flush?.();
        const scenesAfter = this.renderer.getScenes?.() ?? [];
        console.log('[GameScreen.onLeave] renderer scenes after cleanup', scenesAfter.map((scene: any) => ({
            type: scene?.constructor?.name,
            viewport: scene?.viewport,
        })));
    }
    private clearDebugBridge(): void {
        const debugRoot = (window as any).__ra2debug;
        if (!debugRoot) {
            return;
        }
        const keysToClear = [
            'gameScreen',
            'worldView',
            'worldScene',
            'triggerSounds',
            'runTriggerAction',
            'ionBlasts',
            'mapRenderable',
            'renderableManager',
            'worldInteraction',
            'localPlayer',
            'minimap',
            'game',
            'actionQueue',
            'actionFactory',
            'actionsApi',
            'unitSelection',
            'helpers',
            'saveCampaign',
            'loadCampaign',
        ];
        for (const key of keysToClear) {
            if (key in debugRoot) {
                debugRoot[key] = undefined;
            }
        }
        console.log('[GameScreen.onLeave] cleared __ra2debug game references');
    }
    onViewportChange(): void {
        this.loadingScreenApi?.updateViewport();
        this.rerenderHud();
    }
    private rerenderHud(): void {
        if (this.hud) {
            this.uiScene.remove(this.hud);
            this.hud.destroy();
            this.hudFactory.setSidebarModel(this.sidebarModel);
            this.hudFactory.setViewport(this.viewport.value);
            const newHud = this.hudFactory.create();
            this.hud = newHud;
            newHud.setMinimap(this.minimap);
            newHud.setRadarMovie(this.radar);
            this.worldView?.handleViewportChange(this.viewport.value);
            if (this.playerUi) {
                this.uiScene.add(newHud);
                this.menu?.handleHudChange(newHud);
                this.playerUi.handleHudChange(newHud);
                if (this.chatTypingHandler) {
                    this.initHudChatTypingEvents(this.chatTypingHandler, this.chatNetHandler, newHud);
                }
            }
        }
    }
    private initHudChatTypingEvents(typingHandler: any, netHandler: any, hud: any): void {
        hud.onMessageCancel.subscribe(() => {
            typingHandler.endTyping();
        });
        hud.onMessageSubmit.subscribe((event: any) => {
            typingHandler.endTyping();
            if (event.value.length) {
                netHandler.submitMessage(event.value, event.recipient);
            }
        });
    }
    private onGservClose: (error: any) => void;
    private handleError(error: any, message: string, skipGoToMenu?: boolean): void {
        if (this.gameTurnMgr) {
            this.gameTurnMgr.setErrorState();
        }
        this.radar?.dispose();
        // The script's lock goes first, or the end of a running chrono screen would apply it again under the dialog.
        this.inputLock?.setInputLocked(false);
        this.playerUi?.worldInteraction?.setInputLocked(false);
        this.pointer.unlock();
        const cleanup = () => {
            if (!this.usesServerConnection()) {
                return;
            }
            this.wolService.closeWolConnection();
            if (this.gservCon.isOpen()) {
                this.gservCon.onClose.unsubscribe(this.onGservClose);
                this.gservCon.close();
            }
        };
        this.errorHandler.handle(error, message, skipGoToMenu ? undefined : () => {
            cleanup();
            // Screens are registered by numeric ScreenType — the old string
            // argument threw "Screen not found" AFTER teardown, leaving a
            // black screen instead of the menu.
            this.controller?.goToScreen(ScreenType.MainMenuRoot);
        });
        if (skipGoToMenu) {
            cleanup();
            this.playerUi?.dispose();
        }
    }
    private saveReplay(replay: any): void {
        if (!this.replayManager?.saveReplay) {
            console.warn('[GameScreen.saveReplay] replayManager.saveReplay is unavailable');
            return;
        }
        (async () => {
            try {
                await this.replayManager.saveReplay(replay);
            }
            catch (error) {
                console.error(error);
                try {
                    this.toastApi?.push?.(this.strings.get('GUI:SaveReplayError'));
                }
                catch (toastError) {
                    console.error('[GameScreen.saveReplay] failed to report replay save error', toastError);
                }
            }
        })();
    }
    private async connectToServerInstance(params: any, credentials: any, cancellationToken: any): Promise<any> {
        let messageBoxShown = false;
        try {
            setTimeout(() => {
                if (!cancellationToken.isCancelled()) {
                    this.messageBoxApi.show(this.strings.get('TXT_CONNECTING'));
                    messageBoxShown = true;
                }
            }, 1000);
            await this.gservCon.connect(params.gservUrl);
            await this.gservCon.cvers(this.engineVersion);
            await this.gservCon.login(credentials.user, credentials.pass);
            if (params.create) {
                const serializedOpts = this.gameOptsSerializer.serializeOptions(params.gameOpts);
                const { gameId, timestamp } = params;
                await this.gservCon.createGame(gameId, timestamp, serializedOpts, this.engineVersion, this.engineModHash, params.createPrivateGame);
                console.log(`Created game instance with id ${params.gameId}.`);
                this.localPrefs.removeItem(StorageKey.LastConnection);
            }
            else {
                await this.joinGame(params.gameId, 5, cancellationToken);
                console.log('Joined game instance with id ' + params.gameId);
            }
            const gameOptsData = await this.gservCon.gameOpts();
            return this.gameOptsParser.parseOptions(gameOptsData);
        }
        catch (error) {
            throw error;
        }
        finally {
            if (messageBoxShown) {
                this.messageBoxApi.destroy();
            }
        }
    }
    private async joinGame(gameId: string, retries: number, cancellationToken: any): Promise<void> {
        if (retries) {
            let lastError: any;
            while (retries--) {
                try {
                    console.log(`Attempting to join game with id ${gameId}...`, retries + ' retries left');
                    await this.gservCon.joinGame(gameId, this.engineVersion, this.engineModHash);
                    return;
                }
                catch (error) {
                    lastError = error;
                    await sleep(3000);
                }
            }
            this.localPrefs.removeItem(StorageKey.LastConnection);
            throw lastError;
        }
        await this.gservCon.joinGame(gameId, this.engineVersion, this.engineModHash);
    }
    private async transferAndLoadMapFile(params: any, mapName: string, mapDigest: string, cancellationToken: any): Promise<any> {
        let mapFileData: any;
        if (params.lanMapDataBase64) {
            mapFileData = VirtualFile.fromBytes(base64StringToUint8Array(params.lanMapDataBase64), mapName);
        }
        else if ((params.create && params.singlePlayer) || !params.mapTransfer) {
            mapFileData = await this.mapFileLoader.load(mapName, cancellationToken);
        }
        else {
            this.messageBoxApi.show(this.strings.get('GUI:MapTransfer'));
            if (params.create) {
                mapFileData = await this.mapFileLoader.load(mapName, cancellationToken);
                if (this.mapTransferService.getUrl()) {
                    await this.mapTransferService.putMap(mapFileData.getBytes(), params.gameId, cancellationToken);
                }
                else {
                    this.gservCon.sendMap(mapFileData.readAsString());
                }
            }
            else {
                let transferredMapData: Uint8Array;
                if (this.mapTransferService.getUrl()) {
                    transferredMapData = await this.mapTransferService.getMap(params.gameId, cancellationToken);
                }
                else {
                    transferredMapData = binaryStringToUint8Array(await this.gservCon.getMap());
                }
                mapFileData = VirtualFile.fromBytes(transferredMapData, mapName);
                if (MapDigest.compute(mapFileData) !== mapDigest) {
                    throw new Error('Transferred map is corrupt');
                }
                if (this.mapDir && !(await this.mapDir.containsEntry(mapName))) {
                    try {
                        await this.mapDir.writeFile(mapFileData);
                        this.mapList.addFromMapFile(mapFileData);
                    }
                    catch (error) {
                        console.error('Map couldn\'t be saved', [error]);
                    }
                }
            }
            this.messageBoxApi.destroy();
        }
        return mapFileData;
    }
    private loadUi(game: any, theater: any, localPlayer: any, hudSide: any, cameoFilenames: any): any {
        const sidebarModel = localPlayer.isObserver
            ? new SidebarModel(game, this.replay)
            : new CombatantSidebarModel(localPlayer, game);
        const messageList = new MessageList(retailMessageTimeoutTicks(game.rules.audioVisual.messageDelay), 6, undefined, undefined, () => this.sound.play(SoundKey.IncomingMessage, ChannelType.Ui));
        const chatHistory = new ChatHistory();
        this.sidebarModel = sidebarModel;
        this.disposables.add(() => this.sidebarModel = undefined);
        const uiIni = Engine.getUiIni();
        const commandBarButtonList = new CommandBarButtonList();
        if (!localPlayer.isObserver) {
            commandBarButtonList.fromIni(uiIni.getOrCreateSection(this.isSinglePlayer ? 'AdvancedCommandBar' : 'MultiplayerAdvancedCommandBar'));
        }
        if (this.config.discordUrl) {
            commandBarButtonList.buttons.push(CommandBarButtonType.BugReport);
        }
        const useYuriArt = !localPlayer.isObserver && localPlayer.country?.side === SideType.Yuri;
        mapViewportActive.value = true;
        this.hudFactory = new HudFactory(hudSide, this.viewport.value, sidebarModel, messageList, chatHistory, game.debugText, this.runtimeVars.debugText, localPlayer.isObserver ? undefined : localPlayer, game.getCombatants(), game.stalemateDetectTrait, game.countdownTimer, cameoFilenames, this.jsxRenderer, this.strings, commandBarButtonList.buttons, this.runtimeVars.persistentHoverTags, useYuriArt, !!game.gameOpts.campaign && !localPlayer.isObserver);
        this.disposables.add(() => this.hudFactory = undefined);
        const hud = this.hudFactory.create();
        this.hud = hud;
        const minimap = this.minimap = new Minimap(game, localPlayer, hud.getTextColor(), game.rules.general.radar);
        hud.setMinimap(minimap);
        this.disposables.add(minimap, () => this.minimap = undefined);
        minimap.setPointerEvents(this.pointer.pointerEvents);
        const hudDimensions = { width: hud.sidebarWidth, height: hud.actionBarHeight } as any;
        const worldView = new WorldView(hudDimensions, game, this.sound, this.renderer, this.runtimeVars, minimap, this.strings, this.generalOptions, this.vxlGeometryPool, this.buildingImageDataCache);
        const worldViewInit = worldView.init(localPlayer, this.viewport.value, theater);
        console.log('[GameScreen.loadUi] hudDimensions', {
            sidebarWidth: hud.sidebarWidth,
            actionBarHeight: hud.actionBarHeight,
            viewport: this.viewport.value
        });
        console.log('[GameScreen.loadUi] worldViewInit keys', Object.keys(worldViewInit || {}));
        this.worldView = worldView;
        this.disposables.add(worldView, () => this.worldView = undefined);
        const ws: any = worldViewInit.worldScene;
        if (ws?.set3DObject && ws?.scene) {
            ws.set3DObject(ws.scene);
        }
        worldViewInit.worldScene.create3DObject?.();
        return {
            worldViewInitResult: worldViewInit,
            messageList,
            chatHistory,
            minimap
        };
    }
    private initLockstep(game: any, localPlayer: any, actionFactory: any, actionQueue: any, replayRecorder: any, lanMatchSession: LanMatchSession): any {
        // The host decided the turn schedule before tick 0; every peer reads it from the launch descriptor.
        const { turnTicks, inputDelayTicks } = lanMatchSession.getLaunchDescriptor();
        const lockstepManager = new LanLockstepTurnManager(game, localPlayer, actionQueue, actionFactory, lanMatchSession, { turnTicks, inputDelayTicks }, this.actionLogger, this.lockstepLogger, replayRecorder);
        const onLagStateChange = (lagState: boolean) => {
            this.lagState = lagState;
        };
        lockstepManager.onLagStateChange.subscribe(onLagStateChange);
        this.disposables.add(() => lockstepManager.onLagStateChange.unsubscribe(onLagStateChange));
        // SPEC-NET-HASH-4: a checkpoint mismatch ends the match with the tick it names.
        const onDesync = (desync: LanDesyncInfo) => {
            const error = new Error(`LAN desync at tick ${desync.tick} (peer ${desync.peerId}: local ${desync.localHash}, remote ${desync.remoteHash})`);
            void saveDesyncReport(desync, writeDesyncReport).then((message) => this.handleError(error, message));
        };
        lockstepManager.onDesync.subscribe(onDesync);
        this.disposables.add(() => lockstepManager.onDesync.unsubscribe(onDesync));
        // Task peer-timeout: the connection-info dialog opens while a turn waits past
        // LAN_LAG_DIALOG_MILLIS and closes when it resolves (AC-18).
        let conInfoSource: LanConInfoSource | undefined;
        const closeConInfo = () => {
            conInfoSource?.close();
            conInfoSource = undefined;
        };
        const onLagDialog = (event: LanLagDialogEvent) => {
            if (!event.open) {
                closeConInfo();
                this.menu?.closeConnectionInfo();
                return;
            }
            if (!this.menu || !this.chatNetHandler || conInfoSource) {
                return;
            }
            const peers = lanMatchSession.getLaunchDescriptor().humanAssignments.map(({ peerId, name }) => ({ peerId, name }));
            conInfoSource = new LanConInfoSource(peers, () => ({ snapshot: lanMatchSession.getSnapshot(), waitState: lanMatchSession.getWaitState(), roundTrips: lanMatchSession.getRoundTripMillisByPeer() }));
            this.menu.openConnectionInfo(game.getCombatants(), conInfoSource, this.chatNetHandler);
        };
        lockstepManager.onLagDialog.subscribe(onLagDialog);
        this.disposables.add(() => {
            lockstepManager.onLagDialog.unsubscribe(onLagDialog);
            closeConInfo();
        });
        // The local peer was dropped by the others, or lost every other peer of a match of 3+ (AC-19).
        const onLocalDropped = (reason: string) => {
            closeConInfo();
            this.menu?.closeConnectionInfo();
            this.handleError(new Error(`LAN: the local peer is out of the match (${reason})`), 'Connection lost');
        };
        lockstepManager.onLocalDropped.subscribe(onLocalDropped);
        this.disposables.add(() => lockstepManager.onLocalDropped.unsubscribe(onLocalDropped));
        return lockstepManager;
    }
    private onGameStart(localPlayer: any, game: any, uiInitResult: any, actionQueue: any, actionFactory: any, replay: any, restored?: UiState): void {
        this.localPrefs.removeItem(StorageKey.LastConnection);
        this.loadingScreenApi?.dispose();
        this.missionTimer = this.isSinglePlayer && !restored ? new MissionTimer() : undefined;
        this.music?.play(MusicType.Normal);
        // YR's evamd.ini adds the Yuri voice column; the side picks whose EVA
        // speaks (observers hear the Allied one).
        const evaSide = localPlayer?.country?.side ?? SideType.GDI;
        const evaSpecs = new EvaSpecs(evaSide).readIni(Engine.getEvaIni());
        const eva = new Eva(evaSpecs, this.sound, this.renderer);
        eva.init();
        this.disposables.add(eva);
        this.initUi(localPlayer, game, actionQueue, actionFactory, this.hud, eva, uiInitResult, restored);
        const worldScene = uiInitResult.worldViewInitResult?.worldScene;
        if (worldScene) {
            this.activeWorldScene = worldScene;
            console.log('[GameScreen.onGameStart] adding worldScene to renderer');
            this.renderer.removeScene(this.uiScene);
            this.renderer.addScene(worldScene);
            this.renderer.addScene(this.uiScene);
            const scenes = this.renderer.getScenes?.() ?? [];
            console.log('[GameScreen.onGameStart] scenes after add', scenes.map((s: any) => ({
                type: s.constructor?.name,
                viewport: s.viewport,
            })));
            console.log('[GameScreen.onGameStart] worldScene.scene children', worldScene.scene?.children?.length);
        }
        const debugRoot = ((window as any).__ra2debug ??= {});
        const actionsApi = new ActionsApi(game, actionFactory, actionQueue, localPlayer);
        const renderableManager = uiInitResult.worldViewInitResult?.renderableManager;
        const worldInteraction = this.playerUi?.worldInteraction;
        debugRoot.gameScreen = this;
        debugRoot.renderer = this.renderer;
        debugRoot.uiScene = this.uiScene;
        debugRoot.worldScene = worldScene;
        debugRoot.renderableManager = renderableManager;
        debugRoot.worldInteraction = worldInteraction;
        debugRoot.localPlayer = localPlayer;
        debugRoot.messageList = uiInitResult.messageList;
        // Read-only probe: every message the list received, with the game tick it came at, and
        // the wall-clock ms it was added (wallMs) and leaves the list (expiresAt).
        // ceiling: grows by one entry per message for the life of the game (bounded by the message
        // count per game); cap it or use a ring buffer if a long session ever matters.
        debugRoot.messageLog = [];
        uiInitResult.messageList.onNewMessage.subscribe((message: any) => {
            debugRoot.messageLog.push({ text: message.text, color: message.color, tick: game.currentTick, wallMs: message.time, expiresAt: message.expiresAt });
        });
        debugRoot.eva = eva;
        debugRoot.game = game;
        debugRoot.quietAi = (names?: string[], quiet = true) => {
            if (game.isCampaign) return 0;
            const houses = game.getCombatants().filter(p => p.isAi
                && (!game.botManager.bots.has(p) || (p.customBotId && SUPALOSA_BOTS.has(p.customBotId)))
                && (!names || names.includes(p.name)));
            for (const house of houses) house.quietAi = quiet;
            return houses.length;
        };
        // The tick the result popup was shown; kept after the screen leaves so a scenario can read it.
        debugRoot.resultPopupTick = undefined;
        // The type of that popup, 'victory' or 'defeat'; kept the same way.
        debugRoot.resultPopupType = undefined;
        debugRoot.minimap = this.minimap;
        debugRoot.actionQueue = actionQueue;
        debugRoot.actionFactory = actionFactory;
        debugRoot.actionsApi = actionsApi;
        debugRoot.unitSelection = game.getUnitSelection();
        if (this.isSinglePlayer && game.gameOpts.campaign) {
            debugRoot.saveCampaign = () => this.snapshotFile(game, actionQueue, game.gameOpts.campaign.scenario);
            debugRoot.loadCampaign = (bytes: Uint8Array, fault?: 'invalid-reference') => this.loadCampaignFile(bytes, fault);
        }
        if (this.lanMatchSession) {
            const updateLanMatchDebugState = (snapshot: any) => {
                debugRoot.lanMatch = snapshot;
            };
            updateLanMatchDebugState(this.lanMatchSession.getSnapshot());
            this.lanMatchSession.onSnapshotChange.subscribe(updateLanMatchDebugState);
            this.disposables.add(() => this.lanMatchSession?.onSnapshotChange.unsubscribe(updateLanMatchDebugState));
        }
        const serializeOwnedUnit = (unit: any) => ({
            id: unit.id,
            name: unit.name,
            type: unit.constructor?.name,
            isSpawned: unit.isSpawned,
            tile: unit.tile ? { rx: unit.tile.rx, ry: unit.tile.ry, z: unit.tile.z } : undefined,
        });
        const serializeOwnedObject = (object: any) => ({
            id: object.id,
            name: object.name,
            className: object.constructor?.name,
            objectType: object.type,
            isSpawned: Boolean(object.isSpawned),
            isDestroyed: Boolean(object.isDestroyed),
            isBuilding: Boolean(object.isBuilding?.()),
            isUnit: Boolean(object.isUnit?.()),
            insignificant: Boolean(object.rules?.insignificant),
            inTransport: Boolean(object.limboData?.inTransport),
            limboData: object.limboData
                ? {
                    selected: Boolean(object.limboData.selected),
                    controlGroup: object.limboData.controlGroup,
                    inTransport: Boolean(object.limboData.inTransport),
                }
                : undefined,
            tile: object.tile ? { rx: object.tile.rx, ry: object.tile.ry, z: object.tile.z } : undefined,
            traits: object.traits?.getAll?.().map((trait: any) => trait.constructor?.name) ?? [],
        });
        const getVictoryBlockers = () => {
            const shortGame = game.gameOpts.shortGame;
            const combatants = game.playerList.getCombatants();
            return combatants.map((player: any) => {
                const ownedObjects = player.getOwnedObjects(true);
                const qualifyingAssets = shortGame
                    ? ownedObjects.filter((object: any) => (object.isBuilding?.() && countsAsShortGameBuilding(object, game.rules)) ||
                        isShortGameBaseUnit(object, game.rules))
                    : ownedObjects.filter((object: any) => countsAsShortGameOffAsset(object, game.rules));
                return {
                    name: player.name,
                    defeated: Boolean(player.defeated),
                    isObserver: Boolean(player.isObserver),
                    isAi: Boolean(player.isAi),
                    ownedCount: ownedObjects.length,
                    qualifyingCount: qualifyingAssets.length,
                    ownedObjects: ownedObjects.map((object: any) => serializeOwnedObject(object)),
                    qualifyingAssets: qualifyingAssets.map((object: any) => serializeOwnedObject(object)),
                };
            });
        };
        const resolveOwnedUnitById = (unitId: number) => {
            const unit = localPlayer.getOwnedObjectById(unitId);
            if (!unit) {
                throw new Error(`No owned unit found with id "${unitId}"`);
            }
            if (!unit.isSpawned) {
                throw new Error(`Owned unit "${unit.name}"#${unit.id} is not spawned`);
            }
            return unit;
        };
        const resolveOwnedUnitByName = (unitName: string) => {
            const unit = localPlayer
                .getOwnedObjects()
                .find((ownedUnit: any) => ownedUnit.name === unitName && ownedUnit.isSpawned);
            if (!unit) {
                throw new Error(`No spawned owned unit found with name "${unitName}"`);
            }
            return unit;
        };
        const resolveOwnedBuildingById = (buildingId: number) => {
            const building = localPlayer.getOwnedObjectById(buildingId);
            if (!building) {
                throw new Error(`No owned building found with id "${buildingId}"`);
            }
            if (!building.isBuilding?.()) {
                throw new Error(`Owned object "${building.name}"#${building.id} is not a building`);
            }
            if (!building.isSpawned) {
                throw new Error(`Owned building "${building.name}"#${building.id} is not spawned`);
            }
            return building;
        };
        const resolveOwnedBuildingByName = (buildingName: string) => {
            const building = localPlayer
                .getOwnedObjects()
                .find((ownedObject: any) => ownedObject.name === buildingName && ownedObject.isBuilding?.() && ownedObject.isSpawned);
            if (!building) {
                throw new Error(`No spawned owned building found with name "${buildingName}"`);
            }
            return building;
        };
        const projectWorldPointToCanvasPoint = (worldPoint: THREE.Vector3) => {
            if (!worldScene?.camera || !worldScene?.viewport) {
                throw new Error('World scene camera or viewport is not available');
            }
            const projected = worldPoint.clone().project(worldScene.camera);
            const viewportPoint = {
                x: worldScene.viewport.x + ((projected.x + 1) / 2) * worldScene.viewport.width,
                y: worldScene.viewport.y + ((1 - projected.y) / 2) * worldScene.viewport.height,
            };
            const resolvedViewportPoint = {
                x: Math.max(worldScene.viewport.x, Math.min(worldScene.viewport.x + worldScene.viewport.width - 1, viewportPoint.x)),
                y: Math.max(worldScene.viewport.y, Math.min(worldScene.viewport.y + worldScene.viewport.height - 1, viewportPoint.y)),
            };
            const canvas = this.renderer.getCanvas?.() ?? document.querySelector('canvas');
            const rect = canvas?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 };
            // The viewport point is in LOGICAL pixels; a client point is in CSS
            // pixels of the rendered box, which the root's transform shrinks
            // (Native pixel scale always, a sub-800x600 window or a touch layout
            // otherwise). Without the ratio between them every click point this
            // returns is off by the layout scale.
            const displayScaleX = canvas?.clientWidth ? rect.width / canvas.clientWidth : 1;
            const displayScaleY = canvas?.clientHeight ? rect.height / canvas.clientHeight : 1;
            return {
                viewportX: resolvedViewportPoint.x,
                viewportY: resolvedViewportPoint.y,
                x: rect.left + resolvedViewportPoint.x * displayScaleX,
                y: rect.top + resolvedViewportPoint.y * displayScaleY,
            };
        };
        const getOwnedUnitClickPoint = (unit: any) => {
            if (!renderableManager) {
                throw new Error('Renderable manager is not available');
            }
            const renderable = renderableManager.getRenderableByGameObject(unit);
            if (!renderable) {
                throw new Error(`Renderable not found for unit "${unit.name}"#${unit.id}`);
            }
            const renderablePosition = renderable.getPosition?.()?.clone?.() ?? unit.position.worldPosition.clone();
            return {
                unitId: unit.id,
                ...projectWorldPointToCanvasPoint(renderablePosition),
            };
        };
        const getOwnedBuildingClickTargets = (building: any) => {
            const foundation = building.getFoundation?.() ?? { width: 1, height: 1 };
            const baseTile = building.tile;
            if (!baseTile) {
                throw new Error(`Building "${building.name}"#${building.id} does not have a tile`);
            }
            const candidatePoints = [];
            const seen = new Set<string>();
            const pushTilePoint = (tileX: number, tileY: number, label: string) => {
                const key = `${tileX}:${tileY}`;
                if (seen.has(key)) {
                    return;
                }
                seen.add(key);
                const worldPoint = Coords.tile3dToWorld(tileX + 0.5, tileY + 0.5, baseTile.z);
                candidatePoints.push({
                    label,
                    tile: { rx: tileX, ry: tileY, z: baseTile.z },
                    ...projectWorldPointToCanvasPoint(new THREE.Vector3(worldPoint.x, worldPoint.y, worldPoint.z)),
                });
            };
            pushTilePoint(baseTile.rx + Math.floor((foundation.width - 1) / 2), baseTile.ry + Math.floor((foundation.height - 1) / 2), 'center');
            pushTilePoint(baseTile.rx, baseTile.ry, 'topLeft');
            pushTilePoint(baseTile.rx + foundation.width - 1, baseTile.ry, 'topRight');
            pushTilePoint(baseTile.rx, baseTile.ry + foundation.height - 1, 'bottomLeft');
            pushTilePoint(baseTile.rx + foundation.width - 1, baseTile.ry + foundation.height - 1, 'bottomRight');
            return {
                buildingId: building.id,
                buildingName: building.name,
                candidates: candidatePoints,
                centerScreenPoint: candidatePoints[0],
            };
        };
        const resolveSidebarTechnoSlot = (technoName: string) => {
            const sidebarModel = (this.playerUi as any)?.sidebarModel;
            const sidebarCard = (this.hud as any)?.sidebarCard;
            const uiScene = this.uiScene;
            if (!sidebarModel || !sidebarCard) {
                throw new Error('Sidebar model or sidebar card is not available');
            }
            if (!uiScene?.viewport) {
                throw new Error('UI scene viewport is not available');
            }
            const targetTabId = sidebarModel.tabs.findIndex((tab: any) => tab.items.some((item: any) => item.target?.rules?.name === technoName));
            if (targetTabId === -1) {
                throw new Error(`No sidebar item found for techno "${technoName}"`);
            }
            sidebarModel.selectTab(targetTabId);
            const itemIndex = sidebarModel.activeTab.items.findIndex((item: any) => item.target?.rules?.name === technoName);
            if (itemIndex === -1) {
                throw new Error(`Sidebar techno "${technoName}" is not available in the active tab`);
            }
            const normalizedOffset = itemIndex - (itemIndex % 2);
            if ((sidebarCard as any).pagingOffset !== normalizedOffset) {
                sidebarCard.scrollToOffset?.(normalizedOffset);
            }
            sidebarCard.updateSlots?.(sidebarModel.activeTab.items, sidebarCard.props?.slots ?? 0);
            const slotIndex = itemIndex - ((sidebarCard as any).pagingOffset ?? 0);
            const slotContainer = sidebarCard.slotContainers?.[slotIndex];
            if (!slotContainer?.get3DObject) {
                throw new Error(`Sidebar slot ${slotIndex} is not available for techno "${technoName}"`);
            }
            return {
                sidebarModel,
                sidebarCard,
                uiScene,
                targetTabId,
                itemIndex,
                slotIndex,
                slotContainer,
                slotSize: sidebarCard.getSlotSize?.() ?? {
                    width: sidebarCard.props?.slotSize?.width ?? sidebarCard.props?.cameoImages?.width ?? 0,
                    height: sidebarCard.props?.slotSize?.height ?? sidebarCard.props?.cameoImages?.height ?? 0,
                },
                cameoSize: {
                    width: sidebarCard.props?.cameoImages?.width ?? 0,
                    height: sidebarCard.props?.cameoImages?.height ?? 0,
                },
            };
        };
        const getSidebarTechnoClickPointByName = (technoName: string) => {
            const { uiScene, targetTabId, itemIndex, slotIndex, slotContainer, slotSize, } = resolveSidebarTechnoSlot(technoName);
            const clickWorldPoint = new THREE.Vector3(slotSize.width / 2, slotSize.height / 2, 0);
            slotContainer.get3DObject().localToWorld(clickWorldPoint);
            const camera = uiScene.getCamera?.() ?? (uiScene as any).camera;
            const projected = clickWorldPoint.project(camera);
            const viewport = uiScene.viewport;
            const viewportPoint = {
                x: viewport.x + ((projected.x + 1) / 2) * viewport.width,
                y: viewport.y + ((1 - projected.y) / 2) * viewport.height,
            };
            const resolvedViewportPoint = {
                x: Math.max(viewport.x, Math.min(viewport.x + viewport.width - 1, viewportPoint.x)),
                y: Math.max(viewport.y, Math.min(viewport.y + viewport.height - 1, viewportPoint.y)),
            };
            const canvas = this.renderer.getCanvas?.() ?? document.querySelector('canvas');
            const rect = canvas?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
            return {
                technoName,
                tabId: targetTabId,
                itemIndex,
                slotIndex,
                viewportX: resolvedViewportPoint.x,
                viewportY: resolvedViewportPoint.y,
                x: rect.left + resolvedViewportPoint.x,
                y: rect.top + resolvedViewportPoint.y,
            };
        };
        const getSidebarTechnoDebugStateByName = (technoName: string) => {
            const { sidebarModel, sidebarCard, targetTabId, itemIndex, slotIndex, slotContainer, slotSize, cameoSize, } = resolveSidebarTechnoSlot(technoName);
            const slotObject = sidebarCard.slotObjects?.[slotIndex];
            const labelObject = sidebarCard.labelObjects?.[slotIndex];
            const quantityObject = sidebarCard.quantityObjects?.[slotIndex];
            const tagObject = sidebarCard.tagObjects?.[slotIndex];
            const container3D = slotContainer.get3DObject();
            const containerWorldPosition = new THREE.Vector3();
            container3D.getWorldPosition(containerWorldPosition);
            const getFrame = (uiObject: any) => typeof uiObject?.getFrame === 'function' ? uiObject.getFrame() : undefined;
            const getVisible = (uiObject: any) => Boolean(uiObject?.get3DObject?.()?.visible);
            const getPosition = (uiObject: any) => typeof uiObject?.getPosition === 'function' ? uiObject.getPosition() : undefined;
            return {
                technoName,
                tabId: targetTabId,
                activeTabId: sidebarModel.activeTabId,
                itemIndex,
                slotIndex,
                pagingOffset: sidebarCard.pagingOffset ?? 0,
                slotTooltip: container3D.userData?.tooltip,
                width: sidebarCard.props?.cameoImages?.width ?? 0,
                height: sidebarCard.props?.cameoImages?.height ?? 0,
                slotSize,
                cameoSize,
                containerPosition: slotContainer.getPosition?.() ?? undefined,
                containerWorldPosition: {
                    x: containerWorldPosition.x,
                    y: containerWorldPosition.y,
                    z: containerWorldPosition.z,
                },
                centerScreenPoint: getSidebarTechnoClickPointByName(technoName),
                slotFrame: getFrame(slotObject),
                label: {
                    visible: getVisible(labelObject),
                    frame: getFrame(labelObject),
                    position: getPosition(labelObject),
                },
                quantity: {
                    visible: getVisible(quantityObject),
                    frame: getFrame(quantityObject),
                    position: getPosition(quantityObject),
                },
                tag: {
                    visible: getVisible(tagObject),
                    frame: getFrame(tagObject),
                    position: getPosition(tagObject),
                },
            };
        };
        const spawnOwnedUnitCopiesById = (unitId: number, count: number, maxDistance: number = 6) => {
            if (!Number.isInteger(count) || count <= 0) {
                throw new Error(`count must be a positive integer, got "${count}"`);
            }
            const sourceUnit = resolveOwnedUnitById(unitId);
            if (!sourceUnit.isUnit?.()) {
                throw new Error(`Unit "${sourceUnit.name}"#${sourceUnit.id} is not a unit`);
            }
            const canSpawnAtTile = (tile: any) => !game.map.tileOccupation.getObjectsOnTile(tile).length &&
                game.map.terrain.getPassableSpeed(tile, sourceUnit.rules.speedType, sourceUnit.isInfantry?.() ?? false, false) > 0 &&
                !game.map.terrain.findObstacles({ tile, onBridge: undefined }, sourceUnit).length;
            const finder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, sourceUnit.tile, sourceUnit.getFoundation?.() ?? { width: 1, height: 1 }, 1, maxDistance, canSpawnAtTile);
            const spawnedUnits = [];
            for (let index = 0; index < count; index += 1) {
                const spawnTile = finder.getNextTile();
                if (!spawnTile) {
                    throw new Error(`Unable to find enough spawn tiles near unit "${sourceUnit.name}"#${sourceUnit.id}. Spawned ${spawnedUnits.length}/${count}.`);
                }
                const spawnedUnit = game.createUnitForPlayer(sourceUnit.rules, localPlayer);
                game.spawnObject(spawnedUnit, spawnTile);
                spawnedUnits.push(spawnedUnit);
            }
            console.log('[GameScreen.debug] spawned owned unit copies', spawnedUnits.map((unit: any) => serializeOwnedUnit(unit)));
            return spawnedUnits.map((unit: any) => serializeOwnedUnit(unit));
        };
        const despawnOwnedUnitsByIds = (unitIds: number[]) => {
            const despawnedUnits = unitIds.map((unitId) => {
                const unit = resolveOwnedUnitById(unitId);
                game.unspawnObject(unit);
                unit.dispose();
                return serializeOwnedUnit(unit);
            });
            console.log('[GameScreen.debug] despawned owned units', despawnedUnits);
            return despawnedUnits;
        };
        debugRoot.helpers = {
            getSelectedUnitIds: () => game.getUnitSelection().getSelectedUnits().map((unit: any) => unit.id),
            getOwnedUnits: () => localPlayer.getOwnedObjects().map((unit: any) => serializeOwnedUnit(unit)),
            getOwnedUnitClickPointById: (unitId: number) => getOwnedUnitClickPoint(resolveOwnedUnitById(unitId)),
            getOwnedUnitClickPointByName: (unitName: string) => {
                return getOwnedUnitClickPoint(resolveOwnedUnitByName(unitName));
            },
            getOwnedBuildingClickTargetsById: (buildingId: number) => getOwnedBuildingClickTargets(resolveOwnedBuildingById(buildingId)),
            getOwnedBuildingClickTargetsByName: (buildingName: string) => getOwnedBuildingClickTargets(resolveOwnedBuildingByName(buildingName)),
            getSidebarTechnoClickPointByName: (technoName: string) => getSidebarTechnoClickPointByName(technoName),
            getSidebarTechnoDebugStateByName: (technoName: string) => getSidebarTechnoDebugStateByName(technoName),
            spawnOwnedUnitCopiesById: (unitId: number, count: number, maxDistance?: number) => spawnOwnedUnitCopiesById(unitId, count, maxDistance),
            spawnOwnedUnitCopiesByName: (unitName: string, count: number, maxDistance?: number) => spawnOwnedUnitCopiesById(resolveOwnedUnitByName(unitName).id, count, maxDistance),
            despawnOwnedUnitsByIds: (unitIds: number[]) => despawnOwnedUnitsByIds(unitIds),
            selectOwnedUnitByName: (unitName: string) => {
                const unit = resolveOwnedUnitByName(unitName);
                game.getUnitSelection().deselectAll();
                game.getUnitSelection().addToSelection(unit);
                return unit.id;
            },
            deploySelectedUnits: () => {
                const selectedUnits = game.getUnitSelection().getSelectedUnits();
                if (!selectedUnits.length) {
                    throw new Error('No selected units to deploy');
                }
                actionsApi.orderUnits(selectedUnits.map((unit: any) => unit.id), OrderType.DeploySelected);
                return selectedUnits.map((unit: any) => unit.id);
            },
            activateSellMode: () => {
                const sellMode = (this.playerUi as any)?.sellMode;
                if (!sellMode || !worldInteraction) {
                    throw new Error('Sell mode or world interaction is not available');
                }
                worldInteraction.setMode(sellMode);
                return true;
            },
            isSellModeActive: () => {
                const sellMode = (this.playerUi as any)?.sellMode;
                return Boolean(sellMode && worldInteraction?.getMode?.() === sellMode);
            },
            getVictoryBlockers: () => getVictoryBlockers(),
        };
        this.pointer.setVisible(true);
        const resultFlaggedHandler = () => this.onResultFlagged(game, localPlayer, eva);
        game.onResultFlagged.subscribe(resultFlaggedHandler);
        this.disposables.add(() => game.onResultFlagged.unsubscribe(resultFlaggedHandler));
        const gameEndHandler = () => this.onGameEnd(game, localPlayer, eva, replay);
        game.onEnd.subscribe(gameEndHandler);
        this.disposables.add(() => game.onEnd.unsubscribe(gameEndHandler));
        // Marks a LAN or Internet game: the end frame rounds to a multiple of 10
        // (Flag_To_Win 0x4FC9E0) and the local cheats stay off.
        game.isNetworkGame = !this.isSinglePlayer;
        if (!restored) game.start?.();
        // Save-game load: resimulate the recorded ticks synchronously before
        // the render loop starts, so play resumes exactly at the saved tick.
        if (this.gameTurnMgr instanceof SoloPlayTurnManager && this.gameTurnMgr.isResuming()) {
            const startTime = performance.now();
            while (this.gameTurnMgr.isResuming() &&
                !this.gameTurnMgr.getErrorState() &&
                this.gameTurnMgr.doGameTurn(performance.now())) { }
            console.log(`[GameScreen] Resumed save at tick ${game.currentTick} in ${Math.round(performance.now() - startTime)}ms`);
        }
        if (this.usesServerConnection()) {
            this.initNetStats(localPlayer);
        }
        this.gameAnimationLoop = new GameAnimationLoop(localPlayer, this.renderer, this.sound, this.gameTurnMgr, {
            skipFrames: true,
            skipBudgetMillis: 8,
            frameLimit: this.generalOptions.graphics.frameLimit,
            // Live getter, so an OS thermal transition mid-match takes effect on
            // the very next frame with nothing to subscribe or tear down.
            frameLimitOverride: { get value() { return powerFrameCap(); } },
            onError: this.config.devMode ? undefined : (error: any, isCritical?: boolean) => this.handleError(error, this.strings.get('TS:GameCrashed') +
                (isCritical || game.gameOpts.mapOfficial
                    ? ''
                    : '\n\n' + this.strings.get('TS:CustomMapCrash')) +
                (isNativeShell() ? '\n\n' + formatShellCrashDetail(error) : ''), isCritical)
        });
        this.uiAnimationLoop.stop();
        this.gameAnimationLoop.start();
    }
    private initNetStats(localPlayer: any): void {
        const pingMonitor = new PingMonitor(this.gameTurnMgr, this.gservCon, this.avgPing);
        pingMonitor.monitor();
        this.disposables.add(pingMonitor);
    }
    private initUi(localPlayer: any, game: any, actionQueue: any, actionFactory: any, hud: any, eva: any, uiInitResult: any, restored?: UiState): void {
        const { messageList, chatHistory } = uiInitResult;
        const soundHandler = new SoundHandler(game, uiInitResult.worldViewInitResult.worldSound, eva, this.sound, game.events, messageList, this.strings, localPlayer);
        soundHandler.init?.();
        this.disposables.add(soundHandler);
        const scene = uiInitResult.worldViewInitResult.worldScene;
        // The lock outlives the interface: a load that fails after the old game is left releases it in handleError.
        this.inputLock = new ChronoInputLock(locked => this.playerUi?.worldInteraction?.setInputLocked(locked));
        this.initChronoScreenEffect(game, eva, scene);
        this.uiScene.add(hud);
        const menu = this.menu = new GameMenu(this.gameMenuSubScreens, game, localPlayer, chatHistory, this.gservCon, this.isSinglePlayer, this.isTournament);
        if (this.isSinglePlayer) {
            menu.loadSlot = loaded => {
                this.gameEndHandled = true;
                if (this.evaPaused) {
                    eva.resume();
                    this.evaPaused = false;
                }
                this.controller.goToScreen(ScreenType.Game, { loaded });
            };
            menu.saveOptions = this.saveMenuOptions(game, actionQueue);
        }
        // ceiling: a menu that is already open stays open; close it at the start if a network map ever uses action 127.
        menu.blocked = () => this.gameEndHandled || !!this.chronoEffect?.isActive() ||
            !!this.moviePlayer?.active || !!this.gameTurnMgr?.moviePlaying;
        menu.init(hud);
        this.initGameMenuEvents(menu, eva, game, localPlayer, actionQueue, actionFactory);
        const turns = this.gameTurnMgr;
        const player = this.moviePlayer;
        const movies = this.movies;
        if (turns instanceof SoloPlayTurnManager && player && movies) {
            const screen = this;
            const hold = new MovieHold({
                turns, eva,
                get timer() { return screen.missionTimer; },
                chrono: this.chronoEffect,
                menuOpen: () => !!this.pausedAtSpeed,
                input: {
                    isEnabled: () => !!this.playerUi?.worldInteraction?.isEnabled(),
                    setEnabled: enabled => this.playerUi?.worldInteraction?.setEnabled(enabled, 'movie'),
                },
            });
            const radar = this.radar = new RadarTransmission({
                eva, hold, mixer: this.mixer, audio: this.music ?? { musicPlaying: () => false, pauseMusic() {}, resumeMusic() {} },
                available: () => !!this.sidebarModel?.radarEnabled,
                loop: key => this.sound.play(key, ChannelType.Effect),
                load: name => new RadarVideo(name),
                warn: name => console.warn('[RadarTransmission] Skipping', name),
            });
            hud.setRadarMovie(radar);
            const visibility = () => radar.setHeld('hidden', document.hidden);
            visibility();
            document.addEventListener('visibilitychange', visibility);
            this.disposables.add(
                game.events.subscribe(EventType.TriggerMovie, actionMovies({ player, turns, hold, radar, movieAt: movies.movieAt })),
                game.events.subscribe(EventType.TriggerRadarMovie, ({ index, pausesGame }: { index: number; pausesGame: boolean }) => {
                    const name = movies.movieAt(index);
                    if (name) radar.trigger(name, pausesGame, {
                        campaign: game.isCampaign, solo: this.isSinglePlayer,
                        replay: localPlayer.isObserver, resuming: turns.isResuming(),
                    });
                }),
                () => {
                    document.removeEventListener('visibilitychange', visibility);
                    radar.dispose();
                    this.radar = undefined;
                },
            );
        }
        this.disposables.add(menu, () => this.menu = undefined);
        let tauntHandler: TauntHandler | undefined;
        if (this.lanMatchSession) {
            tauntHandler = new TauntHandler(this.lanMatchSession, localPlayer, game, this.replayRecorderInstance,
                this.tauntsEnabled, new TauntPlayback(this.sound.audioSystem, Engine.getTaunts()), this.mutedPlayers);
            tauntHandler.init();
            this.disposables.add(tauntHandler);
        }
        if (localPlayer.isObserver) {
            const worldScene = uiInitResult.worldViewInitResult.worldScene;
            const renderableManager = uiInitResult.worldViewInitResult.renderableManager;
            const worldInteractionFactory = new A.WorldInteractionFactory(undefined, game, game.unitSelection, renderableManager, this.uiScene, worldScene, this.pointer, this.renderer, this.keyBinds, this.generalOptions, this.runtimeVars.freeCamera, this.runtimeVars.debugPaths, this.config.devMode, document, this.minimap, this.strings, hud.getTextColor?.(), this.runtimeVars.debugText, this.battleControlApi, uiInitResult.worldViewInitResult.ovlPalette);
            this.playerUi = new ObserverUi(game, undefined, this.sidebarModel, this.replay, this.renderer, worldScene, this.sound, worldInteractionFactory, menu, this.runtimeVars, this.strings, renderableManager, this.messageBoxApi, this.config.discordUrl);
        }
        else {
            const worldScene = uiInitResult.worldViewInitResult.worldScene;
            const superWeaponFxHandler = uiInitResult.worldViewInitResult.superWeaponFxHandler;
            const beaconFxHandler = uiInitResult.worldViewInitResult.beaconFxHandler;
            const renderableManager = uiInitResult.worldViewInitResult.renderableManager;
            const textColor = hud.getTextColor?.();
            const worldInteractionFactory = new A.WorldInteractionFactory(localPlayer, game, game.unitSelection, renderableManager, this.uiScene, worldScene, this.pointer, this.renderer, this.keyBinds, this.generalOptions, this.runtimeVars.freeCamera, this.runtimeVars.debugPaths, this.config.devMode, document, this.minimap, this.strings, textColor, game.debugText, this.battleControlApi, uiInitResult.worldViewInitResult.ovlPalette);
            // ReplayScreen owns playback. Here this.replay is the live recording.
            if (!this.isSinglePlayer) {
                this.initLeaveVote(game, localPlayer, actionQueue, actionFactory);
            }
            this.playerUi = new CombatantUi(game, localPlayer, this.isSinglePlayer, actionQueue, actionFactory, this.sidebarModel, this.renderer, worldScene, soundHandler, messageList, this.sound, eva, worldInteractionFactory, menu, this.pointer, this.runtimeVars, this.speedCheat, this.strings, tauntHandler, renderableManager, superWeaponFxHandler, beaconFxHandler, this.messageBoxApi, this.config.discordUrl);
        }
        this.playerUi.init?.(hud, restored ? () => {
            apply(restored, scene, this.sidebarModel, this.inputLock, localPlayer, soundHandler);
        } : undefined);
        if (restored) this.missionTimer = new MissionTimer(undefined, restored.timerMs);
        const scriptedView = bindScriptedView(game, scene, this.playerUi.worldInteraction,
            () => this.playerUi.sidebarModel ?? this.sidebarModel, this.music);
        this.saveCamera = scriptedView.saveCamera;
        this.disposables.add(
            scriptedView,
            game.events.subscribe(EventType.TriggerInputLock, ({ locked }: { locked: boolean }) => {
                this.inputLock.setInputLocked(locked);
            }),
            game.events.subscribe(EventType.TriggerCameoFlash, ({ name, duration }: { name: string; duration: number }) => {
                this.sidebarModel.flashCameo?.(name, duration);
            }),
        );
        this.disposables.add(this.playerUi, () => this.playerUi = undefined);
        if (this.lanMatchSession) {
            const chatNetHandler = new ChatNetHandler(
                this.lanMatchSession, messageList, chatHistory, new ChatMessageFormat(this.strings, localPlayer.name),
                localPlayer, game, this.replayRecorderInstance, this.mutedPlayers ?? new Set<string>(),
                () => this.sound.play(SoundKey.IncomingMessage, ChannelType.Ui), this.strings,
            );
            chatNetHandler.init(menu);
            this.disposables.add(chatNetHandler);
            const worldInteraction = this.playerUi.worldInteraction;
            const chatTypingHandler = new ChatTypingHandler(worldInteraction, messageList, chatHistory);
            worldInteraction.chatTypingHandler = chatTypingHandler;
            this.chatTypingHandler = chatTypingHandler;
            this.chatNetHandler = chatNetHandler;
            this.disposables.add(() => {
                this.chatTypingHandler = this.chatNetHandler = undefined;
            });
            this.initHudChatTypingEvents(chatTypingHandler, chatNetHandler, hud);
        }
    }
    private evaPaused = false;
    private chronoEffect?: ChronoScreenEffect;
    private inputLock?: ChronoInputLock;
    /** Trigger action 127 (SPEC-TRIG-100..104). */
    private initChronoScreenEffect(game: any, eva: any, scene: object): void {
        // The kick mirrors the menu cancel path: without a forced turn the restored speed is never applied.
        const pause = chronoGamePause(this.isSinglePlayer, game, eva, () => this.gameTurnMgr.doGameTurn(performance.now()));
        this.chronoPause = pause;
        const effect = new ChronoScreenEffect({
            onActiveChange: active => this.inputLock.setActive(active),
            eva,
            sound: this.sound,
            mixer: this.mixer,
            pauseGame: () => {
                this.missionTimer?.pause('chrono');
                pause.pause();
            },
            resumeGame: () => {
                this.missionTimer?.resume('chrono');
                pause.resume();
            },
        });
        this.chronoEffect = effect;
        const pass = new ChronoScreenPass(effect);
        this.renderer.setScenePass(scene, pass);
        this.disposables.add(() => this.renderer.setScenePass(scene, undefined), pass);
        const onFrame = (timeMs: number) => {
            effect.update(timeMs, this.radar?.announcing);
            this.radar?.update(timeMs);
        };
        this.renderer.onFrame.subscribe(onFrame);
        this.disposables.add(
            game.events.subscribe(EventType.ChronoScreenEffect, (event: any) => {
                // EPSILON is the pause sentinel and only one of speed/desiredSpeed carries it at a time (a menu
                // cancel or the resume kick can fire this on the tick that still runs at EPSILON), so the larger
                // one is the real speed.
                const speed = Math.max(game.speed.value, game.desiredSpeed.value);
                effect.start(event.frames, 1000 / (GameSpeed.BASE_TICKS_PER_SECOND * speed));
            }),
            () => this.renderer.onFrame.unsubscribe(onFrame),
            effect,
            () => this.chronoEffect = undefined,
            () => this.chronoPause = undefined,
        );
    }
    private setCampaignSpeed(game: Game, position: number): void {
        const multiplier = GameSpeed.computeGameSpeed(position);
        if (!this.chronoPause?.setSpeed(multiplier) && this.pausedAtSpeed !== Number.EPSILON) {
            this.pausedAtSpeed = multiplier;
        }
        game.gameOpts.gameSpeed = position;
        this.localPrefs.setItem(StorageKey.CampSpeed, String(position));
    }
    private initLeaveVote(game: any, localPlayer: any, actionQueue: any, actionFactory: any): void {
        const onVote = (departed: number, recipient: number) => {
            const action = actionFactory.create(ActionType.LeaveVote);
            action.player = localPlayer;
            action.departed = departed;
            action.recipient = recipient;
            actionQueue.push(action);
        };
        let panel: any;
        let nextRefresh = 0;
        const hide = () => {
            if (!panel) return;
            this.uiScene.remove(panel);
            panel.destroy();
            panel = undefined;
        };
        const refresh = () => {
            const timeMs = performance.now();
            if (timeMs < nextRefresh) return;
            nextRefresh = timeMs + 250;
            if (!game.pendingDepartures.length) return hide();
            const rows = voteRows(game, localPlayer);
            if (!rows.length) return hide();
            if (panel) {
                panel.getHtmlContainer().applyOptions((props: { rows: typeof rows }) => props.rows = rows);
                return;
            }
            [panel] = this.jsxRenderer.render(jsx(HtmlView, {
                x: 12, y: 90, component: LeaveVotePanel, props: { rows, strings: this.strings, onVote },
            }));
            this.uiScene.add(panel);
        };
        this.renderer.onFrame.subscribe(refresh);
        this.disposables.add(forwardLockedClicks(document, this.renderer.getCanvas(), this.pointer.getPosition(),
            () => panel?.getHtmlContainer().getElement()?.firstElementChild));
        this.disposables.add(() => {
            this.renderer.onFrame.unsubscribe(refresh);
            hide();
        });
    }

    private initGameMenuEvents(menu: GameMenu, eva: any, game: any, localPlayer: any, actionQueue: any, actionFactory: any): void {
        menu.onSpeedChange = position => this.setCampaignSpeed(game, position);
        menu.bindPointer(this.pointer, this.messageBoxApi);
        menu.onOpen.subscribe(() => {
            this.radar?.setHeld('menu', true);
            this.missionTimer?.pause('menu');
            this.playerUi.worldInteraction.setEnabled(false);
            if (this.isSinglePlayer) {
                // Hold the chrono screen clock while the menu is open (SPEC-TRIG-103).
                this.chronoEffect?.setHeld(true);
                // desiredSpeed, not speed: outside the one tick after a pause request the two are equal, so the
                // plain menu pause saves the same value; inside it (the chrono pause has set desiredSpeed to
                // EPSILON, no turn has applied it yet) speed still reads the old speed and the cancel would
                // unpause the chrono hold. A saved EPSILON is truthy, so the cancel writes EPSILON back and the
                // chrono resume later restores the real speed.
                this.pausedAtSpeed = game.desiredSpeed.value;
                game.desiredSpeed.value = Number.EPSILON;
                this.mixer.setMuted(ChannelType.Effect, true);
                this.mixer.setMuted(ChannelType.Ambient, true);
                // One pause per open: a second open before a close must not leave the count at 2.
                if (!this.evaPaused) {
                    eva.pause();
                    this.evaPaused = true;
                }
            }
        });
        const leaveGame = async (entry?: MissionEntry) => {
            const destination = quitRoute(this.isSinglePlayer, localPlayer.isObserver, this.returnTo, entry);
            // A quit during the savour (result flagged, match still running)
            // owns the end path; onGameEnd must not run a second one.
            this.gameEndHandled = true;
            this.radar?.dispose();
            console.log('[Quit] onQuit start', {
                isSinglePlayer: this.isSinglePlayer,
                pausedAtSpeed: this.pausedAtSpeed
            });
            if (!this.controller)
                return;
            if (this.isSinglePlayer && this.pausedAtSpeed) {
                this.mixer.setMuted(ChannelType.Effect, false);
                this.mixer.setMuted(ChannelType.Ambient, false);
            }
            // Retail resets the pause count before the EVA_BattleControlTerminated line (asm:617345-617346).
            if (this.evaPaused) {
                eva.resume();
                this.evaPaused = false;
            }
            if (destination.playTermination) {
                console.log('[Quit] play EVA_BattleControlTerminated');
                // Retail passes INTERRUPT and the line's own priority (asm:1112947-1112950).
                eva.play('EVA_BattleControlTerminated', VoxType.Interrupt);
            }
            this.pointer.lock();
            this.pointer.setVisible(false);
            this.playerUi.dispose();
            // A flagged result decides the match, so there is nothing to resign.
            if (!localPlayer.isObserver && destination.kind === 'score' && !this.lagState && !this.gameResult) {
                actionQueue.push(actionFactory.create(ActionType.ResignGame));
                if (this.gameTurnMgr instanceof LanLockstepTurnManager) {
                    // With k > 0 a sent turn may still be dropped with its sender: leave only once
                    // this peer has executed the resign itself (bounded, logged when it runs out).
                    await this.gameTurnMgr.waitForNextLocalTurnExecuted();
                }
                else {
                    await new Promise<void>((resolve) => {
                        this.gameTurnMgr.onActionsSent.subscribeOnce(() => resolve());
                    });
                }
            }
            if (this.isLanGame) {
                this.lanMatchSession?.leaveRoom();
            }
            if (this.usesServerConnection()) {
                try {
                    this.gservCon.onClose.unsubscribe(this.onGservClose);
                    this.gservCon.close();
                }
                catch (e) {
                    console.warn('[Quit] gservCon close skipped', e);
                }
            }
            this.gameTurnMgr.dispose();
            if (this.replay) {
                this.replay.finish(this.game.currentTick);
                this.saveReplay(this.replay);
            }
            if (this.usesServerConnection()) {
                this.sendGameRes(game, {
                    disconnect: false,
                    desync: false,
                    quit: true,
                    finished: false
                });
            }
            if (destination.kind === 'restart') {
                startMission(this.controller, destination.entry);
                return;
            }
            if (!localPlayer.isObserver) {
                // A winner who quits during the savour is still a winner.
                this.logGame(game, Boolean(this.gameResult?.isVictory));
            }
            console.log('[Quit] waiting before navigate');
            await sleep(2000);
            if (destination.kind === 'menu') {
                this.controller?.goToScreen(ScreenType.MainMenuRoot, { route: destination.route });
                return;
            }
            // Only network resignation reaches MPScore on quit. Event 19 exits
            // single-player through 0x686570 without opening the score dialog.
            // ceiling: if the resign has not executed, the bonus uses the current
            // defeat state. Reconcile it with the network result when available.
            game.finalizeScores();
            this.controller?.goToScreen(ScreenType.MainMenuRoot, {
                route: new MainMenuRoute(MainMenuScreenType.Score, {
                    game,
                    localPlayer,
                    singlePlayer: this.isSinglePlayer,
                    tournament: this.isTournament,
                    returnTo: this.returnTo ?? new MainMenuRoute(MainMenuScreenType.Home, undefined)
                })
            });
        };
        menu.onQuit.subscribe(() => leaveGame());
        menu.onRestart.subscribe(leaveGame);
        menu.onObserve.subscribe(() => {
            this.radar?.setHeld('menu', false);
            this.chronoEffect?.setHeld(!!this.moviePlayer?.active);
            if (this.evaPaused) {
                eva.resume();
                this.evaPaused = false;
            }
            this.playerUi.worldInteraction.setEnabled(true);
            actionQueue.push(actionFactory.create(ActionType.ObserveGame));
            this.logGame(game, false);
        });
        menu.onCancel.subscribe(() => {
            this.missionTimer?.resume('menu');
            this.radar?.setHeld('menu', false);
            this.chronoEffect?.setHeld(!!this.moviePlayer?.active);
            if (this.evaPaused) {
                eva.resume();
                this.evaPaused = false;
            }
            this.playerUi.worldInteraction.setEnabled(true);
            if (this.isSinglePlayer && this.pausedAtSpeed) {
                game.desiredSpeed.value = this.pausedAtSpeed;
                this.gameTurnMgr.doGameTurn(performance.now());
                this.pausedAtSpeed = undefined;
                this.mixer.setMuted(ChannelType.Effect, false);
                this.mixer.setMuted(ChannelType.Ambient, false);
            }
        });
    }
    private async loadCampaignFile(bytes: Uint8Array, fault?: 'invalid-reference') {
        try {
            const file = await readHeader(new Blob([bytes.slice()]));
            if (file.status === 'bad') throw Error(file.reason);
            if (file.status === 'obsolete') {
                this.handleError(Error('Obsolete campaign save'), this.strings.get('TXT_OBSOLETE_SAVEGAME'));
                return;
            }
            if (file.header.kind === 'skirmish') throw Error('Expected campaign save');
            const { gameId, timestamp, entry, dataDigest } = file.header;
            if (file.header.kind === 'start') {
                startMission(this.controller, { ...entry, gameId, timestamp });
                return;
            }
            const body = await file.readBody();
            if (!body) throw Error('Missing campaign snapshot');
            const { snapshot, ui } = body;
            // AC-27 injects a broken edge after decoding so restore exercises its cleanup path.
            if (fault === 'invalid-reference') {
                (snapshot.objects[snapshot.objects.length - 1].fields ??= {}).broken = ['ref', snapshot.objects.length];
            }
            await this.controller.goToScreenBlocking(ScreenType.Game, {
                campaignSave: { gameId, timestamp, entry, dataDigest, speed: ui.speed, snapshot, ui },
            });
        } catch (error) {
            this.handleError(error, this.strings.get('TXT_ERROR_LOADING_GAME'));
        }
    }

    private missionName(game: any) {
        const scenario = game.gameOpts.campaign.scenario;
        const info = readMissionInfo(Engine.getIni(Engine.getFileNameVariant('mission.ini')), scenario);
        const key = [info?.uiName, info?.message].find(k => k && this.strings.has(k));
        return (key ? this.strings.get(key) : scenario).slice(0, 80);
    }

    private async saveStart(game: any, loaded: boolean) {
        const input = {
            gameId: game.id, timestamp: game.startTimestamp,
            entry: { ...game.gameOpts.campaign, speed: game.gameOpts.gameSpeed },
            name: this.missionName(game), engineVersion: this.engineVersion,
            dataDigest: this.saveDigest ?? '00000000',
        };
        await tryAutoSave(campaignStorage, input, loaded);
    }

    private saveMenuOptions(game: any, queue: ActionQueue) {
        // The menu exists before game.start creates the bots.
        return {
            mission: game.gameOpts.campaign ? this.missionName(game) :
                (game.gameOpts.mapTitle || game.gameOpts.mapName || 'Skirmish').slice(0, 80),
            enabled: () => this.canSaveGame(game),
            get replayOnly() { return !canSnapshot(game); },
            capture: async (name: string) => {
                if (canSnapshot(game)) return this.snapshotFile(game, queue, name);
                this.pauseForCapture(game, queue);
                const save = this.replayAtTick(game.currentTick);
                save.name = Replay.sanitizeFileName('[SAVE] ' + name);
                await this.replayManager.saveReplay(save, true);
            },
        };
    }

    private canSaveGame(game: any) {
        return canSave(game.localResult ?? game.resultFlagTick, this.gameEndHandled, !!this.chronoEffect?.isActive(), !!this.gameAnimationLoop);
    }

    private pauseForCapture(game: any, queue: ActionQueue) {
        if (!this.canSaveGame(game)) throw Error('Cannot save game');
        pauseForSave(game, queue, () => this.gameTurnMgr.doGameTurn(0));
        // The last turn can start a chrono effect or decide the match.
        if (!this.canSaveGame(game)) throw Error('Cannot save game');
    }

    private replayAtTick(tick: number) {
        if (!this.replay) throw Error('Missing replay');
        const save = new Replay();
        save.copyHistory(this.replay);
        save.engineVersion = this.replay.engineVersion;
        save.modHash = this.replay.modHash;
        save.name = this.replay.name;
        save.timestamp = Date.now();
        save.finish(tick);
        return save;
    }

    private async snapshotFile(game: any, queue: ActionQueue, name: string) {
        if (!this.saveDigest || !this.saveCamera || !this.missionTimer) throw Error('Missing save data');
        const speed = this.pausedAtSpeed ?? game.speed.value;
        this.pauseForCapture(game, queue);
        const snapshot = encode(game);
        const ui = capture(this.missionTimer, this.saveCamera, this.activeWorldScene.cameraZoom,
            this.sidebarModel, this.inputLock, speed);
        const header = {
            gameId: game.id, timestamp: game.startTimestamp, name, savedAt: Date.now(),
            tick: snapshot.tick, engineVersion: this.engineVersion, stateVersion: STATE_VERSION,
            dataDigest: this.saveDigest,
        };
        if (game.gameOpts.campaign) {
            const entry = { ...game.gameOpts.campaign, speed: game.gameOpts.gameSpeed };
            return writeSave({ ...header, kind: 'snapshot', entry }, { snapshot, ui });
        }
        const replay = this.replayAtTick(snapshot.tick).serialize();
        return writeSave({ ...header, kind: 'skirmish', gameOpts: game.gameOpts }, { snapshot, ui, replay });
    }
    // Retail Flag_To_Win 0x4FC9E0 prints TXT_VICTORIOUS and plays
    // EVA_YouAreVictorious when it flags the result (c:213709-213714); in a
    // campaign TXT_SCENARIO_WON and EVA_MissionAccomplished (c:213719-213724,
    // gameResultPresentation). The match goes on (SPEC-END-22). A second flag is retail Flag_To_Lose
    // 0x4FCBD0 for a winner defeated during the savour (c:213761-213812): the
    // old popup goes and the Defeat popup with EVA_YouHaveLost comes.
    private onResultFlagged(game: any, localPlayer: any, eva: any): void {
        try {
            if (this.gameResult) {
                this.hideGameResult();
            }
            this.showGameResult(game, localPlayer, eva);
        }
        catch (error) {
            console.error('[GameScreen] onResultFlagged failed', error);
        }
    }
    private showGameResult(game: any, localPlayer: any, eva: any): void {
        this.radar?.dispose();
        // Game decides the result at the flag (SPEC-END-23). The popup and EVA
        // follow that result. updateDefeatedPlayers also marks a defeated
        // player an observer, so isObserver alone can hide a network win
        // through an ally, or drop EVA_YouHaveLost. The local player is an
        // observer here only when it has no result.
        const hasResult = game?.localResult !== undefined;
        const isObserver = !hasResult && Boolean(localPlayer?.isObserver);
        // With no flag (the ForceEnd path of onGameEnd) a local player that is
        // not defeated wins.
        const isVictory = hasResult
            ? game.localResult === 'win'
            : !localPlayer?.defeated;
        const result: { isVictory: boolean; isObserver: boolean; popup?: any } = { isVictory, isObserver };
        this.gameResult = result;
        const popupVictory = isVictory && !isObserver;
        // A campaign shows the Sp frames and the mission lines, else the Mp ones (SPEC-HSCN-66).
        const presentation = gameResultPresentation({ isCampaign: Boolean(game?.isCampaign), isVictory, isObserver });
        if (this.jsxRenderer && this.viewport) {
            [result.popup] = this.jsxRenderer.render(jsx(GameResultPopup, {
                type: presentation.frame,
                viewport: this.viewport.value
            }));
        }
        if (result.popup) {
            this.uiScene?.add(result.popup);
            this.disposables.add(() => this.hideGameResult());
            const debugRoot = (window as any).__ra2debug;
            if (debugRoot) {
                debugRoot.resultPopupTick = game?.currentTick;
                debugRoot.resultPopupType = popupVictory ? 'victory' : 'defeat';
            }
        }
        if (presentation.eva) {
            eva?.play?.(presentation.eva);
        }
    }
    private hideGameResult(): void {
        const popup = this.gameResult?.popup;
        if (popup) {
            this.gameResult!.popup = undefined;
            this.uiScene?.remove(popup);
            popup.destroy?.();
        }
    }
    // Retail HouseClass::Update waits on a 0 savour timer while a sound plays,
    // at most 120 ticks of the system timer (c:210205-210265). The rate of
    // that timer was not read; 2000 ms assumes 60 ticks per second.
    // Eva.isPlaying is retail IsPlaying 0x7529E0: it runs the voice service and counts the
    // lines still waiting, so this loop also starts a queued line once its gap has passed.
    private async waitForEva(eva: any, maxMs: number): Promise<void> {
        const start = performance.now();
        while (eva?.isPlaying?.() && performance.now() - start < maxMs) {
            await sleep(50);
        }
    }
    private async onGameEnd(game: any, localPlayer: any, eva: any, replay: any): Promise<void> {
        this.chatTypingHandler?.endTyping();
        if (this.gameEndHandled) {
            return;
        }
        this.gameEndHandled = true;
        this.radar?.dispose();

        try {
            // Fallback: onEnd fired with no onResultFlagged first. The map trigger
            // action ForceEnd does this: ForceEndExecutor.ts:4 gets the Game as its
            // context and calls end() directly. The EVA line queued here starts
            // inside waitForEva below (Eva.isPlaying runs the voice service), so the
            // popup stays for the line, at most 2000 ms. ceiling: retail's timing
            // for ForceEnd was not read.
            if (!this.gameResult) {
                this.showGameResult(game, localPlayer, eva);
            }
            const { isVictory, isObserver } = this.gameResult!;

            console.log('[GameScreen] onGameEnd', {
                singlePlayer: this.isSinglePlayer,
                isVictory,
                localPlayer: localPlayer?.name,
                status: game?.status,
                gservConAvailable: Boolean(this.gservCon)
            });

            this.pointer?.setVisible(false);
            this.gameTurnMgr?.setErrorState?.();
            this.gameAnimationLoop?.stop?.();
            if (this.isLanGame) {
                this.lanMatchSession?.leaveRoom();
            }

            if (this.usesServerConnection() && this.gservCon) {
                this.gservCon.onClose.unsubscribe(this.onGservClose);
                this.gservCon.close();
            }

            if (replay) {
                replay.finish(game?.currentTick ?? 0);
                this.saveReplay(replay);
            }

            if (this.usesServerConnection() && game) {
                this.sendGameRes(game, {
                    disconnect: false,
                    desync: false,
                    quit: false,
                    finished: !game.alliances.getHostilePlayers().length
                });
            }

            // A player who resigned (Observe) was logged when it resigned.
            if (!isObserver && !localPlayer?.resigned && game) {
                this.logGame(game, isVictory);
            }

            await this.waitForEva(eva, 2000);
            // Retail stops the clock in the win routine 0x685670, after the savour delay and the EVA line.
            this.missionTimer?.stop();

            this.hideGameResult();

            if (this.missionBasic && localPlayer) {
                const home = new MainMenuRoute(MainMenuScreenType.Home, undefined);
                const open = (route: MainMenuRoute) => this.controller.goToScreen(ScreenType.MainMenuRoot, { route });
                // Continue can run after the score route has disposed this screen.
                const player = this.moviePlayer;
                const movies = this.movies;
                if (await finishCampaign(game.gameOpts, isVictory, this.missionBasic,
                    () => nextScenario(Engine.getIni(Engine.getFileNameVariant('mapsel.ini')), SideType[localPlayer.country.side],
                        game.gameOpts.campaign.scenario),
                    id => game.triggers.getGlobalVariable(id), {
                        play: async name => {
                            if (movies?.hasMovie(name)) await player?.play(name);
                        },
                        score: onContinue => open(new MainMenuRoute(MainMenuScreenType.MissionScore, {
                            score: missionScore(this.ranking!, game.gameOpts.campaign.difficulty,
                                this.missionTimer!.elapsed(), game.getAllPlayers()),
                            side: localPlayer.country.side, onContinue, allowLoad: true,
                        })),
                        askReplay: () => this.askReplay(),
                        menu: () => open(home),
                        start: entry => startMission(this.controller, entry),
                    })) return;
            }

            const route = localPlayer
                ? new MainMenuRoute(MainMenuScreenType.Score, {
                    game,
                    localPlayer,
                    singlePlayer: this.isSinglePlayer,
                    tournament: this.isTournament,
                    returnTo: this.returnTo ?? new MainMenuRoute(MainMenuScreenType.Home, undefined)
                })
                : new MainMenuRoute(MainMenuScreenType.Home, undefined);

            this.controller?.goToScreen(ScreenType.MainMenuRoot, { route });
        }
        catch (error) {
            console.error('[GameScreen] onGameEnd failed', error);
            this.hideGameResult();
            this.controller?.goToScreen(ScreenType.MainMenuRoot, {
                route: new MainMenuRoute(MainMenuScreenType.Home, undefined)
            });
        }
    }
    private askReplay(): Promise<boolean> {
        // The world still listens here. A scripted input lock would eat the clicks on the
        // answers, and the menu key would mute the sound that the next mission starts with.
        this.playerUi?.worldInteraction?.setEnabled(false);
        this.pointer.unlock();
        this.pointer.setVisible(true);
        this.uiAnimationLoop.start();
        return this.messageBoxApi.confirm(this.strings.get('TXT_TO_REPLAY'),
            this.strings.get('TXT_YES'), this.strings.get('TXT_NO'));
    }
    private logGame(game: any, won: boolean): void {
        (window as any).gtag?.('event', 'game_finish', {
            singlePlayer: Number(this.isSinglePlayer),
            numPlayers: game.gameOpts.humanPlayers.filter((p: any) => p.countryId !== OBS_COUNTRY_ID).length +
                game.gameOpts.aiPlayers.filter((p: any) => !!p).length,
            won: Number(won),
            tournament: Number(this.isTournament),
            duration: game.currentTime
        });
    }
    private handleGservConError(error: any): void {
        if (error instanceof OperationCanceledError) {
            return;
        }
        let errorMessage = this.strings.get('WOL:MatchBadParameters');
        if (error instanceof IrcConnection.SocketError) {
            return;
        }
        if (error instanceof IrcConnection.ConnectError) {
            errorMessage = this.strings.get('TS:ConnectFailed');
        }
        this.handleError(error, errorMessage);
    }
    private handleMapLoadError(error: any, mapName: string): void {
        if (error instanceof OperationCanceledError || error instanceof IrcConnection.SocketError) {
            return;
        }
        let errorMessage = this.strings.get('TXT_MAP_ERROR');
        const message = typeof error === 'string' ? error : error.message;
        if (message?.match(/memory|allocation/i)) {
            errorMessage = this.strings.get('TS:GameInitOom');
        }
        this.handleError(error, errorMessage);
    }
    private handleGameLoadError(error: any, params: any, gameOpts: any): void {
        if (error instanceof OperationCanceledError || error instanceof IrcConnection.SocketError) {
            return;
        }
        let errorMessage = this.strings.get('TS:GameInitError');
        const message = typeof error === 'string' ? error : error.message;
        if (message?.match(/memory|allocation/i)) {
            errorMessage = this.strings.get('TS:GameInitOom');
        }
        else if (!gameOpts.mapOfficial) {
            errorMessage += '\n\n' + this.strings.get('TS:CustomMapCrash');
        }
        this.handleError(error, errorMessage);
    }
    private handleGameError(error: any, message: string, game: any, debugDataProvider?: () => Promise<any>, isCustomMap?: boolean): void {
        const replay = this.replay;
        if (replay) {
            this.saveReplay(replay);
        }
        this.handleError(error, message, isCustomMap);
        if (error === 'desync_error' && this.usesServerConnection()) {
            this.sendGameRes(game, {
                disconnect: false,
                desync: true,
                quit: false,
                finished: false
            });
        }
    }
    private sendDebugInfo(error: any, { gameId, replay, map, official }: {
        gameId?: string;
        replay?: any;
        map?: any;
        official?: boolean;
    } = {}, debugDataProvider?: () => Promise<any>): void {
        console.error('Game error:', error, { gameId, official });
    }
    private sendGameRes(game: any, result: any): void {
        console.log('Game result:', { game: game.id, result });
    }
    private getGameResClientInfo(result: any): any {
        return {
            clientVers: this.engineVersion,
            avgFps: 0,
            avgRtt: this.avgPing.calculate() ?? 0,
            outOfSync: result.desync,
            gameSku: this.wolService.getConfig().getClientSku(),
            accountName: this.playerName,
            suddenDisconnect: result.disconnect,
            quit: result.quit,
            finished: result.finished,
            pingsRecv: 0,
            pingsSent: 0
        };
    }
}
