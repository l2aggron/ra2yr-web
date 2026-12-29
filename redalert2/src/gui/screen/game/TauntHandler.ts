import type { LanMatchSession } from '@/network/lan/LanMatchSession';
import type { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';

type Participant = { name: string; country?: { name: string }; defeated: boolean; isObserver: boolean };

export class TauntHandler {
    private lastSent = -Infinity;

    constructor(
        private session: LanMatchSession,
        private localPlayer: Participant,
        private game: { currentTick: number; getPlayerByName(name: string): Participant },
        private replayRecorder: Pick<ReplayRecorder, 'recordTaunt'> | undefined,
        private tauntsEnabled: { value: boolean },
        private playback: { playTaunt(player: Participant, number: number): Promise<void>; stop(): void },
        private mutedPlayers: Set<string>,
    ) {}

    init(): void {
        this.session.onTaunt.subscribe(this.handleMessage);
    }

    private handleMessage = ({ from, tauntNo }: { from: string; tauntNo: number }): void => {
        if (!this.tauntsEnabled.value || this.mutedPlayers.has(from)) return;
        const player = this.game.getPlayerByName(from);
        if (player.country) this.play(player, tauntNo);
    };

    sendTaunt(tauntNo: number): void {
        const player = this.localPlayer;
        if (!this.tauntsEnabled.value || player.defeated || player.isObserver || !player.country) return;
        const now = Date.now();
        if (now - this.lastSent <= 5000) return;
        this.lastSent = now;
        this.play(player, tauntNo);
        this.session.sendTaunt(tauntNo, this.mutedPlayers);
    }

    private play(player: Participant, tauntNo: number): void {
        this.replayRecorder?.recordTaunt(this.game.currentTick, player.name, tauntNo);
        void this.playback.playTaunt(player, tauntNo);
    }

    dispose(): void {
        this.session.onTaunt.unsubscribe(this.handleMessage);
        this.playback.stop();
    }
}
