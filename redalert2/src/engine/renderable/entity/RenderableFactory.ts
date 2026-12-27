import type { Player } from "@/game/Player";
import type { BoxedVar } from "@/util/BoxedVar";
import { DeckNeighbourhood } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import { Building } from "@/engine/renderable/entity/Building";
import { Vehicle } from "@/engine/renderable/entity/Vehicle";
import { Terrain } from "@/engine/renderable/entity/Terrain";
import { Overlay } from "@/engine/renderable/entity/Overlay";
import { Smudge } from "@/engine/renderable/entity/Smudge";
import { initialBuildingAnimType } from "@/engine/renderable/entity/building/AnimationType";
import type { BuildStatus } from "@/game/gameobject/BuildStatus";
import { Infantry } from "@/engine/renderable/entity/Infantry";
import { PipOverlay } from "@/engine/renderable/entity/PipOverlay";
import { Aircraft } from "@/engine/renderable/entity/Aircraft";
import { TransientAnim } from "@/engine/renderable/entity/TransientAnim";
import { Projectile } from "@/engine/renderable/entity/Projectile";
import { ObjectType } from "@/engine/type/ObjectType";
import { HarvesterPlugin } from "@/engine/renderable/entity/plugin/HarvesterPlugin";
import { Anim } from "@/engine/renderable/entity/Anim";
import { MoveSoundFxPlugin } from "@/engine/renderable/entity/plugin/MoveSoundFxPlugin";
import { VehicleDisguisePlugin } from "@/engine/renderable/entity/plugin/VehicleDisguisePlugin";
import { ChronoSparkleFxPlugin } from "@/engine/renderable/entity/plugin/ChronoSparkleFxPlugin";
import { BombClock, TntFxPlugin } from "@/engine/renderable/entity/plugin/TntFxPlugin";
import { DesignatorBeamPlugin } from "@/engine/renderable/entity/plugin/DesignatorBeamPlugin";
import { MindControlLinkPlugin } from "@/engine/renderable/entity/plugin/MindControlLinkPlugin";
import { DrainLinkPlugin } from "@/engine/renderable/entity/plugin/DrainLinkPlugin";
import { MindControlRingPlugin } from "@/engine/renderable/entity/plugin/MindControlRingPlugin";
import { InfantryDisguisePlugin } from "@/engine/renderable/entity/plugin/InfantryDisguisePlugin";
import { PsychicDetectPlugin } from "@/engine/renderable/entity/building/PsychicDetectPlugin";
import { TrailerSmokePlugin } from "@/engine/renderable/entity/plugin/TrailerSmokePlugin";
import { DamageSmokePlugin } from "@/engine/renderable/entity/plugin/DamageSmokePlugin";
import { LocomotorType } from "@/game/type/LocomotorType";
import { ShipWakeTrailPlugin } from "@/engine/renderable/entity/plugin/ShipWakeTrailPlugin";
import { ObjectCloakPlugin } from "@/engine/renderable/entity/plugin/ObjectCloakPlugin";
import { Debris } from "@/engine/renderable/entity/Debris";
import { ShpAggregator } from "@/engine/renderable/builder/ShpAggregator";
interface Position {
    x: number;
    y: number;
}
interface GameEntity {
    art: {
        paletteType: string;
        customPaletteName?: string;
    };
    rules: {
        moveSound?: string;
        damageParticleSystems: any[];
        locomotor: LocomotorType;
    };
    type: string;
    airstrikeTrait?: any;
    mindControllerTrait?: any;
    mindControllableTrait?: any;
    drainTrait?: any;
    magnetizedTrait?: any;
    openToppedTrait?: any;
    transportTrait?: any;
    psychicDetectorTrait?: any;
    harvesterTrait?: any;
    disguiseTrait?: any;
    tntChargeTrait?: any;
    isAircraft(): boolean;
    isProjectile(): boolean;
    isDebris(): boolean;
    isTechno(): boolean;
    isUnit(): boolean;
    isBuilding(): boolean;
    isVehicle(): boolean;
    isInfantry(): boolean;
    isTerrain(): boolean;
    isOverlay(): boolean;
    isSmudge(): boolean;
}
type LocalPlayer = Player | BoxedVar<Player> | undefined;
interface UnitSelection {
    getOrCreateSelectionModel(entity: GameEntity): any;
}
interface Alliances {
}
interface Rules {
    general: {
        paradrop: any;
    };
    audioVisual: {
        chronoSparkle1: any;
        magnaBeamColor: number[];
    };
    combatDamage: {
        ivanIconFlickerRate: number;
        drainAnimationType: string;
        controlledAnimationType: string;
        permaControlledAnimationType: string;
    };
}
interface Art {
    getObject(name: string, type: ObjectType): any;
}
interface MapRenderable {
    terrainLayer?: any;
    getOverlayLayer(obj: any): any;
    smudgeLayer?: any;
    /** The map object the layer is built over (MapRenderable.ts:61). */
    getGameObject?(): any;
    /** The map-wide bridge deck change counter (MapRenderable.getDeckRevision). */
    getDeckRevision?(): { value: number };
}
interface ImageFinder {
}
interface Palettes {
    get(name: string): any;
}
interface Voxels {
}
interface VoxelAnims {
}
interface Theater {
    getPalette(paletteType: string, customPaletteName?: string): any;
    animPalette: any;
    isoPalette: any;
}
interface Camera {
}
interface Lighting {
}
interface LightingDirector {
}
interface DebugWireframes {
}
interface DebugText {
}
interface GameSpeed {
}
interface WorldSound {
}
interface Strings {
}
interface FlyerHelperOpt {
}
interface HiddenObjectsOpt {
}
interface VxlBuilderFactory {
}
interface BuildingImageDataCache {
}
interface Plugin {
}
interface RenderableEntity {
    registerPlugin(plugin: Plugin): void;
}
export class RenderableFactory {
    private localPlayer: LocalPlayer;
    private unitSelection: UnitSelection;
    private alliances: Alliances;
    private rules: Rules;
    private art: Art;
    private mapRenderable: MapRenderable | null;
    private imageFinder: ImageFinder;
    private palettes: Palettes;
    private voxels: Voxels;
    private voxelAnims: VoxelAnims;
    private theater: Theater;
    private camera: Camera;
    private lighting: Lighting;
    private lightingDirector: LightingDirector;
    private debugWireframes: DebugWireframes;
    private debugText: DebugText;
    private gameSpeed: GameSpeed;
    private worldSound: WorldSound | null;
    private strings: Strings;
    private flyerHelperOpt: FlyerHelperOpt;
    private hiddenObjectsOpt: HiddenObjectsOpt;
    private vxlBuilderFactory: VxlBuilderFactory;
    private buildingImageDataCache: BuildingImageDataCache;
    private useSpriteBatching: boolean;
    private useMeshInstancing: boolean;
    private bridgeImageCache: Map<any, any>;
    /** `game.currentTick`. Of the tester tools only UnitMovementTester runs a Game and passes it. */
    private currentTick?: () => number;
    private readonly bombClock: BombClock;
    constructor(localPlayer: LocalPlayer, unitSelection: UnitSelection, alliances: Alliances, rules: Rules, art: Art, mapRenderable: MapRenderable | null, imageFinder: ImageFinder, palettes: Palettes, voxels: Voxels, voxelAnims: VoxelAnims, theater: Theater, camera: Camera, lighting: Lighting, lightingDirector: LightingDirector, debugWireframes: DebugWireframes, debugText: DebugText, gameSpeed: GameSpeed, worldSound: WorldSound | null, strings: Strings, flyerHelperOpt: FlyerHelperOpt, hiddenObjectsOpt: HiddenObjectsOpt, vxlBuilderFactory: VxlBuilderFactory, buildingImageDataCache: BuildingImageDataCache, useSpriteBatching: boolean = false, useMeshInstancing: boolean = false, currentTick?: () => number, campaignHouses?: readonly Player[]) {
        this.localPlayer = localPlayer;
        this.unitSelection = unitSelection;
        this.alliances = alliances;
        this.rules = rules;
        this.art = art;
        this.mapRenderable = mapRenderable;
        this.imageFinder = imageFinder;
        this.palettes = palettes;
        this.voxels = voxels;
        this.voxelAnims = voxelAnims;
        this.theater = theater;
        this.camera = camera;
        this.lighting = lighting;
        this.lightingDirector = lightingDirector;
        this.debugWireframes = debugWireframes;
        this.debugText = debugText;
        this.gameSpeed = gameSpeed;
        this.worldSound = worldSound;
        this.strings = strings;
        this.flyerHelperOpt = flyerHelperOpt;
        this.hiddenObjectsOpt = hiddenObjectsOpt;
        this.vxlBuilderFactory = vxlBuilderFactory;
        this.buildingImageDataCache = buildingImageDataCache;
        this.useSpriteBatching = useSpriteBatching;
        this.useMeshInstancing = useMeshInstancing;
        this.currentTick = currentTick;
        this.bombClock = new BombClock(currentTick, campaignHouses);
        this.bridgeImageCache = new Map();
    }
    createTransientAnim(name: string, callback?: any): TransientAnim {
        const artObject = this.art.getObject(name, ObjectType.Animation);
        return new TransientAnim(name, artObject, { x: 0, y: 0 }, this.imageFinder, this.theater, this.camera, this.debugWireframes, this.gameSpeed, this.useSpriteBatching, callback, this.worldSound);
    }
    createAnim(name: string): Anim {
        const artObject = this.art.getObject(name, ObjectType.Animation);
        return new Anim(name, artObject, { x: 0, y: 0 }, this.imageFinder as any, this.theater, this.camera, this.debugWireframes as any, this.gameSpeed as any, this.useSpriteBatching, undefined, this.worldSound as any);
    }
    /**
     * The map, as the deck lookup a unit renderable needs to decide its render
     * bucket at a bridge seam. MapRenderable is built over the map object
     * itself (WorldView.ts: `new MapRenderable(this.game.map, ...)`), so the
     * factory needs no extra plumbing. The unit testers pass no MapRenderable;
     * there the lookup is absent and the bucket falls back to the onBridge flag,
     * which is all a bridgeless test map can say.
     */
    private deckNeighbourhood?: DeckNeighbourhood;
    private getDeckNeighbourhood(): DeckNeighbourhood | undefined {
        const mapRenderable = this.mapRenderable;
        const map = mapRenderable?.getGameObject?.();
        if (!map?.tiles || !map?.tileOccupation) {
            return undefined;
        }
        // One object per map: the revision reads the MapRenderable's counter.
        this.deckNeighbourhood ??= {
            tiles: map.tiles,
            tileOccupation: map.tileOccupation,
            deckRevision: () => mapRenderable?.getDeckRevision?.().value ?? 0,
        };
        return this.deckNeighbourhood;
    }
    create(entity: GameEntity): RenderableEntity {
        let palette = this.theater.getPalette(entity.art.paletteType, entity.art.customPaletteName);
        const plugins: Plugin[] = [];
        if (entity.isAircraft() ||
            entity.isProjectile() ||
            entity.isDebris()) {
            plugins.push(new TrailerSmokePlugin(entity, this.art, this.theater, this.imageFinder, this.gameSpeed));
        }
        if (entity.isTechno()) {
            palette = palette.clone();
            const selectionModel = this.unitSelection.getOrCreateSelectionModel(entity);
            const pipOverlay = new PipOverlay(this.rules.general.paradrop, this.rules.audioVisual, entity as any, this.localPlayer, this.alliances, selectionModel, this.imageFinder, this.palettes.get("palette.pal"), this.camera as any, this.strings as any, this.flyerHelperOpt as any, this.hiddenObjectsOpt as any, this.debugText as any, (name: string) => this.createAnim(name), this.useSpriteBatching, this.useMeshInstancing);
            if (entity.isUnit()) {
                const moveSound = entity.rules.moveSound;
                if (moveSound && this.worldSound) {
                    plugins.push(new MoveSoundFxPlugin(entity as any, moveSound, this.worldSound));
                }
            }
            plugins.push(new ChronoSparkleFxPlugin(entity, this.rules.audioVisual.chronoSparkle1));
            if (entity.mindControllerTrait || entity.openToppedTrait) {
                plugins.push(new MindControlLinkPlugin(entity, this.unitSelection));
            }
            if (entity.isUnit() && entity.airstrikeTrait) {
                plugins.push(new DesignatorBeamPlugin(entity as any, this.camera as any));
            }
            if (entity.drainTrait) {
                plugins.push(new DrainLinkPlugin(entity, this.rules.combatDamage.drainAnimationType));
            }
            if (entity.mindControllableTrait) {
                plugins.push(new MindControlRingPlugin(entity, this.rules.combatDamage.controlledAnimationType, this.rules.combatDamage.permaControlledAnimationType));
            }
            let renderable: RenderableEntity;
            if (entity.isBuilding()) {
                const animPalette = this.theater.animPalette;
                const isoPalette = this.theater.isoPalette;
                renderable = new Building(entity, selectionModel, this.rules, this.art, this.imageFinder, this.theater, this.voxels, this.voxelAnims, palette, animPalette, isoPalette, this.camera, this.lighting, this.debugWireframes, this.gameSpeed, this.vxlBuilderFactory, this.useSpriteBatching, new ShpAggregator(), this.buildingImageDataCache, pipOverlay, this.worldSound, initialBuildingAnimType((entity as unknown as { buildStatus: BuildStatus }).buildStatus), this.currentTick);
                if (entity.psychicDetectorTrait) {
                    plugins.push(new PsychicDetectPlugin(entity, entity.psychicDetectorTrait, this.localPlayer, this.camera as any));
                }
            }
            else if (entity.isVehicle()) {
                renderable = new Vehicle(entity, this.rules, this.art, this.imageFinder, this.theater, this.voxels, this.voxelAnims, palette, this.camera, this.lighting, this.debugWireframes, this.gameSpeed, selectionModel, this.vxlBuilderFactory, this.useSpriteBatching, pipOverlay, this.worldSound, this.getDeckNeighbourhood());
                if (entity.rules.damageParticleSystems.length) {
                    plugins.push(new DamageSmokePlugin(entity, this.art, this.theater, this.imageFinder, this.gameSpeed));
                }
                if (entity.rules.locomotor === LocomotorType.Ship ||
                    entity.rules.locomotor === LocomotorType.Hover) {
                    plugins.push(new ShipWakeTrailPlugin(entity, this.rules, this.art, this.theater, this.imageFinder, this.gameSpeed, this.currentTick));
                }
                if (entity.harvesterTrait && this.mapRenderable) {
                    plugins.push(new HarvesterPlugin(entity, entity.harvesterTrait));
                }
                if (entity.disguiseTrait) {
                    plugins.push(new VehicleDisguisePlugin(entity, entity.disguiseTrait, this.localPlayer, renderable, this.art, this.imageFinder, this.theater, this.camera, this.lighting, this.useSpriteBatching, this.currentTick));
                }
            }
            else if (entity.isInfantry()) {
                renderable = new Infantry(entity, this.rules, this.art, this.imageFinder, this.theater, palette, this.camera, this.lighting, this.debugWireframes, this.gameSpeed, selectionModel, this.useSpriteBatching, this.useMeshInstancing, pipOverlay, this.worldSound, this.getDeckNeighbourhood());
                if (entity.disguiseTrait) {
                    plugins.push(new InfantryDisguisePlugin(entity, entity.disguiseTrait, this.localPlayer, this.alliances, renderable, this.art, this.gameSpeed));
                }
            }
            else if (entity.isAircraft()) {
                renderable = new Aircraft(entity as any, this.rules as any, this.voxels as any, this.voxelAnims as any, palette, this.lighting as any, this.debugWireframes as any, this.gameSpeed, selectionModel, this.vxlBuilderFactory as any, this.useSpriteBatching, pipOverlay, this.getDeckNeighbourhood()?.tileOccupation);
            }
            else {
                throw new Error("Unhandled game object type " + entity.type);
            }
            if (entity.tntChargeTrait) {
                plugins.push(new TntFxPlugin(entity as any, entity.tntChargeTrait, this.rules.combatDamage.ivanIconFlickerRate, renderable, this.imageFinder, this.art, this.bombClock, this.localPlayer, this.worldSound, (name: string) => this.createAnim(name)));
            }
            plugins.push(new ObjectCloakPlugin(entity, this.localPlayer, this.alliances, renderable));
            plugins.forEach((plugin) => renderable.registerPlugin(plugin));
            return renderable;
        }
        if (entity.isTerrain()) {
            return new Terrain(entity, this.mapRenderable?.terrainLayer, this.imageFinder as any, palette, this.camera, this.lighting, this.debugWireframes, this.gameSpeed, this.useSpriteBatching) as any;
        }
        if (entity.isOverlay()) {
            return new Overlay(entity as any, this.rules as any, this.art, this.imageFinder as any, palette, this.camera, this.lighting as any, this.debugWireframes as any, this.bridgeImageCache, this.mapRenderable?.getOverlayLayer(entity), this.useSpriteBatching) as any;
        }
        if (entity.isProjectile()) {
            const projectile = new Projectile(entity, this.rules, this.imageFinder, this.voxels, this.voxelAnims, this.theater, palette, this.palettes.get("palette.pal"), this.camera, this.gameSpeed, this.lighting, this.lightingDirector, this.vxlBuilderFactory, this.useSpriteBatching, this.useMeshInstancing, this.getDeckNeighbourhood(), this.currentTick, this.mapRenderable?.getGameObject?.());
            plugins.forEach((plugin) => projectile.registerPlugin(plugin));
            return projectile;
        }
        if (entity.isSmudge()) {
            return new Smudge(entity, this.imageFinder as any, palette, this.camera, this.lighting, this.debugWireframes, this.mapRenderable?.smudgeLayer) as any;
        }
        if (entity.isDebris()) {
            const debris = new Debris(entity as any, this.rules as any, this.imageFinder as any, this.voxels as any, this.voxelAnims, palette, this.camera, this.lighting as any, this.gameSpeed, this.vxlBuilderFactory as any, this.useSpriteBatching);
            plugins.forEach((plugin) => debris.registerPlugin(plugin as any));
            return debris;
        }
        throw new Error("Not implemented");
    }
}
