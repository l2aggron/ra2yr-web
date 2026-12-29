import { BoxedVar } from './util/BoxedVar';
import { EventDispatcher } from './util/event';
import { Routing } from './util/Routing';
import { windowCoversScreen } from './util/fullScreen';
import { Config } from './Config';
import { IniFile } from './data/IniFile';
import { IniSection } from './data/IniSection';
import SplashScreenComponent from './gui/component/SplashScreen';
import type { ComponentProps } from 'react';
import { Strings } from './data/Strings';
import { archiveStrings, mergeGameStrings, parseGameStrings } from "./engine/gameRes/gameStrings";
import { MissingFilesError } from "./engine/gameRes/importError/MissingFilesError";
import { ChecksumError } from "./engine/gameRes/importError/ChecksumError";
import { FileNotFoundError as GameResFileNotFoundError } from "./engine/gameRes/importError/FileNotFoundError";
import { VirtualFile } from './data/vfs/VirtualFile';
import { DataStream } from './data/DataStream';
import { version as appVersion } from './version';
import { MixFile } from './data/MixFile';
import { GameRes } from './engine/gameRes/GameRes';
import { GameResConfig } from './engine/gameRes/GameResConfig';
import { GameResSource } from './engine/gameRes/GameResSource';
import { LocalPrefs, StorageKey } from './LocalPrefs';
import { AUTO_UI_SCALE, exactZoomFor, computeDesktopLayout, DEFAULT_UI_SCALE, deviceGridShift, MIN_DESKTOP_VIEWPORT, normalizeViewportDimension, PixelScaleMode, rootTransform, stepUiScale, type Viewport, type ViewportRect } from './gui/Viewport';
import { Gui } from './Gui';
import { BasicErrorBoxApi } from './gui/component/BasicErrorBoxApi';
import { Engine } from './engine/Engine';
import { decideEdition } from './engine/EditionChoice';
import { chooseEdition } from './gui/component/EditionChooser';
import { resolveEdition } from './engine/EngineType';
import { ResourceLoader } from './engine/ResourceLoader';
import { ImageContext } from './gui/component/ImageContext';
import { ConsoleVars } from './ConsoleVars';
import { GeneralOptions } from './gui/screen/options/GeneralOptions';
import { FullScreen } from './gui/FullScreen';
import { browserFileSystemAccess } from './engine/gameRes/browserFileSystemAccess';
import type { TestToolRuntimeContext } from './tools/TestToolSupport';
import { attachPerformanceOptions, installPerformanceDebugApi } from './performance/PerformanceRuntime';
import { inGameViewportActive, mapViewportActive } from './gui/inGameViewport';

const optionalDevModuleImporters: Record<string, () => Promise<any>> = {
    './tools/VxlTester': () => import('./tools/VxlTester'),
    './tools/LobbyFormTester': () => import('./tools/LobbyFormTester'),
    './tools/SoundTester': () => import('./tools/SoundTester'),
    './tools/BuildingTester': () => import('./tools/BuildingTester'),
    './tools/InfantryTester': () => import('./tools/InfantryTester'),
    './tools/AircraftTester': () => import('./tools/AircraftTester'),
    './tools/VehicleTester': () => import('./tools/VehicleTester'),
    './tools/TestToolSupport': () => import('./tools/TestToolSupport'),
    './tools/ShpTester': () => import('./tools/ShpTester'),
    './tools/WorldSceneTester': () => import('./tools/WorldSceneTester'),
    './tools/UnitMovementTester': () => import('./tools/UnitMovementTester'),
    './tools/PerformanceTester': () => import('./tools/PerformanceTester'),
    './tools/LiveInteractionTester': () => import('./tools/LiveInteractionTester'),
    './tools/SceneSandboxTester': () => import('./tools/SceneSandboxTester'),
};

