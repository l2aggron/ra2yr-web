import type { CameraPan } from '@/engine/renderable/CameraPan';
import type { CameraZoom } from '@/engine/renderable/CameraZoom';
import type { Player } from '@/game/Player';
import type { SidebarModel } from '../screen/game/component/hud/viewmodel/SidebarModel';
import type { SoundHandler } from '../screen/game/SoundHandler';
import type { WorldInteraction } from '../screen/game/worldInteraction/WorldInteraction';
import type { MissionTimer } from '../screen/mainMenu/score/MissionScore';

export interface UiState {
    timerMs: number;
    camera: { x: number; y: number };
    zoom: number;
    tab: SidebarModel['activeTabId'];
    inputLocked: boolean;
    speed: number;
}

export function capture(timer: Pick<MissionTimer, 'elapsed'>, saveCamera: () => UiState['camera'],
    zoom: Pick<CameraZoom, 'getRequestedZoom'>, sidebar: Pick<SidebarModel, 'activeTabId'>,
    interaction: Pick<WorldInteraction, 'isInputLocked'>, speed: number): UiState {
    return {
        timerMs: timer.elapsed(), camera: saveCamera(), zoom: zoom.getRequestedZoom(),
        tab: sidebar.activeTabId, inputLocked: interaction.isInputLocked(), speed,
    };
}

export function apply(state: UiState,
    scene: { cameraZoom: Pick<CameraZoom, 'setZoom'>; cameraPan: Pick<CameraPan, 'setPan'> },
    sidebar: Pick<SidebarModel, 'activeTabId' | 'powerGenerated' | 'powerDrained'>,
    interaction: Pick<WorldInteraction, 'setInputLocked'>,
    player: { powerTrait?: Pick<Player['powerTrait'], 'power' | 'drain'> },
    sound: SoundHandler): void {
    // WorldView recomputes the limits synchronously. setPan clamps its argument in place.
    scene.cameraZoom.setZoom(state.zoom);
    scene.cameraPan.setPan({ ...state.camera });
    // An empty tab can still be active when the house has no production.
    sidebar.activeTabId = state.tab;
    interaction.setInputLocked(state.inputLocked);
    if (!player?.powerTrait) return;
    sidebar.powerGenerated = player.powerTrait.power;
    sidebar.powerDrained = player.powerTrait.drain;
    sound.seedQueueStatuses();
}
