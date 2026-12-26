import { IsoCoords } from "@/engine/IsoCoords";
import { MapPanningHelper } from "@/engine/util/MapPanningHelper";
import { EventType } from "@/game/event/EventType";
import type { Music } from "@/engine/sound/Music";
import type { TriggerThemeEvent, TriggerCameraPanEvent, TriggerSidebarTabEvent } from "@/game/event/TriggerScreenEvents";
import type { WorldInteraction } from "./worldInteraction/WorldInteraction";
import type { SidebarModel } from "./component/hud/viewmodel/SidebarModel";

type Point = { x: number; y: number };
const rates = [0.0015, 0.003, 0.0075, 0.03, 0.06];

export class ScriptedCameraPan {
    private progress = 0;

    constructor(private start: Point, readonly target: Point, private speed: number, private startTick: number) {}

    get finished(): boolean {
        return this.progress === 1;
    }

    // Several simulation ticks can share a render, or several renders a tick.
    step(tick: number): Point {
        this.progress = Math.min(1, (tick - this.startTick) * rates[this.speed]);
        return {
            x: Math.round(this.start.x + (this.target.x - this.start.x) * this.progress),
            y: Math.round(this.start.y + (this.target.y - this.start.y) * this.progress),
        };
    }
}

/** Shared by the game and replay screens. The observer can change sidebar models. */
export function bindScriptedView(game: any, scene: any, interaction: WorldInteraction, sidebar: () => SidebarModel, music?: Music) {
    const helper = new MapPanningHelper(game.map);
    const camera = scene.cameraPan;
    let pan: ScriptedCameraPan | undefined;
    const update = () => {
        if (!pan) return;
        // ceiling: Follow also writes the camera on this signal. It stays
        // active and can recenter on the unit after the scripted pan ends.
        // Upgrade path: stop Follow when a scripted pan starts.
        camera.setPan(pan.step(game.currentTick));
        if (pan.finished) {
            pan = undefined;
            interaction.setScriptedPanning(false);
        }
    };
    const stopPan = game.events.subscribe(EventType.TriggerCameraPan, ({ tile, speed }: TriggerCameraPanEvent) => {
        update();
        const elevation = game.map.tileOccupation.getBridgeOverlayOnTile(tile)?.tileElevation ?? 0;
        const target = elevation
            ? helper.computeCameraPanFromScreen(IsoCoords.tile3dToScreen(tile.rx + 0.5, tile.ry + 0.5, tile.z + elevation))
            : helper.computeCameraPanFromTile(tile.rx, tile.ry);
        if (speed === undefined) {
            pan = undefined;
            camera.setPan(target);
            interaction.setScriptedPanning(false);
            return;
        }
        pan = new ScriptedCameraPan(camera.getPan(), target, speed, game.currentTick);
        interaction.setScriptedPanning(true);
    });
    const stopTheme = game.events.subscribe(EventType.TriggerTheme, ({ section }: TriggerThemeEvent) => {
        void music?.queueSong(section);
    });
    const stopTab = game.events.subscribe(EventType.TriggerSidebarTab, ({ index }: TriggerSidebarTabEvent) => {
        sidebar().selectTab(index);
    });
    scene.onBeforeCameraUpdate.subscribe(update);
    const dispose = () => {
        scene.onBeforeCameraUpdate.unsubscribe(update);
        stopPan();
        stopTab();
        stopTheme();
    };
    // Arrival clears only scriptedPanning. Action 46 owns a separate lock.
    return Object.assign(dispose, { saveCamera: (): Point => pan ? { ...pan.target } : camera.getPan() });
}
