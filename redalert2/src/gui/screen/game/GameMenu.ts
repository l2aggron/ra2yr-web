import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { GameMenuController } from '@/gui/screen/game/gameMenu/GameMenuController';
import type { MessageBoxApi } from '@/gui/component/MessageBoxApi';
import type { Pointer } from '@/gui/Pointer';
import { needsOsCursor, ScreenType } from '@/gui/screen/game/gameMenu/ScreenType';
import { EventDispatcher } from '@/util/event';
import { replayEntry } from '@/game/campaign/CampaignOutcome';
import type { MissionEntry } from '@/game/gameopts/CampaignGameOpts';
import { MainMenuRoute } from '../mainMenu/MainMenuRoute';
import { MainMenuScreenType } from '../ScreenType';

export function quitRoute(singlePlayer: boolean, observer: boolean, returnTo?: MainMenuRoute, entry?: MissionEntry) {
    if (!singlePlayer) return { kind: 'score', playTermination: !observer } as const;
    if (entry) return { kind: 'restart', entry, playTermination: false } as const;
    const route = returnTo ?? new MainMenuRoute(MainMenuScreenType.Home, undefined);
    return { kind: 'menu', route, playTermination: !observer } as const;
}

export class GameMenu {
    onSpeedChange?: (position: number) => void;
    saveOptions?: import('./gameMenu/SaveScreen').SaveOptions;
    loadSlot?: (loaded: import('@/gui/save/SaveActions').LoadedGame) => void;
    private showSaves(saving: boolean) {
        this.controller?.pushScreen(ScreenType.Saves, {
            save: saving ? this.saveOptions : undefined, load: this.loadSlot,
            inGame: true, back: () => this.controller?.popScreen(),
        });
    }
    private _onOpen = new EventDispatcher<GameMenu, void>();
    private _onRestart = new EventDispatcher<GameMenu, MissionEntry>();
    private _onQuit = new EventDispatcher<GameMenu, void>();
    private _onObserve = new EventDispatcher<GameMenu, void>();
    private _onCancel = new EventDispatcher<GameMenu, void>();
    private _onToggleAlliance = new EventDispatcher<GameMenu, any>();
    private _onSendMessage = new EventDispatcher<GameMenu, any>();
    private disposables = new CompositeDisposable();
    private controller?: GameMenuController;
    get onOpen() {
        return this._onOpen.asEvent();
    }
    get onRestart() {
        return this._onRestart.asEvent();
    }
    get onQuit() {
        return this._onQuit.asEvent();
    }
    get onObserve() {
        return this._onObserve.asEvent();
    }
    get onCancel() {
        return this._onCancel.asEvent();
    }
    get onToggleAlliance() {
        return this._onToggleAlliance.asEvent();
    }
    get onSendMessage() {
        return this._onSendMessage.asEvent();
    }
    constructor(private screens: Map<number, any>, private game: any, private localPlayer: any, private chatHistory: any, private gservCon?: any, private isSinglePlayer: boolean = false, private isTournament: boolean = false) { }
    bindPointer(pointer: Pointer, boxes: MessageBoxApi): void {
        const controller = this.controller!;
        let released = false;
        const restore = () => {
            released = false;
            pointer.lock();
        };
        const update = (screen: number | undefined) => {
            if (controller.isClosing || screen === undefined) return;
            if (needsOsCursor(screen) || boxes.isOpen()) {
                if (pointer.getPointerLock().isActive()) released = true;
                pointer.unlock();
            } else if (released) {
                // After Esc the browser requires a gesture, so wait for Resume.
                restore();
            }
        };
        const boxChanged = () => update(controller.getCurrentScreenType());
        controller.beforePush = update;
        controller.onScreenChange.subscribe(update);
        boxes.onChange.subscribe(boxChanged);
        this.disposables.add(() => boxes.onChange.unsubscribe(boxChanged));
        this.onCancel.subscribe(restore);
        this.onObserve.subscribe(restore);
    }
    init(hud: any): void {
        const controller = this.controller = new GameMenuController(hud);
        for (const [screenType, screen] of this.screens) {
            screen.setController?.(controller);
            controller.addScreen(screenType, screen);
        }
        this.disposables.add(controller, () => (this.controller = undefined));
        this.bindHudEvents(hud);
    }
    /** A movie is playing or the game is being left: the menu stays shut. */
    blocked?: () => boolean;
    open(): void {
        if (this.blocked?.() || !this.controller)
            return;
        this._onOpen.dispatch(this);
        const opts = this.game.gameOpts;
        this.controller.goToScreen(ScreenType.Home, {
            gameSpeed: this.isSinglePlayer && this.campaign && this.onSpeedChange ? {
                get value() { return opts.gameSpeed; },
                onChange: this.onSpeedChange,
            } : undefined,
            observeAllowed: !(this.isTournament ||
                this.isSinglePlayer ||
                this.localPlayer === undefined ||
                this.localPlayer.isObserver ||
                this.localPlayer.defeated),
            onRestart: this.isSinglePlayer && this.campaign ? () => {
                this.controller!.close();
                this._onRestart.dispatch(this, replayEntry(this.campaign, this.game.gameOpts.gameSpeed));
            } : undefined,
            onQuit: async () => {
                this.controller!.close();
                this._onQuit.dispatch(this);
            },
            onObserve: () => {
                this.controller!.close();
                this._onObserve.dispatch(this);
            },
            onCancel: () => {
                this.controller!.close();
                this._onCancel.dispatch(this);
            },
            canSave: this.saveOptions?.enabled,
            onLoad: this.loadSlot ? () => this.showSaves(false) : undefined,
            onSave: this.saveOptions ? () => this.showSaves(true) : undefined,
        });
    }
    close(): void {
        if (!this.controller)
            return;
        if (this.controller.getCurrentScreen()) {
            this.controller.close();
            this._onCancel.dispatch(this);
        }
    }
    private get campaign() {
        // ReplayScreen shares this menu but has no local player.
        return this.localPlayer && !this.localPlayer.isObserver ? this.game.gameOpts?.campaign : undefined;
    }
    openBriefing(): void {
        if (this.blocked?.() || !this.controller || !this.campaign) return;
        this._onOpen.dispatch(this);
        this.controller.goToScreen(ScreenType.Briefing, {
            scenario: this.campaign.scenario,
            onCancel: () => this.close(),
        });
    }
    openDiplo(): void {
        if (this.blocked?.() || !this.controller || this.campaign)
            return;
        this._onOpen.dispatch(this);
        this.controller.goToScreen(ScreenType.Diplo, {
            game: this.game,
            localPlayer: this.localPlayer,
            isSinglePlayer: this.isSinglePlayer,
            chatHistory: this.chatHistory,
            gservCon: this.gservCon,
            onToggleAlliance: (player: any, enabled: boolean) => {
                this._onToggleAlliance.dispatch(player, enabled);
            },
            onSendMessage: (message: any) => this._onSendMessage.dispatch(this, message),
            onCancel: () => {
                this.controller!.close();
                this._onCancel.dispatch(this);
            }
        });
    }
    openConnectionInfo(combatants: any, gservCon: any, chatNetHandler: any): void {
        if (!this.controller)
            return;
        this._onOpen.dispatch(this);
        this.controller.goToScreen(ScreenType.ConnectionInfo, {
            players: combatants,
            localPlayer: this.localPlayer,
            chatHistory: this.chatHistory,
            chatNetHandler: chatNetHandler,
            gservCon: gservCon,
            onQuit: async () => {
                this.controller!.close();
                this._onQuit.dispatch(this);
            }
        });
    }
    /** Closes the connection-info dialog when it is the screen on top; anything else stays open. */
    closeConnectionInfo(): void {
        if (!this.controller)
            return;
        if (this.controller.getCurrentScreenType() === ScreenType.ConnectionInfo) {
            this.controller.close();
            this._onCancel.dispatch(this);
        }
    }
    handleHudChange(hud: any): void {
        if (!this.controller)
            return;
        this.controller.setHud(hud);
        this.bindHudEvents(hud);
        this.controller.rerenderCurrentScreen();
    }
    getCurrentScreen(): any {
        return this.controller?.getCurrentScreen();
    }
    dispose(): void {
        this.disposables.dispose();
    }
    private bindHudEvents(hud: any): void {
        hud.onOptButtonClick.subscribe(() => this.open());
        hud.onDiploButtonClick.subscribe(() => this.campaign ? this.openBriefing() : this.openDiplo());
    }
}
