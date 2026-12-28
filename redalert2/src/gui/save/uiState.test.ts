import { expect, test } from 'bun:test';
import { CameraPan } from '@/engine/renderable/CameraPan';
import { BoxedVar } from '@/util/BoxedVar';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { MissionTimer } from '../screen/mainMenu/score/MissionScore';
import { SoundHandler } from '../screen/game/SoundHandler';
import { apply, capture } from './uiState';

test('screen AC-28 resumes elapsed time across overlapping holds', () => {
    let now = 40;
    const timer = new MissionTimer(() => now, 960);
    now += 10;
    timer.pause('menu');
    timer.pause('movie');
    now += 50;
    timer.resume('menu');
    now += 30;
    expect(timer.elapsed()).toBe(970);
    timer.resume('movie');
    now += 20;
    timer.stop();
    now += 40;
    expect(timer.elapsed()).toBe(990);
});

const saved = { speed: 4, timerMs: 432.5, camera: { x: -2, y: 5 }, zoom: 1.5, tab: 2, inputLocked: true };

function fixture(status = QueueStatus.Ready) {
    const queue = { type: QueueType.Structures, status };
    const player = { powerTrait: { power: 150, drain: 25 }, production: { getAllQueues: () => [queue] } };
    const calls: string[] = [];
    const sound = new SoundHandler(null, null, { play: (key: string) => calls.push(key) }, null, null, null, null, player);
    const cameraPan = new CameraPan(new BoxedVar(false));
    const scene = { cameraPan, cameraZoom: { setZoom(zoom: number) {
        cameraPan.setPanLimits({ x: -1, y: 0, width: 10, height: zoom * 2 });
    } } };
    const sidebar = { activeTabId: 0, powerGenerated: 0, powerDrained: 0 };
    let locked = false;
    const interaction = { setInputLocked(value: boolean) { locked = value; } };
    apply(saved, scene, sidebar, interaction, player, sound);
    return { queue, calls, sound, cameraPan, sidebar, locked };
}

test('screen R7 captures the destination and action 46 lock independently', () => {
    for (const inputLocked of [false, true]) {
        const state = capture({ elapsed: () => saved.timerMs }, () => saved.camera,
            { getRequestedZoom: () => saved.zoom }, { activeTabId: saved.tab }, { isInputLocked: () => inputLocked }, 4);
        expect(state).toEqual({ ...saved, inputLocked });
    }
});

test('screen AC-29 through AC-33 clamps after zoom and restores the lock and house', () => {
    const { cameraPan, sidebar, locked } = fixture();
    expect(locked).toBe(true);
    expect(cameraPan.getPan()).toEqual({ x: -1, y: 3 });
    expect(saved.camera).toEqual({ x: -2, y: 5 });
    expect(sidebar).toEqual({ activeTabId: 2, powerGenerated: 150, powerDrained: 25 });
});

test('screen AC-35 skips an existing completion', () => {
    const { queue, calls, sound } = fixture();
    sound.handleProductionQueueUpdate(queue);
    expect(calls).toEqual([]);
});

test('screen AC-35 announces a later completion exactly once', () => {
    const { queue, calls, sound } = fixture(QueueStatus.Active);
    queue.status = QueueStatus.Ready;
    sound.handleProductionQueueUpdate(queue);
    sound.handleProductionQueueUpdate(queue);
    expect(calls).toEqual(['EVA_ConstructionComplete']);
});