export type SplashScreenUpdateCallback = (props: ComponentProps<typeof SplashScreenComponent> | null) => void;
class MockConsoleVars extends ConsoleVars {
    constructor() {
        super();
        console.log('MockConsoleVars initialized');
    }
}
class MockDevToolsApi {
    static registerCommand(name: string, cmd: Function) { console.log(`MockDevToolsApi: registerCommand ${name}`); }
    static registerVar(name: string, bv: BoxedVar<any>) { console.log(`MockDevToolsApi: registerVar ${name}`); }
    static listCommands(): string[] { return []; }
    static listVars(): string[] { return []; }
}
const mockSentry = {
    captureException: (e: any) => console.error("Sentry Mock: captureException", e),
    configureScope: (cb: Function) => cb({ setTag: () => { }, setExtra: () => { } }),
};
class ViewportAdapter implements Viewport {
    constructor(private boxedVar: BoxedVar<ViewportRect>) { }
    get value(): ViewportRect {
        return this.boxedVar.value;
    }
    getValue(): ViewportRect {
        return this.boxedVar.value;
    }
    rootElement?: HTMLElement;
}
export class Application {
    private static readonly MOBILE_BASE_VIEWPORT = { width: 800, height: 600 };
    // In-game the HUD scales fine below the menus' 600px design height, so a
    // smaller logical resolution buys a much larger (more readable) UI on phones.
    private static readonly MOBILE_GAME_VIEWPORT = { width: 800, height: 480 };
    private async importOptionalDevModule<T = any>(path: string): Promise<T> {
        const importer = optionalDevModuleImporters[path];
        if (!importer) {
            throw new Error(`Unknown optional dev module: ${path}`);
        }
        return importer();
    }
    private formatString(template: string, ...args: any[]): string {
        if (!args || args.length === 0)
            return template;
        let result = template;
        for (let i = 0; i < args.length; i++) {
            const placeholder = new RegExp(`%s|%d`, 'i');
            result = result.replace(placeholder, String(args[i]));
        }
        return result;
    }
    public viewport: BoxedVar<ViewportRect>;
    private viewportAdapter: ViewportAdapter;
    public config!: Config;
    private strings!: Strings;
    private needsArchiveStrings = false;
    private localeLabels: Record<string, string> = {};
    private readonly hadGameBeforeSeed: boolean;
    private localPrefs: LocalPrefs;
    private rootEl: HTMLElement | null = null;
    private runtimeVars: MockConsoleVars;
    private fullScreen: FullScreen;
    private generalOptions: GeneralOptions;
    public routing: Routing;
    private sentry: typeof mockSentry | undefined = mockSentry;
    private currentLocale: string = 'en-US';
    private fsAccessLib: any;
    private gameResConfig: GameResConfig | undefined;
    private cdnResourceLoader: any;
    private gpuTier: any;
    private splashScreenUpdateCallback?: SplashScreenUpdateCallback;
    private gui?: Gui;
    private preferredViewportSize?: {
        width: number;
        height: number;
    } | null;
    private hasLoadedGeneralOptionsFromStorage: boolean = false;
    private readonly handleViewportEnvironmentChange = () => this.updateViewportSize();
    private readonly handlePreferredResolutionChange = (resolution?: {
        width: number;
        height: number;
    }) => this.setPreferredViewportSize(resolution);
    private readonly handlePixelScaleChange = () => this.updateViewportSize();
    /**
     * Ctrl+wheel: the HUD-size knob.
     *
     * In Scaled this is the browser's page zoom and is left alone. In Native the
     * logical viewport is the window in DEVICE pixels, which page zoom leaves
     * invariant (measured: page zoom 1.25 moved devicePixelRatio 1.5 -> 1.875
     * and innerWidth 1186 -> 949, product unchanged), so the browser's zoom does
     * nothing at all and the game steps its own UI scale instead. Capture phase
     * and non-passive: the event must be cancelled before the canvas listeners
     * see it, or the same notch would also zoom the camera.
     */
    private readonly handleZoomWheel = (event: WheelEvent) => {
        if (!event.ctrlKey || !event.deltaY || !this.ownsZoomGesture()) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        const { uiScale, fillMenu } = this.generalOptions.graphics;
        if (!mapViewportActive.value) {
            // The menu has two sizes, so a notch picks one of them.
            fillMenu.value = event.deltaY < 0;
            return;
        }
        const current = uiScale.value === AUTO_UI_SCALE ? this.viewport.value.hudScale ?? 1 : uiScale.value;
        uiScale.value = stepUiScale(current, event.deltaY < 0 ? 1 : -1);
    };
    /**
     * Ctrl+0 -- back to one device pixel per texel, exactly as retail draws.
     * Capture phase, like the wheel: the in-game key bindings stop keydown
     * propagation on `document`, so a bubble-phase listener on `window` never
     * saw it (measured: the reset did nothing while the game screen was up).
     */
    private readonly handleZoomKey = (event: KeyboardEvent) => {
        if (!(event.ctrlKey || event.metaKey) || event.key !== '0' || !this.ownsZoomGesture()) {
            return;
        }
        event.preventDefault();
        const graphics = this.generalOptions.graphics;
        if (!mapViewportActive.value) {
            graphics.fillMenu.value = false;
            return;
        }
        graphics.uiScale.value = graphics.mapScale.value = DEFAULT_UI_SCALE;
    };
    private readonly handleUiScaleChange = () => {
        this.localPrefs.setItem(StorageKey.Options, this.generalOptions.serialize());
        this.updateViewportSize();
    };
    private readonly handleForceResolutionChange = (value?: string) => {
        if (!value?.match(/^\d+x\d+$/)) {
            return;
        }
        const [width, height] = value.split('x').map(Number);
        this.setPreferredViewportSize({ width, height });
    };
    constructor(splashScreenUpdateCallback?: SplashScreenUpdateCallback) {
        this.viewport = new BoxedVar({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
        this.viewportAdapter = new ViewportAdapter(this.viewport);
        this.routing = new Routing();
        this.splashScreenUpdateCallback = splashScreenUpdateCallback;
        this.localPrefs = LocalPrefs.browser();
        this.hadGameBeforeSeed = this.localPrefs.getItem(StorageKey.GameRes) !== undefined;
        this.runtimeVars = new MockConsoleVars();
        this.generalOptions = new GeneralOptions();
        this.loadGeneralOptions();
        this.bindPerformanceRuntimeVars();
        this.fullScreen = new FullScreen(document);
        inGameViewportActive.onChange.subscribe(() => {
            if (this.isMobileLayout()) this.updateViewportSize();
        });
        mapViewportActive.onChange.subscribe(() => {
            if (!this.isMobileLayout()) this.updateViewportSize();
        });
        this.updateViewportSize();
        console.log('Application constructor finished.');
    }
    public getVersion(): string {
        return appVersion;
    }
    private async loadConfig(): Promise<void> {
        console.log('[Application] Attempting to load config.ini...');
        try {
            const response = await fetch('/config.ini');
            if (!response.ok) {
                throw new Error(`Failed to fetch config.ini: ${response.status} ${response.statusText}`);
            }
            const iniString = await response.text();
            const iniFileInstance = new IniFile().fromString(iniString, { keepEmpty: true });
            this.config = new Config();
            this.config.load(iniFileInstance);
            console.log('[Application] config.ini loaded and parsed successfully.');
            console.log('[Application] Config object dump:', this.config);
            console.log('[Application] Verification: Default Locale from config:', this.config.defaultLocale);
            console.log('[Application] Verification: Viewport Width from config:', this.config.viewport.width);
            console.log('[Application] Verification: Dev Mode from config:', this.config.devMode);
            console.log('[Application] Verification: Servers URL from config:', this.config.serversUrl);
        }
        catch (error) {
            console.error('[Application] Failed to parse config:', error);
            console.error('[Application] Config parsing failed. Using minimal defaults.');
            this.config = new Config();
            console.error("Failed to load application configuration (config.ini). Using minimal defaults. Some features may not work.");
        }
    }
    private async loadTranslations(): Promise<void> {
        const currentConfig = this.config;
        if (!currentConfig) {
            console.error("[Application] Config not loaded before loadTranslations. Skipping.");
            this.strings = new Strings();
            this.currentLocale = 'en-US';
            return;
        }
        // config.ini names the table of its own edition; the other edition takes the standard name.
        const csfFileValue = Engine.getActiveEngine() === resolveEdition('', currentConfig.engine)
            ? currentConfig.getGeneralData().get('csfFile') : undefined;
        const csfFileName = (Array.isArray(csfFileValue) ? csfFileValue[0] : csfFileValue) || Engine.getFileNameVariant('general.csf');
        console.log(`[Application] Attempting to load CSF file: ${csfFileName}`);
        try {
            const csfResponse = await fetch(`/${csfFileName}`);
            if (!csfResponse.ok) {
                throw new Error(`Failed to fetch CSF file ${csfFileName}: ${csfResponse.status} ${csfResponse.statusText}`);
            }
            const arrayBuffer = await csfResponse.arrayBuffer();
            const dataStream = new DataStream(arrayBuffer, 0, DataStream.LITTLE_ENDIAN);
            dataStream.dynamicSize = false;
            const virtualFile = new VirtualFile(dataStream, csfFileName);
            const csfFileInstance = parseGameStrings(virtualFile);
            this.strings = new Strings(csfFileInstance);
            this.currentLocale = csfFileInstance.getIsoLocale() || currentConfig.defaultLocale;
            console.log(`[Application] CSF file "${csfFileName}" loaded. Detected/Set Locale: ${this.currentLocale}. Loaded ${Object.keys(this.strings.getKeys()).length} keys from CSF.`);
        }
        catch (error) {
            console.error(`[Application] Failed to load or parse CSF file "${csfFileName}":`, error);
            this.needsArchiveStrings = true;
            this.strings = new Strings();
            this.currentLocale = currentConfig.defaultLocale;
        }
        await this.loadLocaleLabels();
        mergeGameStrings(this.strings, undefined, this.localeLabels);
    }
    private async loadLocaleLabels() {
        const jsonLocaleFile = `res/locale/${this.currentLocale}.json?v=${this.getVersion()}`;
        console.log(`[Application] Attempting to load JSON locale file: ${jsonLocaleFile}`);
        try {
            const jsonResponse = await fetch(`/${jsonLocaleFile}`);
            if (!jsonResponse.ok) {
                throw new Error(`Failed to fetch JSON locale ${jsonLocaleFile}: ${jsonResponse.status} ${jsonResponse.statusText}`);
            }
            const jsonData = await jsonResponse.json();
            if (jsonData) {
                this.localeLabels = jsonData;
                console.log(`[Application] JSON locale file "${jsonLocaleFile}" loaded and merged. Total keys now: ${Object.keys(this.strings.getKeys()).length}.`);
            }
            else {
                console.warn(`[Application] JSON locale file "${jsonLocaleFile}" parsed to null or undefined data.`);
            }
        }
        catch (error) {
            console.error(`[Application] Failed to load or parse JSON locale file "${jsonLocaleFile}":`, error);
            console.warn(`[Application] Continuing without strings from ${jsonLocaleFile}.`);
        }
        console.log('[Application] Translations loading finished. Final locale: ', this.currentLocale);
        console.log('[Application] Sample string GUI:OKAY ->', this.strings.get('GUI:OKAY'));
        console.log('[Application] Sample string GUI:Cancel ->', this.strings.get('GUI:Cancel'));
        console.log('[Application] Sample string GUI:LoadingEx ->', this.strings.get('GUI:LoadingEx'));
        console.log('[Application] First 20 keys in Strings:', this.strings.getKeys().slice(0, 20));
    }
    private checkGlobalLibs(): void {
        console.log('[MVP] Skipping Application.checkGlobalLibs().');
    }
    private async initLogging(): Promise<void> {
        console.log('[MVP] Skipping Application.initLogging().');
    }
    private loadGeneralOptions(): void {
        const optionsData = this.localPrefs.getItem(StorageKey.Options);
        if (optionsData) {
            try {
                this.generalOptions.unserialize(optionsData);
                this.hasLoadedGeneralOptionsFromStorage = true;
                console.log('[Application] Loaded general options from local storage');
            }
            catch (error) {
                console.warn('[Application] Failed to read general options from local storage', error);
            }
        }
    }
    private initializePreferredViewportSize(): void {
        if (!this.hasLoadedGeneralOptionsFromStorage && this.generalOptions.graphics.resolution.value === undefined) {
            const defaultViewportSize = {
                width: this.config?.viewport?.width ?? 1024,
                height: this.config?.viewport?.height ?? 768,
            };
            this.generalOptions.graphics.resolution.value = defaultViewportSize;
            this.preferredViewportSize = defaultViewportSize;
            console.log('[Application] Initialized preferred viewport size from config defaults', defaultViewportSize);
            return;
        }
        this.preferredViewportSize = this.generalOptions.graphics.resolution.value
            ? { ...this.generalOptions.graphics.resolution.value }
            : null;
        console.log('[Application] Initialized preferred viewport size from options', this.preferredViewportSize);
    }
    private bindPerformanceRuntimeVars(): void {
        const performanceOptions = this.generalOptions.performance;
        this.runtimeVars.perfRaycastHelperReuse = performanceOptions.raycastHelperReuse;
        this.runtimeVars.perfEntityIntersectTraversal = performanceOptions.entityIntersectTraversal;
        this.runtimeVars.perfMapTileHitTest = performanceOptions.mapTileHitTest;
        this.runtimeVars.perfWorldViewportCache = performanceOptions.worldViewportCache;
        this.runtimeVars.perfWorldSoundLoopCache = performanceOptions.worldSoundLoopCache;
        this.runtimeVars.perfTelemetry = performanceOptions.telemetry;
        attachPerformanceOptions(performanceOptions);
        const debugRoot = ((window as any).__ra2debug ??= {});
        debugRoot.generalOptions = this.generalOptions;
        debugRoot.runtimeVars = this.runtimeVars;
        installPerformanceDebugApi(debugRoot);
    }
    private setPreferredViewportSize(resolution?: {
        width: number;
        height: number;
    }): void {
        this.preferredViewportSize = resolution ? { ...resolution } : null;
        console.log('[Application] setPreferredViewportSize', this.preferredViewportSize ?? 'fit-window');
        this.updateViewportSize(this.fullScreen.isFullScreen());
    }
    private getRequestedResolution(): { width: number; height: number; } | undefined {
        if (this.preferredViewportSize === undefined) {
            return this.generalOptions.graphics.resolution.value;
        }
        return this.preferredViewportSize ?? undefined;
    }
    private isMobileLayout(): boolean {
        return !!window.matchMedia?.('(pointer: coarse)')?.matches;
    }
    private getAvailableDisplaySize(): { width: number; height: number; } {
        const viewport = window.visualViewport;
        let width = Math.floor(viewport?.width ?? window.innerWidth ?? document.documentElement.clientWidth ?? Application.MOBILE_BASE_VIEWPORT.width);
        let height = Math.floor(viewport?.height ?? window.innerHeight ?? document.documentElement.clientHeight ?? Application.MOBILE_BASE_VIEWPORT.height);
        // The root element is centred inside <body>, whose safe-area padding
        // shrinks the box it actually gets. Scaling to the full visual viewport
        // therefore made the root taller than its container and, because the
        // transform is about the centre, the overflow split evenly and clipped
        // both ends — measured on iPad: 12.4px cut off the top of the menus with
        // a matching dead strip below. Fit to the content box instead.
        const bodyStyle = document.body && window.getComputedStyle?.(document.body);
        if (bodyStyle) {
            const pad = (value: string) => {
                const n = Number.parseFloat(value);
                return Number.isFinite(n) ? n : 0;
            };
            width -= pad(bodyStyle.paddingLeft) + pad(bodyStyle.paddingRight);
            height -= pad(bodyStyle.paddingTop) + pad(bodyStyle.paddingBottom);
        }
        return {
            width: Math.max(1, Math.floor(width)),
            height: Math.max(1, Math.floor(height)),
        };
    }
    private computeMobileViewportSize(isFullScreen: boolean, availableSize: {
        width: number;
        height: number;
    }): {
        width: number;
        height: number;
    } {
        const mobileBase = inGameViewportActive.value
            ? Application.MOBILE_GAME_VIEWPORT
            : Application.MOBILE_BASE_VIEWPORT;
        if (!isFullScreen) {
            return {
                width: normalizeViewportDimension(mobileBase.width, mobileBase.width),
                height: normalizeViewportDimension(mobileBase.height, mobileBase.height),
            };
        }
        // Aspect-fill from the design base: one axis pinned to the base (so UI
        // elements have a consistent physical size), the other extended to match
        // the screen's aspect ratio. The display scale may exceed 1 (upscale) —
        // essential on tablets, where the raw resolution would otherwise render
        // the 800px-design UI tiny.
        const availableAspect = availableSize.width / availableSize.height;
        const mobileAspect = mobileBase.width / mobileBase.height;
        let width: number;
        let height: number;
        if (availableAspect > mobileAspect) {
            height = mobileBase.height;
            width = Math.round(height * availableAspect);
        } else {
            width = mobileBase.width;
            height = Math.round(width / availableAspect);
        }
        return {
            width: normalizeViewportDimension(width, mobileBase.width),
            height: normalizeViewportDimension(height, mobileBase.height),
        };
    }
    /**
     * The fixed resolution the desktop layout should aim for, or undefined to
     * fit the window. Only Scaled mode consults it — see computeDesktopLayout.
     */
    private getDesktopRequestedResolution(): { width: number; height: number; } | undefined {
        if (this.preferredViewportSize === null) {
            return undefined;
        }
        const requestedResolution = this.getRequestedResolution();
        return {
            width: requestedResolution?.width ?? this.config?.viewport?.width ?? 1024,
            height: requestedResolution?.height ?? this.config?.viewport?.height ?? 768,
        };
    }
    private getDevicePixelRatio(): number {
        return (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
    }
    /**
     * Whether the app, rather than the browser, owns Ctrl+wheel. Only the
     * desktop Native layout: the touch layout is designed against a fixed base,
     * and in Scaled the browser's page zoom still does the job it always did.
     */
    private ownsZoomGesture(): boolean {
        return !this.isMobileLayout() && this.generalOptions.graphics.pixelScale.value === PixelScaleMode.Native;
    }
    private computeViewportLayout(isFullScreen: boolean): ViewportRect {
        const availableSize = this.getAvailableDisplaySize();
        const mobileLayout = this.isMobileLayout();
        const devicePixelRatio = this.getDevicePixelRatio();
        const sizes = this.generalOptions.graphics.sizes(mobileLayout, mapViewportActive.value);
        let hudScale = sizes.hudScale;
        let logicalSize: { width: number; height: number; };
        let scale: number;
        let pixelRatio: number;
        if (mobileLayout) {
            // The touch layout is designed against a fixed base and may upscale
            // (tablets); native pixels are a desktop-only mode.
            logicalSize = this.computeMobileViewportSize(isFullScreen, availableSize);
            scale = Math.min(availableSize.width / logicalSize.width, availableSize.height / logicalSize.height);
            pixelRatio = scale * devicePixelRatio;
        }
        else {
            const layout = computeDesktopLayout(availableSize, devicePixelRatio, this.generalOptions.graphics.pixelScale.value, isFullScreen ? undefined : this.getDesktopRequestedResolution(), isFullScreen ? { width: 2, height: 2 } : MIN_DESKTOP_VIEWPORT, sizes.hudScale, sizes.fillMenu);
            hudScale = layout.hudScale;
            logicalSize = { width: layout.width, height: layout.height };
            scale = layout.scale;
            pixelRatio = layout.pixelRatio;
        }
        return {
            x: 0,
            y: 0,
            width: logicalSize.width,
            height: logicalSize.height,
            displayWidth: Math.max(1, Math.round(logicalSize.width * scale)),
            displayHeight: Math.max(1, Math.round(logicalSize.height * scale)),
            scale,
            pixelRatio,
            hudScale,
            mapScale: sizes.mapScale,
            fillMenu: sizes.fillMenu,
            exactZoom: !sizes.fillMenu && exactZoomFor(mobileLayout, this.generalOptions.graphics.pixelScale.value),
            isMobileLayout: mobileLayout,
            isPortrait: availableSize.height > availableSize.width,
        };
    }
    private applyRootLayout(viewport: ViewportRect): void {
        if (!this.rootEl) {
            return;
        }
        this.rootEl.style.width = `${viewport.width}px`;
        this.rootEl.style.height = `${viewport.height}px`;
        this.rootEl.style.transformOrigin = 'center center';
        // Measure the painted edge with the scale alone, then move it onto the
        // nearest whole device pixel: `<body>` flex-centres the root inside a
        // layout viewport Chrome reports as fractional at a fractional display
        // scale, which left the whole root layer composited off the device grid.
        this.rootEl.style.transform = rootTransform(viewport.scale, { dx: 0, dy: 0 });
        const shift = deviceGridShift(this.rootEl.getBoundingClientRect(), this.getDevicePixelRatio());
        this.rootEl.style.transform = rootTransform(viewport.scale, shift);
        this.rootEl.style.willChange = 'transform';
        this.rootEl.dataset.mobileLayout = String(Boolean(viewport.isMobileLayout));
        this.rootEl.dataset.orientation = viewport.isPortrait ? 'portrait' : 'landscape';
        this.rootEl.dataset.compactLayout = String(viewport.height <= 640 || viewport.width <= 800);
    }
    private isNativeFullScreen(): boolean {
        // F11 sets no document.fullscreenElement, so the window size is the
        // only signal; the tolerance absorbs fractional-DPI rounding.
        return windowCoversScreen({ width: window.innerWidth ?? 0, height: window.innerHeight ?? 0 }, { width: screen.width, height: screen.height });
    }
    private updateViewportSize(isFullScreen: boolean = this.fullScreen.isFullScreen() || this.isNativeFullScreen()): void {
        const nextViewport = this.computeViewportLayout(isFullScreen);
        // Apply the DOM layout (size + scale transform) BEFORE announcing the
        // change: viewport subscribers (Gui) re-measure the canvas rect for
        // input mapping, and measuring against the old transform leaves every
        // pointer/touch position mapped through a stale scale.
        this.applyRootLayout(nextViewport);
        const previous = this.viewport.value;
        if ((Object.keys(nextViewport) as (keyof ViewportRect)[]).every(key => previous[key] === nextViewport[key])) {
            return;
        }
        this.viewport.value = nextViewport;
        console.log('[Application] updateViewportSize', {
            viewport: `${nextViewport.width}x${nextViewport.height}`,
            display: `${nextViewport.displayWidth}x${nextViewport.displayHeight}`,
            scale: nextViewport.scale,
            pixelRatio: nextViewport.pixelRatio,
            uiScale: this.generalOptions.graphics.uiScale.value,
            fullScreen: isFullScreen,
            mobileLayout: nextViewport.isMobileLayout,
            portrait: nextViewport.isPortrait,
        });
    }
    private onFullScreenChange(isFullScreen: boolean): void {
        console.log(`[Application] onFullScreenChange: ${isFullScreen}`);
        this.updateViewportSize(isFullScreen);
    }
    private async loadGpuBenchmarkData(): Promise<any> {
        console.log('[MVP] Skipping Application.loadGpuBenchmarkData()');
        return { tier: 1, type: 'MOCK_GPU' };
    }
    public async main(): Promise<void> {
        console.log('Application.main() called');
        this.rootEl = document.getElementById("ra2web-root");
        if (!this.rootEl) {
            console.error("CRITICAL: Missing root element #ra2web-root in HTML.");
            const errorMsg = "CRITICAL: Missing root element #ra2web-root for the application.";
            if (document.body) {
                document.body.innerHTML = `<h1>Error</h1><p>${errorMsg}</p>`;
            }
            else {
                alert(errorMsg);
            }
            return;
        }
        this.viewportAdapter.rootElement = this.rootEl;
        this.applyRootLayout(this.viewport.value);
        if (this.splashScreenUpdateCallback) {
            this.splashScreenUpdateCallback({
                width: this.viewport.value.width,
                height: this.viewport.value.height,
                parentElement: this.rootEl,
                loadingText: 'Initializing...'
            });
        }
        try {
            await this.loadConfig();
            const query = window.location.search;
            const edition = new URLSearchParams(query).get("edition");
            if (edition !== null && edition !== "yr" && edition !== "ra2") {
                console.warn(`Unknown edition "${edition}", ignoring parameter`);
            }
            const decision = decideEdition(query, this.localPrefs.getItem(StorageKey.Edition),
                this.hadGameBeforeSeed, this.config.engine);
            if (!decision.edition) this.splashScreenUpdateCallback?.(null);
            const chosen = decision.edition ?? await chooseEdition();
            if (decision.save) this.localPrefs.setItem(StorageKey.Edition, chosen);
            Engine.setActiveEngine(resolveEdition('', chosen));
            this.initializePreferredViewportSize();
            this.updateViewportSize();
        }
        catch (e) {
            console.error("CRITICAL: Application.loadConfig() failed. See previous errors.", e);
            if (this.rootEl)
                this.rootEl.innerHTML = "<h1>Error</h1><p>Failed to load critical application configuration. Please check console.</p>";
            return;
        }
        const locale = this.config.defaultLocale;
        if (this.splashScreenUpdateCallback) {
            this.splashScreenUpdateCallback({
                width: this.viewport.value.width,
                height: this.viewport.value.height,
                parentElement: this.rootEl,
                loadingText: 'Loading translations...'
            });
        }
        try {
            await this.loadTranslations();
        }
        catch (e) {
            console.error(`Missing translation ${locale}.`, e);
            return;
        }
        if (this.splashScreenUpdateCallback) {
            this.splashScreenUpdateCallback({
                width: this.viewport.value.width,
                height: this.viewport.value.height,
                parentElement: this.rootEl,
                loadingText: this.strings.get("gui:loadingex"),
                copyrightText: this.strings.get("txt_copyright") + "\n" + this.strings.get("gui:wwbrand"),
                disclaimerText: this.strings.get("ts:disclaimer")
            });
        }
        try {
            this.checkGlobalLibs();
        }
        catch (e: any) {
            console.error("Global library check failed:", e);
            const errorMsg = this.strings.get("TS:DownloadFailed");
            const errorBox = new BasicErrorBoxApi(this.viewport, this.strings, this.rootEl!);
            await errorBox.show(errorMsg, true);
            return;
        }
        this.runtimeVars = new MockConsoleVars();
        this.bindPerformanceRuntimeVars();
        MockDevToolsApi.registerVar("freecamera", this.runtimeVars.freeCamera);
        await this.initLogging();
        this.fullScreen.init();
        this.fullScreen.onChange.subscribe((isFS: boolean) => {
            this.onFullScreenChange(isFS);
        });
        this.runtimeVars.forceResolution.onChange.subscribe(this.handleForceResolutionChange);
        if (typeof window !== 'undefined') {
            window.addEventListener('resize', this.handleViewportEnvironmentChange);
            window.addEventListener('orientationchange', this.handleViewportEnvironmentChange);
            window.visualViewport?.addEventListener('resize', this.handleViewportEnvironmentChange);
            this.generalOptions.graphics.resolution.onChange.subscribe(this.handlePreferredResolutionChange);
            this.generalOptions.graphics.pixelScale.onChange.subscribe(this.handlePixelScaleChange);
            this.generalOptions.graphics.uiScale.onChange.subscribe(this.handleUiScaleChange);
            this.generalOptions.graphics.mapScale.onChange.subscribe(this.handleUiScaleChange);
            this.generalOptions.graphics.fillMenu.onChange.subscribe(this.handleUiScaleChange);
            window.addEventListener('wheel', this.handleZoomWheel, { passive: false, capture: true });
            window.addEventListener('keydown', this.handleZoomKey, { capture: true });
            this.updateViewportSize();
        }
        this.loadGpuBenchmarkData()
            .then(gpuData => this.gpuTier = gpuData)
            .catch(e => this.sentry?.captureException(e));
        this.fsAccessLib = browserFileSystemAccess;
        const urlParams = new URLSearchParams(window.location.search);
        const modName = urlParams.get('mod');
        let gameResConfig = this.loadGameResConfig(this.localPrefs);
        try {
            const gameRes = new GameRes(this.getVersion(), modName || undefined, this.fsAccessLib, this.localPrefs, this.strings, this.rootEl, this.createSplashScreenInterface(), this.viewportAdapter, this.config, "res/", this.sentry);
            const { configToPersist, cdnResLoader } = await gameRes.init(
                gameResConfig,
                (error, strings) => this.handleGameResLoadError(error, strings),
                (error, strings) => this.handleGameResImportError(error, strings),
                text => new BasicErrorBoxApi(this.viewport, this.strings, this.rootEl!).show(text),
            );
            if (this.needsArchiveStrings && Engine.vfs) {
                try {
                    const table = archiveStrings(Engine.vfs, Engine.isRedAlert2());
                    const locale = table.getIsoLocale();
                    if (locale && locale !== this.currentLocale) {
                        this.currentLocale = locale;
                        await this.loadLocaleLabels();
                    }
                    mergeGameStrings(this.strings, table, this.localeLabels);
                } catch (error) {
                    console.warn("Could not read game strings", error);
                }
            }
            try {
                const vfsAny: any = (Engine as any).vfs;
                if (vfsAny?.debugListFileOwners) {
                    vfsAny.debugListFileOwners('rules.ini');
                    vfsAny.debugListFileOwners('art.ini');
                    vfsAny.debugListFileOwners('rulescd.ini');
                    vfsAny.debugListFileOwners('artcd.ini');
                }
                try {
                    const rulesFile = (Engine as any).vfs.openFile('rules.ini');
                    const rulesHead = rulesFile.readAsString().split(/\r?\n/).slice(0, 40);
                    console.log('[Diag] rules.ini head (first 40 lines):', rulesHead);
                }
                catch (e) {
                    console.warn('[Diag] Failed to read rules.ini head:', e);
                }
                try {
                    const rulesCdFile = (Engine as any).vfs.openFile('rulescd.ini');
                    const rulesCdHead = rulesCdFile.readAsString().split(/\r?\n/).slice(0, 40);
                    console.log('[Diag] rulescd.ini head (first 40 lines):', rulesCdHead);
                }
                catch (e) {
                    console.warn('[Diag] Failed to read rulescd.ini head:', e);
                }
            }
            catch (e) {
                console.warn('[Diag] VFS ownership diagnostics failed:', e);
            }
            if (configToPersist) {
                if (configToPersist.isCdn()) {
                    this.localPrefs.removeItem(StorageKey.GameRes);
                }
                else if (this.hadGameBeforeSeed || this.localPrefs.getItem(StorageKey.Edition) !== undefined) {
                    // A profile opened only through ?edition= stays unmarked, or the next plain launch would skip the question.
                    this.localPrefs.setItem(StorageKey.GameRes, configToPersist.serialize());
                }
                gameResConfig = configToPersist;
            }
            this.gameResConfig = gameResConfig;
            this.cdnResourceLoader = cdnResLoader;
            ImageContext.cdnBaseUrl = this.gameResConfig?.isCdn()
                ? this.gameResConfig.getCdnBaseUrl()
                : undefined;
            ImageContext.vfs = Engine.vfs;
            try {
                console.log("Engine.iniFiles.has('rules.ini'):", Engine.iniFiles.has("rules.ini"));
                console.log("Engine.iniFiles.has('art.ini'):", Engine.iniFiles.has("art.ini"));
                console.log("[Diag] Engine.iniFiles.has('rulescd.ini'):", Engine.iniFiles.has("rulescd.ini"));
                console.log("[Diag] Engine.iniFiles.has('artcd.ini'):", Engine.iniFiles.has("artcd.ini"));
                Engine.loadRules();
                try {
                    const rulesIniUsed = Engine.getFileNameVariant('rules.ini');
                    const artIniUsed = Engine.getFileNameVariant('art.ini');
                    console.log('[Diag] Using base INIs:', { rulesIniUsed, artIniUsed });
                    const hasAPSplashSection = !!Engine.getIni(artIniUsed).getSection('APSplash') || !!Engine.getIni(rulesIniUsed).getSection('APSplash');
                    console.log('[Diag] APSplash section present in INIs:', hasAPSplashSection);
                    try {
                        const orderedSections: any[] = (Engine.getRules() as any).getOrderedSections?.() ?? [];
                        console.log('[Diag] Merged rules - first sections:', orderedSections.slice(0, 120).map(s => s.name));
                    }
                    catch (e) {
                        console.warn('[Diag] Failed to dump ordered sections from merged rules:', e);
                    }
                    try {
                        const mergedRules: any = Engine.getRules();
                        const warheads = mergedRules?.getSection?.('Warheads');
                        const listed: string[] = [];
                        if (warheads?.entries) {
                            warheads.entries.forEach((v: any) => {
                                if (typeof v === 'string')
                                    listed.push(v);
                                else if (Array.isArray(v))
                                    listed.push(...v);
                            });
                        }
                        console.log('[Diag] Warheads listed (sample):', listed.slice(0, 40), 'total=', listed.length);
                    }
                    catch (e) {
                        console.warn('[Diag] Failed to dump Warheads list from merged rules:', e);
                    }
                    try {
                        const mergedRules: any = Engine.getRules();
                        const ObjectType: any = (Engine as any).ObjectType || (window as any).ra2web?.engine?.type?.ObjectType;
                        const hasCdestSection = !!mergedRules.getSection?.('CDEST');
                        console.log('[Diag] CDEST section exists in merged rules:', hasCdestSection);
                        try {
                            const s = mergedRules.getSection?.('CDEST');
                            if (s?.entries) {
                                const keys: string[] = [];
                                s.entries.forEach((_v: any, k: string) => keys.push(k));
                                console.log('[Diag] CDEST merged keys (sample):', keys.slice(0, 30));
                                console.log('[Diag] CDEST Primary/Secondary/ElitePrimary/EliteSecondary:', s.get?.('Primary'), s.get?.('Secondary'), s.get?.('ElitePrimary'), s.get?.('EliteSecondary'));
                            }
                        }
                        catch (e) {
                            console.warn('[Diag] CDEST merged entries dump failed:', e);
                        }
                        const cdest = mergedRules.getObject?.('CDEST', ObjectType?.Vehicle ?? 2);
                        let weaponName: string | undefined = cdest?.primary || cdest?.elitePrimary || cdest?.secondary || cdest?.eliteSecondary;
                        if (weaponName) {
                            const wpn = mergedRules.getWeapon(weaponName);
                            console.log('[Diag] CDEST weapon mapping:', { weapon: wpn.name, warhead: wpn.warhead });
                            const hasWh = !!mergedRules.getSection?.(wpn.warhead);
                            console.log('[Diag] CDEST warhead section exists in merged rules:', hasWh);
                        }
                        else {
                            console.log('[Diag] CDEST weapon mapping: no primary/secondary found');
                        }
                        try {
                            const cdestSection = mergedRules.getSection?.('CDEST');
                            const spawnsName = cdestSection?.get?.('Spawns');
                            console.log('[Diag] CDEST Spawns:', spawnsName);
                            if (spawnsName) {
                                try {
                                    const spawnedRules = mergedRules.getObject?.(spawnsName, ObjectType?.Aircraft ?? 1);
                                    const spawnedPrimary = spawnedRules?.primary || spawnedRules?.elitePrimary || spawnedRules?.secondary || spawnedRules?.eliteSecondary;
                                    if (spawnedPrimary) {
                                        const spawnedWpn = mergedRules.getWeapon(spawnedPrimary);
                                        console.log('[Diag] Spawned unit primary:', { weapon: spawnedWpn.name, warhead: spawnedWpn.warhead });
                                    }
                                    else {
                                        console.log('[Diag] Spawned unit has no primary/secondary');
                                    }
                                }
                                catch (e) {
                                    console.warn('[Diag] Spawned unit probe failed:', e);
                                }
                            }
                        }
                        catch (e) {
                            console.warn('[Diag] CDEST Spawns probe failed:', e);
                        }
                        try {
                            const aswMerged = mergedRules.getSection?.('ASWLauncher');
                            const aswMergedWh = aswMerged?.get?.('Warhead');
                            console.log('[Diag] ASWLauncher in merged rules: warhead=', aswMergedWh);
                        }
                        catch (e) {
                            console.warn('[Diag] ASWLauncher merged probe failed:', e);
                        }
                        try {
                            const baseAsw = Engine.getIni('rules.ini').getSection('ASWLauncher');
                            const baseAswWh = baseAsw?.get?.('Warhead');
                            console.log('[Diag] ASWLauncher in base rules.ini: warhead=', baseAswWh);
                        }
                        catch (e) {
                            console.warn('[Diag] ASWLauncher base probe failed:', e);
                        }
                        try {
                            const apsInRulesCd = !!Engine.getIni('rulescd.ini').getSection('APSplash');
                            const apsInArtCd = !!Engine.getIni('artcd.ini').getSection('APSplash');
                            console.log('[Diag] APSplash in rulescd.ini:', apsInRulesCd, 'APSplash in artcd.ini:', apsInArtCd);
                        }
                        catch (e) {
                            console.warn('[Diag] APSplash custom INI presence probe failed:', e);
                        }
                        try {
                            const mergedHasAPSplash = !!mergedRules.getSection?.('APSplash');
                            console.log('[Diag] APSplash section exists in merged rules:', mergedHasAPSplash);
                        }
                        catch (e) {
                            console.warn('[Diag] APSplash merged presence check failed:', e);
                        }
                        try {
                            const baseCdest = Engine.getIni('rules.ini').getSection('CDEST');
                            const customCdest = Engine.getIni('rulescd.ini').getSection('CDEST');
                            console.log('[Diag] Base CDEST present:', !!baseCdest, 'Custom CDEST present:', !!customCdest);
                            if (baseCdest) {
                                console.log('[Diag] Base CDEST Primary/Secondary:', baseCdest.get?.('Primary'), baseCdest.get?.('Secondary'));
                            }
                            if (customCdest) {
                                console.log('[Diag] Custom CDEST Primary/Secondary:', customCdest.get?.('Primary'), customCdest.get?.('Secondary'));
                            }
                        }
                        catch (e) {
                            console.warn('[Diag] Base/Custom CDEST probe failed:', e);
                        }
                    }
                    catch (e) {
                        console.warn('[Diag] CDEST mapping diagnostics failed:', e);
                    }
                }
                catch (e) {
                    console.warn('[Diag] INI presence diagnostics failed:', e);
                }
                try {
                    const baseArt = Engine.getIni('art.ini');
                    const customArt = Engine.getIni('artcd.ini');
                    const mergedArt = Engine.getArt();
                    const probe = (name: string) => ({
                        name,
                        base: !!baseArt?.getSection(name),
                        custom: !!customArt?.getSection(name),
                        merged: !!mergedArt?.getSection(name),
                    });
                    console.log('[Diag] Art sections presence:', probe('GI'), probe('CONS'), probe('SEAL'), probe('ENGINEER'), probe('ROCK'));
                }
                catch (e) {
                    console.warn('[Diag] Art presence diagnostics failed:', e);
                }
            }
            catch (err) {
                console.error('[Application] Engine.loadRules() failed:', err);
            }
            if (typeof window.gtag === 'function') {
                window.gtag('event', 'app_init', {
                    res: this.gameResConfig?.source || 'unknown',
                    modName: modName || '<none>'
                });
            }
            this.sentry?.configureScope((scope: any) => {
                scope.setTag('mod', modName || '<none>');
                scope.setExtra('mod', modName || '<none>');
                let modHash: string | number = 'unknown';
                try {
                    modHash = Engine.getModHash();
                }
                catch { }
                scope.setExtra('modHash', modHash);
            });
        }
        catch (e) {
            console.error("Failed to initialize GameRes:", e);
            await this.handleGameResLoadError(e as Error, this.strings, true);
            return;
        }
        this.initRouting();
        if (this.splashScreenUpdateCallback) {
            this.splashScreenUpdateCallback(null);
        }
    }
    private loadGameResConfig(prefs: LocalPrefs): GameResConfig | undefined {
        const serializedConfig = prefs.getItem(StorageKey.GameRes);
        if (serializedConfig) {
            try {
                const config = new GameResConfig(this.config.gameresBaseUrl || "");
                config.unserialize(serializedConfig);
                if (config.isCdn() && !config.getCdnBaseUrl()) {
                    return undefined;
                }
                return config;
            }
            catch (e) {
                console.error("Failed to load GameResConfig from preferences:", e);
            }
        }
        return undefined;
    }
    private createTestToolContext(): TestToolRuntimeContext {
        return {
            cdnResourceLoader: this.cdnResourceLoader,
            mapResourceLoader: new ResourceLoader(this.config.mapsBaseUrl ?? ''),
            rootElement: this.rootEl ?? undefined,
        };
    }
    private initRouting(): void {
        let currentHandler: any = null;
        this.routing.addRoute("*", async () => {
            if (currentHandler && currentHandler.destroy) {
                console.log('[Application] Destroying current handler');
                await currentHandler.destroy();
                currentHandler = null;
            }
        });
        this.routing.addRoute("/", async () => {
            console.log('[Application] Initializing main page');
            this.applyRootLayout(this.viewport.value);
            this.gui = new Gui(this.getVersion(), this.strings, this.config, this.viewport, this.rootEl!, this.cdnResourceLoader, this.gameResConfig, this.runtimeVars, this.generalOptions, this.fullScreen);
            await this.gui.init();
            currentHandler = this;
        });
        this.routing.addRoute("/vxltest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing VxlTester');
            const { VxlTester } = await this.importOptionalDevModule('./tools/VxlTester');
            await VxlTester.main(Engine.vfs, this.runtimeVars, this.createTestToolContext());
            currentHandler = VxlTester;
        });
        this.routing.addRoute("/lobbytest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing LobbyFormTester');
            const { LobbyFormTester } = await this.importOptionalDevModule('./tools/LobbyFormTester');
            await LobbyFormTester.main(this.rootEl!, this.strings, this.createTestToolContext());
            currentHandler = LobbyFormTester;
        });
        this.routing.addRoute("/soundtest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing SoundTester');
            const { SoundTester } = await this.importOptionalDevModule('./tools/SoundTester');
            await SoundTester.main(Engine.vfs, this.rootEl!, this.createTestToolContext());
            currentHandler = SoundTester;
        });
        this.routing.addRoute("/buildtest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing BuildingTester');
            const { BuildingTester } = await this.importOptionalDevModule('./tools/BuildingTester');
            await BuildingTester.main([], this.createTestToolContext());
            currentHandler = BuildingTester;
        });
        this.routing.addRoute("/inftest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing InfantryTester');
            const { InfantryTester } = await this.importOptionalDevModule('./tools/InfantryTester');
            await InfantryTester.main(this.runtimeVars, this.createTestToolContext());
            currentHandler = InfantryTester;
        });
        this.routing.addRoute("/airtest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing AircraftTester');
            const { AircraftTester } = await this.importOptionalDevModule('./tools/AircraftTester');
            await AircraftTester.main(this.runtimeVars, this.createTestToolContext());
            currentHandler = AircraftTester;
        });
        this.routing.addRoute("/vehicletest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing VehicleTester');
            const { VehicleTester } = await this.importOptionalDevModule('./tools/VehicleTester');
            await VehicleTester.main(this.runtimeVars, this.createTestToolContext());
            currentHandler = VehicleTester;
        });
        this.routing.addRoute("/shptest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing ShpTester');
            const { TestToolSupport } = await this.importOptionalDevModule('./tools/TestToolSupport');
            const gameMap = await TestToolSupport.loadMap(this.createTestToolContext().mapResourceLoader!, "mp03t4.map");
            const { ShpTester } = await this.importOptionalDevModule('./tools/ShpTester');
            await ShpTester.main(Engine.vfs, gameMap, this.rootEl!, this.strings, this.createTestToolContext());
            currentHandler = ShpTester;
        });
        this.routing.addRoute("/worldscenetest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing WorldSceneTester');
            const { TestToolSupport } = await this.importOptionalDevModule('./tools/TestToolSupport');
            const gameMap = await TestToolSupport.loadMap(this.createTestToolContext().mapResourceLoader!, "mp03t4.map");
            const { WorldSceneTester } = await this.importOptionalDevModule('./tools/WorldSceneTester');
            await WorldSceneTester.main(Engine.vfs, gameMap, this.rootEl!, this.strings, this.createTestToolContext());
            currentHandler = WorldSceneTester;
        });
        this.routing.addRoute("/unitmovementtest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing UnitMovementTester');
            const { TestToolSupport } = await this.importOptionalDevModule('./tools/TestToolSupport');
            const gameMap = await TestToolSupport.loadMap(this.createTestToolContext().mapResourceLoader!, "mp03t4.map");
            const { UnitMovementTester } = await this.importOptionalDevModule('./tools/UnitMovementTester');
            await UnitMovementTester.main(Engine.vfs, gameMap, this.rootEl!, this.strings, this.createTestToolContext());
            currentHandler = UnitMovementTester;
        });
        this.routing.addRoute("/perftest", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing PerformanceTester');
            const { PerformanceTester } = await this.importOptionalDevModule('./tools/PerformanceTester');
            await PerformanceTester.main(this.rootEl!, this.strings, this.runtimeVars, this.generalOptions, this.createTestToolContext());
            currentHandler = PerformanceTester;
        });
        this.routing.addRoute("/scenesandbox", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing SceneSandboxTester');
            const { TestToolSupport } = await this.importOptionalDevModule('./tools/TestToolSupport');
            const mapCandidates = ["mp18s3.map", "mp03t4.map"];
            let loadedMap: any;
            let loadedMapName = "";
            for (const mapName of mapCandidates) {
                try {
                    loadedMap = await TestToolSupport.loadMap(this.createTestToolContext().mapResourceLoader!, mapName);
                    loadedMapName = mapName;
                    break;
                }
                catch (error) {
                    console.warn(`[Application] Failed to load sandbox map "${mapName}"`, error);
                }
            }
            if (!loadedMap) {
                throw new Error("Failed to load a scene sandbox map.");
            }
            const { SceneSandboxTester } = await this.importOptionalDevModule('./tools/SceneSandboxTester');
            await SceneSandboxTester.main(Engine.vfs, loadedMap, this.rootEl!, this.strings, this.createTestToolContext(), {
                mapName: loadedMapName,
            });
            currentHandler = SceneSandboxTester;
        });
        this.routing.addRoute("/liveinteraction", async () => {
            if (!Engine.vfs) {
                throw new Error("Original game files must be provided.");
            }
            console.log('[Application] Initializing LiveInteractionTester');
            const { TestToolSupport } = await this.importOptionalDevModule('./tools/TestToolSupport');
            const gameMap = await TestToolSupport.loadMap(this.createTestToolContext().mapResourceLoader!, "2_reconcile.map");
            const { LiveInteractionTester } = await this.importOptionalDevModule('./tools/LiveInteractionTester');
            await LiveInteractionTester.main(Engine.vfs, gameMap, this.rootEl!, this.strings, this.createTestToolContext(), {
                generalOptions: this.generalOptions,
                runtimeVars: this.runtimeVars,
            });
            currentHandler = LiveInteractionTester;
        });
        this.routing.init();
    }
    async destroy(): Promise<void> {
        console.log('[Application] Destroying Application');
        if (typeof window !== 'undefined') {
            window.removeEventListener('resize', this.handleViewportEnvironmentChange);
            window.removeEventListener('orientationchange', this.handleViewportEnvironmentChange);
            window.visualViewport?.removeEventListener('resize', this.handleViewportEnvironmentChange);
            window.removeEventListener('wheel', this.handleZoomWheel, { capture: true });
            window.removeEventListener('keydown', this.handleZoomKey, { capture: true });
        }
        this.generalOptions.graphics.resolution.onChange.unsubscribe(this.handlePreferredResolutionChange);
        this.generalOptions.graphics.pixelScale.onChange.unsubscribe(this.handlePixelScaleChange);
        this.generalOptions.graphics.uiScale.onChange.unsubscribe(this.handleUiScaleChange);
        this.generalOptions.graphics.mapScale.onChange.unsubscribe(this.handleUiScaleChange);
        this.generalOptions.graphics.fillMenu.onChange.unsubscribe(this.handleUiScaleChange);
        this.runtimeVars.forceResolution.onChange.unsubscribe(this.handleForceResolutionChange);
        this.fullScreen.dispose();
        if (this.gui) {
            if (this.gui.destroy) {
                await this.gui.destroy();
            }
            this.gui = undefined;
        }
    }
    private createSplashScreenInterface() {
        return {
            setLoadingText: (text: string) => {
                console.log(`[Application] Splash Loading: "${text}"`);
                if (this.splashScreenUpdateCallback) {
                    this.splashScreenUpdateCallback({
                        width: this.viewport.value.width,
                        height: this.viewport.value.height,
                        parentElement: this.rootEl,
                        loadingText: text
                    });
                }
            },
            setBackgroundImage: (url: string) => {
                console.log(`[Application] Splash Background: ${url}`);
                if (this.splashScreenUpdateCallback) {
                    this.splashScreenUpdateCallback({
                        width: this.viewport.value.width,
                        height: this.viewport.value.height,
                        parentElement: this.rootEl,
                        backgroundImage: url
                    });
                }
            },
            setCopyrightText: (text: string) => {
                console.log(`[Application] Splash Copyright: ${text}`);
                if (this.splashScreenUpdateCallback) {
                    this.splashScreenUpdateCallback({
                        width: this.viewport.value.width,
                        height: this.viewport.value.height,
                        parentElement: this.rootEl,
                        copyrightText: text
                    });
                }
            },
            setDisclaimerText: (text: string) => {
                console.log(`[Application] Splash Disclaimer: ${text}`);
                if (this.splashScreenUpdateCallback) {
                    this.splashScreenUpdateCallback({
                        width: this.viewport.value.width,
                        height: this.viewport.value.height,
                        parentElement: this.rootEl,
                        disclaimerText: text
                    });
                }
            },
            destroy: () => {
                console.log('[Application] Splash screen destroyed');
                if (this.splashScreenUpdateCallback) {
                    this.splashScreenUpdateCallback(null);
                }
            },
            element: { style: { display: 'none' } }
        };
    }
    private resourceFileMessage(error: Error, strings: Strings) {
        if (error instanceof MissingFilesError) return strings.get("ts:import_missing_files", error.folder, error.files.join(", "));
        if (error instanceof ChecksumError) return strings.get("ts:import_checksum_mismatch", error.fileName);
        if (error instanceof GameResFileNotFoundError) return strings.get("ts:import_file_not_found", error.fileName);
    }
    private async handleGameResLoadError(error: Error, strings: Strings, fatal: boolean = false): Promise<void> {
        let errorMessage = strings.get("ts:import_load_files_failed");
        const detail = this.resourceFileMessage(error, strings);
        if (detail) errorMessage += "\n\n" + detail;
        else if (error.name === "DownloadError" || error.message?.match(/XHR error|Failed to fetch/i)) {
            errorMessage += "\n\n" + strings.get("ts:downloadfailed");
        }
        else if (error.name === "NoStorageError") {
            errorMessage += "\n\n" + strings.get("ts:import_no_storage");
        }
        else if (error.message?.match(/out of memory|allocation/i)) {
            errorMessage += "\n\n" + strings.get("ts:gameinitoom");
        }
        else if (error.name === "QuotaExceededError" || error.name === "StorageQuotaError") {
            errorMessage += "\n\n" + strings.get("ts:storage_quota_exceeded");
        }
        else if (error.name === "IOError") {
            errorMessage += "\n\n" + strings.get("ts:storage_io_error");
            fatal = true;
        }
        else {
            console.error("Unrecognized GameRes error:", error);
            const wrappedError = new Error(`Game res load failed (${error.message ?? error.name})`);
            (wrappedError as any).cause = error;
            this.sentry?.captureException(wrappedError);
        }
        if (this.gui && this.gui.getRootController()) {
            try {
                const messageBoxApi = this.gui.getMessageBoxApi();
                await messageBoxApi.alert(errorMessage, strings.get("GUI:OK"));
            }
            catch (e) {
                console.error("Failed to show error dialog:", e);
                const errorBox = new BasicErrorBoxApi(this.viewport, strings, this.rootEl!);
                await errorBox.show(errorMessage, fatal);
            }
        }
        else {
            const errorBox = new BasicErrorBoxApi(this.viewport, strings, this.rootEl!);
            await errorBox.show(errorMessage, fatal);
        }
    }
    private async handleGameResImportError(error: Error, strings: Strings): Promise<void> {
        let errorMessage = strings.get("ts:import_failed");
        const detail = this.resourceFileMessage(error, strings);
        if (detail) errorMessage += "\n\n" + detail;
        else if (error.name === "InvalidArchiveError") {
            errorMessage += "\n\n" + strings.get("ts:import_invalid_archive");
        }
        else if (error.name === "ArchiveExtractionError") {
            if ((error as any).cause?.message?.match(/out of memory|allocation/i)) {
                errorMessage += "\n\n" + strings.get("ts:import_out_of_memory");
            }
            else {
                errorMessage += "\n\n" + strings.get("ts:import_archive_extract_failed");
                const wrappedError = new Error(`Game res import failed (${error.message ?? error.name})`);
                (wrappedError as any).cause = error;
                this.sentry?.captureException(wrappedError);
            }
        }
        else if (error.name === "NoWebAssemblyError") {
            errorMessage += "\n\n" + strings.get("ts:import_no_web_assembly");
        }
        else if (error.name === "DownloadError" || error.message?.match(/XHR error|Failed to fetch|CompileError: WebAssembly|SystemJS|NetworkError|Load failed/i)) {
            errorMessage += "\n\n" + strings.get("ts:downloadfailed");
        }
        else if (error.name === "ArchiveDownloadError") {
            const urlField = (error as any).url || '';
            const template = strings.get("ts:import_archive_download_failed");
            const replaced = template.indexOf("%s") >= 0 ?
                template.replace(/%s/g, urlField) :
                template + " " + urlField;
            errorMessage = replaced;
        }
        else if (error.name === "NoStorageError") {
            errorMessage += "\n\n" + strings.get("ts:import_no_storage");
        }
        else if (error.message?.match(/out of memory|allocation/i) || error.name.match(/NS_ERROR_FAILURE|NS_ERROR_OUT_OF_MEMORY/)) {
            errorMessage += "\n\n" + strings.get("ts:import_out_of_memory");
        }
        else if (error.name === "QuotaExceededError" || error.name === "StorageQuotaError") {
            errorMessage += "\n\n" + strings.get("ts:storage_quota_exceeded");
        }
        else if (error.name !== "IOError" && error.name !== "FileNotFoundError" && error.name !== "AbortError") {
            const wrappedError = new Error("Game res import failed " + (error.message ?? error.name));
            (wrappedError as any).cause = error;
            this.sentry?.captureException(wrappedError);
        }
        if (this.gui && this.gui.getRootController()) {
            try {
                const messageBoxApi = this.gui.getMessageBoxApi();
                await messageBoxApi.alert(errorMessage, strings.get("GUI:OK"));
            }
            catch (e) {
                console.error("Failed to show error dialog:", e);
                const errorBox = new BasicErrorBoxApi(this.viewport, strings, this.rootEl!);
                await errorBox.show(errorMessage, false);
            }
        }
        else {
            const errorBox = new BasicErrorBoxApi(this.viewport, strings, this.rootEl!);
            await errorBox.show(errorMessage, false);
        }
    }
}
declare global {
    interface Window {
        gtag?: (...args: any[]) => void;
    }
}
