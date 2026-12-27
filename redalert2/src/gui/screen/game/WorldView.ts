import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { WorldViewportHelper } from '@/engine/util/WorldViewportHelper';
import { MapTileIntersectHelper } from '@/engine/util/MapTileIntersectHelper';
import { WorldSound } from '@/engine/sound/WorldSound';
import { Engine } from '@/engine/Engine';
import { MapPanningHelper } from '@/engine/util/MapPanningHelper';
import { IsoCoords } from '@/engine/IsoCoords';
import { ImageFinder } from '@/engine/ImageFinder';
import { MapRenderable } from '@/engine/renderable/entity/map/MapRenderable';
import { GasCloudRenderable } from '@/engine/renderable/entity/GasCloudRenderable';
import { RenderableFactory } from '@/engine/renderable/entity/RenderableFactory';
import { RenderableManager } from '@/engine/RenderableManager';
import { ChronoFxHandler } from '@/engine/renderable/fx/handler/ChronoFxHandler';
import { Lighting } from '@/engine/Lighting';
import { LightingDirector } from '@/engine/gfx/lighting/LightingDirector';
import { WarheadDetonateFxHandler } from '@/engine/renderable/fx/handler/WarheadDetonateFxHandler';
import { DiskLaserFxHandler } from '@/engine/renderable/fx/handler/DiskLaserFxHandler';
import { SuperWeaponFxHandler } from '@/engine/renderable/fx/handler/SuperWeaponFxHandler';
import { CrateFxHandler } from '@/engine/renderable/fx/handler/CrateFxHandler';
import { BeaconFxHandler } from '@/engine/renderable/fx/handler/BeaconFxHandler';
import { ParasiteSparkFxHandler } from '@/engine/renderable/fx/handler/ParasiteSparkFxHandler';
import { TriggerActionFxHandler } from '@/engine/renderable/fx/handler/TriggerActionFxHandler';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { MindControlOverloadSparkFxHandler } from '@/engine/renderable/fx/handler/MindControlOverloadSparkFxHandler';
import { VxlBuilderFactory } from '@/engine/renderable/builder/VxlBuilderFactory';
export class WorldView {
    private disposables = new CompositeDisposable();
    private worldScene?: WorldScene;
    private worldSound?: WorldSound;
    private mapRenderable?: MapRenderable;
    private renderableManager?: RenderableManager;
    constructor(private hudDimensions: {
        width: number;
        height: number;
    }, private game: any, private sound: any, private renderer: any, private runtimeVars: any, private minimap: any, private strings: any, private generalOptions: any, private vxlGeometryPool: any, private buildingImageDataCache: any) { }
    init(localPlayer: any, viewport: any, theater: any): any {
        const mapScreenBounds = this.computeMapScreenBounds(this.game.map.mapBounds.getLocalSize());
        const worldViewport = this.computeWorldViewport(viewport, mapScreenBounds);
        try {
            console.log('[WorldView.init]', {
                hud: this.hudDimensions,
                viewport,
                mapScreenBounds,
                worldViewport
            });
        }
        catch { }
        const worldScene = WorldScene.factory(worldViewport, this.runtimeVars.freeCamera, this.generalOptions.graphics.shadows);
        this.disposables.add(worldScene);
        this.worldScene = worldScene;
        // Zooming out must never show past the map edges: the lower bound is the
        // zoom at which the viewport exactly fits the map on its larger axis.
        const minZoom = Math.max(worldViewport.width / Math.max(1, mapScreenBounds.width - 1), worldViewport.height / Math.max(1, mapScreenBounds.height - 1));
        worldScene.cameraZoom.reset();
        worldScene.cameraZoom.setMinZoom(minZoom);
        const zoomListener = () => {
            this.updatePanLimits(this.game.map, worldScene.cameraPan, worldScene.viewport);
            worldScene.cameraPan.setPan(worldScene.cameraPan.getPan());
        };
        worldScene.cameraZoom.onChange.subscribe(zoomListener);
        this.disposables.add(() => worldScene.cameraZoom.onChange.unsubscribe(zoomListener));
        this.updatePanLimits(this.game.map, worldScene.cameraPan, worldViewport);
        const viewPlayer = (!localPlayer || localPlayer.isObserver)
            ? this.game.getCombatants()[0]
            : localPlayer;
        const startPos = this.game.map.getStartViewLocation(viewPlayer);
        const panningHelper = new MapPanningHelper(this.game.map);
        if (startPos) {
            worldScene.cameraPan.setPan(panningHelper.computeCameraPanFromTile(startPos.x, startPos.y));
        }
        else {
            console.warn('[WorldView.init] no start location and no HomeCell waypoint; the view keeps its pan', { player: viewPlayer?.name });
        }
        const fullSize = this.game.map.mapBounds.getFullSize();
        const lightFocus = IsoCoords.screenTileToWorld(fullSize.width / 2, fullSize.height / 2);
        worldScene.setLightFocusPoint(lightFocus.x, lightFocus.y);
        const viewportHelper = new WorldViewportHelper(worldScene);
        const tileIntersectHelper = new MapTileIntersectHelper(this.game.map, worldScene);
        const playerShroud = localPlayer ? this.game.mapShroudTrait.getPlayerShroud(localPlayer) : undefined;
        const worldSound = new WorldSound(this.sound, localPlayer, playerShroud, viewportHelper, tileIntersectHelper, this.game.getWorld(), worldScene as any, this.renderer);
        worldSound.init();
        this.disposables.add(worldSound, () => (this.worldSound = undefined));
        this.worldSound = worldSound;
        const lighting = new Lighting(this.game.mapLightingTrait);
        this.disposables.add(lighting);
        worldScene.applyLighting(lighting);
        // Lamp buildings (visible GALITE and the InvisibleInGame IN*LAMP/
        // NEGLAMP family) light nearby cells: linear falloff over
        // LightVisibility leptons (256 per cell), tint and intensity summed
        // onto the map lighting. Same formula as the retail-validated CNCMaps
        // renderer. Seeded before MapRenderable so the tile layer bakes the
        // pools of light; a lamp's light dies with its building, like retail's
        // LightSource.
        const lampLights = new Map<any, Array<{ tile: any; light: any }>>();
        const isLamp = (obj: any) => obj.isBuilding?.() &&
            obj.rules?.lightVisibility &&
            Math.abs(obj.rules.lightIntensity ?? 0) >= 0.001;
        const addLampLights = (obj: any) => {
            const objRules: any = obj.rules;
            const radius = objRules.lightVisibility / 256;
            const maxDelta = Math.ceil(radius);
            const center = obj.tile;
            const entries: Array<{ tile: any; light: any }> = [];
            for (let dx = -maxDelta; dx <= maxDelta; dx++) {
                for (let dy = -maxDelta; dy <= maxDelta; dy++) {
                    const tile = this.game.map.tiles.getByMapCoords(center.rx + dx, center.ry + dy);
                    if (!tile) {
                        continue;
                    }
                    const distance = Math.sqrt(dx * dx + dy * dy);
                    if (distance >= radius) {
                        continue;
                    }
                    const effect = (objRules.lightVisibility - 256 * distance) / objRules.lightVisibility;
                    const light = {
                        red: effect * objRules.lightRedTint,
                        green: effect * objRules.lightGreenTint,
                        blue: effect * objRules.lightBlueTint,
                        intensity: effect * objRules.lightIntensity,
                    };
                    lighting.addTileLight(tile as any, light);
                    entries.push({ tile, light });
                }
            }
            lampLights.set(obj, entries);
            return entries;
        };
        for (const obj of this.game.getWorld().getAllObjects()) {
            if (isLamp(obj)) {
                addLampLights(obj);
            }
        }
        const onLampSpawned = (obj: any) => {
            if (isLamp(obj) && !lampLights.has(obj)) {
                const entries = addLampLights(obj);
                lighting.forceUpdate(entries.map((entry) => entry.tile));
            }
        };
        const onLampRemoved = (obj: any) => {
            const entries = lampLights.get(obj);
            if (entries) {
                lampLights.delete(obj);
                for (const { tile, light } of entries) {
                    lighting.removeTileLight(tile, light);
                }
                lighting.forceUpdate(entries.map((entry) => entry.tile));
            }
        };
        this.game.getWorld().onObjectSpawned.subscribe(onLampSpawned);
        this.game.getWorld().onObjectRemoved.subscribe(onLampRemoved);
        this.disposables.add(() => {
            this.game.getWorld().onObjectSpawned.unsubscribe(onLampSpawned);
            this.game.getWorld().onObjectRemoved.unsubscribe(onLampRemoved);
        });
        const lightingDirector = new LightingDirector(lighting, this.renderer, this.game.speed);
        lightingDirector.init();
        this.disposables.add(lightingDirector);
        const images = Engine.getImages();
        const voxels = Engine.getVoxels();
        const voxelAnims = Engine.getVoxelAnims();
        const palettes = Engine.getPalettes();
        const imageFinder = new ImageFinder(images as any, theater);
        const mapRenderable = new MapRenderable(this.game.map, playerShroud, this.game.mapRadiationTrait, lighting, theater, this.game.rules, this.game.art, imageFinder, worldScene.camera, this.runtimeVars.debugWireframes, this.game.speed, worldSound, true);
        (worldScene as any).add(mapRenderable as any);
        try {
            console.log('[WorldView.init] MapRenderable added');
        }
        catch { }
        const debugRoot = ((window as any).__ra2debug ??= {});
        debugRoot.worldView = this;
        debugRoot.worldScene = worldScene;
        debugRoot.mapRenderable = mapRenderable;
        debugRoot.game = this.game;
        debugRoot.theater = theater;
        this.disposables.add(mapRenderable, () => (this.mapRenderable = undefined));
        this.mapRenderable = mapRenderable;
        // Gas particles are not GameObjects, so RenderableManager never sees them: a scene-level renderable polls the system.
        const gasCloudRenderable = new GasCloudRenderable(this.game.gasCloudTrait.system, this.game.map.tiles, imageFinder, theater, worldScene.camera);
        (worldScene as any).add(gasCloudRenderable as any);
        debugRoot.gasCloudRenderable = gasCloudRenderable;
        this.disposables.add(gasCloudRenderable);
        const useInstancing = this.renderer.supportsInstancing?.() ?? false;
        const vxlBuilderFactory = new VxlBuilderFactory(this.vxlGeometryPool, useInstancing, worldScene.camera, Engine.getShadeTable());
        const renderableFactory = new RenderableFactory(localPlayer, this.game.getUnitSelection(), this.game.alliances, this.game.rules, this.game.art, mapRenderable, imageFinder, palettes, voxels, voxelAnims, theater, worldScene.camera, lighting, lightingDirector as any, this.runtimeVars.debugWireframes, this.runtimeVars.debugText, this.game.speed, worldSound, this.strings, this.generalOptions.flyerHelper, this.generalOptions.hiddenObjects, vxlBuilderFactory, this.buildingImageDataCache, true, useInstancing, () => this.game.currentTick, this.game.isCampaign ? this.game.playerList.getAll() : undefined);
        const renderableManager = new RenderableManager(this.game.getWorld(), worldScene, worldScene.camera as any, renderableFactory);
        renderableManager.init();
        this.disposables.add(renderableManager, () => (this.renderableManager = undefined));
        this.renderableManager = renderableManager;
        const chronoFx = new ChronoFxHandler(this.game, renderableManager as any);
        chronoFx.init();
        this.disposables.add(chronoFx);
        const warheadFx = new WarheadDetonateFxHandler(this.game, renderableManager as any);
        warheadFx.init();
        this.disposables.add(warheadFx);
        const superWeaponFxHandler = new SuperWeaponFxHandler(this.game, renderableManager as any, lightingDirector as any);
        superWeaponFxHandler.init();
        debugRoot.ionBlasts = () => Array.from(superWeaponFxHandler.ionBlasts, fx => {
            const mesh = fx.get3DObject();
            const point = mesh.getWorldPosition(mesh.position.clone()).project(worldScene.camera);
            const view = worldScene.viewport;
            return {
                n: fx.n, mesh,
                x: view.x + (1 + point.x) * view.width / 2,
                y: view.y + (1 - point.y) * view.height / 2,
                get visible() { return fx.visible; },
                set visible(value: boolean) { fx.visible = value; },
            };
        });
        this.disposables.add(superWeaponFxHandler);
        const crateFxHandler = new CrateFxHandler(this.game, renderableManager as any);
        crateFxHandler.init();
        this.disposables.add(crateFxHandler);
        const beaconFxHandler = new BeaconFxHandler(this.game, localPlayer, renderableManager as any, this.renderer, worldSound);
        beaconFxHandler.init();
        this.disposables.add(beaconFxHandler);
        const parasiteSparkFxHandler = new ParasiteSparkFxHandler(this.game, renderableManager as any);
        parasiteSparkFxHandler.init();
        this.disposables.add(parasiteSparkFxHandler);
        const triggerActionFxHandler = new TriggerActionFxHandler(this.game, renderableManager as any, worldSound, this.sound, localPlayer, this.renderer);
        triggerActionFxHandler.init();
        this.disposables.add(triggerActionFxHandler);
        // Read-only probe for the e2e scenario stop-sounds-at: the action-99 sounds still playing,
        // and the AudioContext state (a suspended context plays nothing, whatever the counts say).
        debugRoot.triggerSounds = () => ({
            audioState: this.sound.getAudioState(),
            ...triggerActionFxHandler.getPlayingCounts(),
            points: triggerActionFxHandler.getPointSounds(),
        });
        // Debug hook for the e2e scenario stop-sounds-at: runs one map trigger action through its
        // real executor, with P2 and P7 = the waypoint, outside any trigger. The hash stays unchanged
        // only for an action that writes no game state; 99 and 116 dispatch view events and nothing else.
        debugRoot.runTriggerAction = (type: number, waypoint: number, p2: number | string = 0) => {
            const trigger = { id: 'e2e-debug', name: 'e2e-debug' };
            new TriggerExecutorFactory()
                .create({ type, triggerId: trigger.id, index: 0, params: [type, p2, 0, 0, 0, 0, waypoint] }, trigger)
                .execute(this.game, [], { house: undefined, eventHouse: undefined }); // no trigger: no house, no event house
        };
        const mindControlOverloadSparkFxHandler = new MindControlOverloadSparkFxHandler(this.game, renderableManager as any);
        mindControlOverloadSparkFxHandler.init();
        this.disposables.add(mindControlOverloadSparkFxHandler);
        const diskLaserFxHandler = new DiskLaserFxHandler(this.game, renderableManager as any, worldScene.camera);
        diskLaserFxHandler.init();
        this.disposables.add(diskLaserFxHandler);
        const handleLightingChange = (lightingData: any) => {
            worldScene.applyLighting(lighting);
            renderableManager.updateLighting();
            mapRenderable.updateLighting(lightingData);
        };
        lighting.onChange.subscribe(handleLightingChange);
        this.disposables.add(() => lighting.onChange.unsubscribe(handleLightingChange));
        this.minimap.initWorld(worldScene);
        const onBoundsResize = () => {
            this.handleMapBoundsOrViewportChange(viewport);
            this.minimap.forceRerender();
        };
        this.game.map.mapBounds.onLocalResize.subscribe(onBoundsResize);
        this.disposables.add(() => this.game.map.mapBounds.onLocalResize.unsubscribe(onBoundsResize));
        return {
            worldScene,
            worldSound,
            renderableManager,
            ovlPalette: theater.ovlPalette,
            superWeaponFxHandler,
            beaconFxHandler
        };
    }
    handleViewportChange(viewport: any): void {
        this.handleMapBoundsOrViewportChange(viewport);
    }
    changeLocalPlayer(player: any): void {
        const shroud = player ? this.game.mapShroudTrait.getPlayerShroud(player) : undefined;
        this.worldSound?.changeLocalPlayer(player, shroud);
        this.mapRenderable?.setShroud(shroud);
    }
    private handleMapBoundsOrViewportChange(viewport: any): void {
        if (!this.worldScene)
            return;
        const mapScreenBounds = this.computeMapScreenBounds(this.game.map.mapBounds.getLocalSize());
        const newViewport = this.computeWorldViewport(viewport, mapScreenBounds);
        this.worldScene.updateViewport(newViewport);
        this.worldScene.cameraZoom.setMinZoom(Math.max(newViewport.width / Math.max(1, mapScreenBounds.width - 1), newViewport.height / Math.max(1, mapScreenBounds.height - 1)));
        // A viewport change is also how a pixel-ratio change reaches the world
        // scene, and the zoom's device grid is derived from that ratio.
        this.worldScene.cameraZoom.refresh();
        this.updatePanLimits(this.game.map, this.worldScene.cameraPan, newViewport);
    }
    private computeWorldViewport(viewport: any, mapScreenBounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    }) {
        const availWidth = Math.max(1, viewport.width - this.hudDimensions.width);
        const availHeight = Math.max(1, viewport.height - this.hudDimensions.height);
        const width = Math.max(1, Math.min(mapScreenBounds.width, availWidth));
        const height = Math.max(1, Math.min(mapScreenBounds.height, availHeight));
        return {
            x: viewport.x,
            y: viewport.y,
            width,
            height,
        };
    }
    private updatePanLimits(map: any, cameraPan: any, worldViewport: any): void {
        const p = new MapPanningHelper(map);
        const mapScreenBounds = this.computeMapScreenBounds(map.mapBounds.getLocalSize());
        // At zoom z the camera sees viewport/z worth of zoom-1 screen pixels.
        const zoom = Math.max(0.1, this.worldScene?.cameraZoom.getZoom() ?? 1);
        const effectiveViewport = {
            ...worldViewport,
            width: worldViewport.width / zoom,
            height: worldViewport.height / zoom,
        };
        cameraPan.setPanLimits(p.computeCameraPanLimits(effectiveViewport, mapScreenBounds));
    }
    private computeMapScreenBounds(localSize: {
        x: number;
        y: number;
        width: number;
        height: number;
    }) {
        const topLeft = IsoCoords.screenTileToScreen(localSize.x, localSize.y);
        const bottomRight = IsoCoords.screenTileToScreen(localSize.x + localSize.width, localSize.y + localSize.height - 1);
        return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
