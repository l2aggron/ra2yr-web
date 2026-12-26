import { ChannelType } from "./ChannelType";
import { EvaPriority, VoxType } from "./EvaSpecs";
interface EvaSpec {
    sound: string;
    priority: number;
    type?: VoxType;
}
interface EvaSpecs {
    getSpec(name: string): EvaSpec | undefined;
}
interface PlaybackHandle {
    isPlaying(): boolean;
    stop(): void;
}
interface Sound {
    getWavFile(name: string): any;
    audioSystem: {
        playWavFile(file: any, channel: ChannelType): PlaybackHandle;
    };
}
interface Renderer {
    onFrame: {
        subscribe(handler: (time: number) => void): void;
        unsubscribe(handler: (time: number) => void): void;
    };
}
/** One waiting line: retail's 0x20-byte queue node (0x752590 c:699133-699144). */
interface VoxNode {
    name: string;
    spec: EvaSpec;
    type: VoxType;
    priority: number;
}
/** Retail sets the gap to 500 ms each time a line starts (0x752760 c:699359). */
const GAP_AFTER_START_MS = 500;
/**
 * The EVA voice, ported from retail VoxClass (gamemd 1.001). The IDA names in
 * `gamemd.exe.c` are wrong here: 0x752480 "UpdateThemeManager" is `PlayIndex`,
 * 0x752760 "UpdateThemes" is the service, 0x7529E0 is `IsPlaying`.
 *
 * State (retail globals): the current line (0xB1D4C4), the stream end time and the gap
 * after it (0xB1D4D0), the QUEUED_INTERRUPT list (0xB1D3C8), the critical list
 * (0xB1D3F0), the single pending slot (0xB1D4B8) and one QUEUE list per priority
 * (0xB1D450 + 12 * priority).
 */
export class Eva {
    private evaSpecs: EvaSpecs;
    private sound: Sound;
    private renderer: Renderer;
    private now: () => number;
    /** Name of the last line started; retail keeps it until the service runs after the gap (R4). */
    private currentName?: string;
    private handle?: PlaybackHandle;
    /** Wall-clock ms of the stream end; also set at start and when an interrupt stops a playing stream (R9). */
    private endedAt = -Infinity;
    private gapMs = 0;
    private queuedInterrupts: VoxNode[] = [];
    private critical: VoxNode[] = [];
    private pending?: VoxNode;
    /** QUEUE lists indexed by priority 0..3; unbounded FIFOs (0x752590 c:699149). */
    private queues: VoxNode[][] = [[], [], [], []];
    /** Retail pause count 0xB1D428: ++ 0x7535B0, -- clamped at 0 0x753620; the service does nothing while above 0. */
    private pauseCount = 0;
    /** Retail mute count: `mute++` 0x753570, `mute--` 0x753580 clamped at 0; PlayIndex drops every line while it is above 0 (c:699085). */
    private muteCount = 0;
    /** Read-only probe for e2e scenarios: the wav name of every line started, in order. */
    // ceiling: grows by one entry per EVA line started for the life of the game (bounded by the voice
    // count per game); cap it or use a ring buffer if a long session ever matters.
    readonly playedSounds: string[] = [];
    /**
     * @param now wall clock in whole milliseconds. Retail times the gap with the
     *   performance counter in ms, not game frames (R9).
     */
    constructor(evaSpecs: EvaSpecs, sound: Sound, renderer: Renderer, now: () => number = () => Math.floor(performance.now())) {
        this.evaSpecs = evaSpecs;
        this.sound = sound;
        this.renderer = renderer;
        this.now = now;
    }
    /** Retail runs the service on every message pump, at least every 33 ms (R10). */
    private handleFrame = (): void => {
        this.service();
    };
    init(): void {
        this.renderer.onFrame.subscribe(this.handleFrame);
    }
    dispose(): void {
        this.renderer.onFrame.unsubscribe(this.handleFrame);
        this.handle?.stop();
        this.handle = undefined;
        this.currentName = undefined;
        this.clearQueues();
    }
    /**
     * Retail `IsPlaying` 0x7529E0 (c:699399-699421): run the service first, then true
     * while the stream plays or any line waits in a list or the pending slot (R11).
     * A waiting line therefore counts, and polling this starts it once the gap has passed.
     */
    isPlaying(): boolean {
        this.service();
        return Boolean(this.handle?.isPlaying()) ||
            this.queuedInterrupts.length > 0 ||
            this.critical.length > 0 ||
            this.pending !== undefined ||
            this.queues.some((queue) => queue.length > 0);
    }
    /**
     * Retail `VoxClass::PlayIndex(index, type, priority)` 0x752480 (c:699082-699114).
     * An omitted or -1 `type` / `priority` takes the line's evamd `Type=` / `Priority=` (R1).
     * Callers (R14): trigger action 21 passes Interrupt; EVA_BattleControlTerminated passes
     * Interrupt; the radar announcement passes Standard and Critical. Other callers use the defaults.
     */
    play(name: string, type: VoxType | -1 = -1, priority: EvaPriority | -1 = -1): void {
        const spec = this.evaSpecs.getSpec(name);
        if (!spec) {
            console.warn(`No EVA with name ${name} was found. Skipping.`);
            return;
        }
        // Retail PlayIndex drops the line while the mute count is above 0 (c:699085), after the name lookup.
        if (this.muteCount > 0) {
            return;
        }
        // R4 (c:699087-699088): the line that is current is ignored whatever the type, and
        // the service does not run.
        if (name === this.currentName) {
            return;
        }
        const lineType = type === -1 ? spec.type ?? VoxType.Standard : type;
        const linePriority = priority === -1 ? spec.priority : priority;
        // R5 (c:699094-699111): INTERRUPT with a current line stops it, clears every list and
        // the gap. Retail's stop callback 0x407A30 records the end time only while the stream
        // still plays (c:6781-6785); after a natural end the recorded end stays, so with gap 0
        // the interrupting line can start in this same call. With no current line INTERRUPT
        // falls through to the STANDARD path below.
        if (this.currentName !== undefined && lineType === VoxType.Interrupt) {
            this.currentName = undefined;
            if (this.handle) {
                this.handle.stop();
                this.handle = undefined;
                this.endedAt = this.now();
            }
            this.clearQueues();
            this.gapMs = 0;
        }
        // R6 (c:699112-699114, 0x752680 c:699171-699224): a line already waiting with the
        // same type is not added again. Only the first node found is compared.
        const queued = this.findQueued(name);
        if (!queued || queued.type !== lineType) {
            this.enqueue({ name, spec, type: lineType, priority: linePriority });
        }
        // R10: PlayIndex ends with a service call (c:699115).
        this.service();
    }
    /**
     * Retail 0x7535B0: raise the pause count. While it is above 0 no waiting line starts; `play`
     * still queues and `isPlaying` still counts a waiting line (c:699282).
     * ceiling: a line that already sounds finishes over the menu; retail also pauses the stream
     * (c:699949-699955). Upgrade path: pause/resume on the playback handle.
     */
    pause(): void {
        this.pauseCount++;
    }
    /** Retail `mute++` 0x753570 (chrono screen start, trigger action 127). */
    mute(): void {
        this.muteCount++;
    }
    /** Retail `mute--` 0x753580, clamped at 0 so an extra call is harmless (the radar drain relies on that). */
    unmute(): void {
        this.muteCount = Math.max(0, this.muteCount - 1);
    }
    /**
     * Retail VoxStop 0x7529A0: stop the stream and forget the current line; with `clearQueues`
     * also drop every waiting line. A stream that still plays records its end time now, as the
     * stop callback does (R9).
     */
    stop(clearQueues: boolean): void {
        if (this.handle) {
            this.handle.stop();
            this.handle = undefined;
            this.endedAt = this.now();
        }
        this.currentName = undefined;
        if (clearQueues) {
            this.clearQueues();
        }
    }
    /** Retail 0x753620: lower the pause count, clamped at 0 so an extra resume is harmless. */
    resume(): void {
        this.pauseCount = Math.max(0, this.pauseCount - 1);
    }
    /**
     * Retail `Silence` 0x752A40 (c:699427-699446): remove every waiting node of this line from
     * every list and the pending slot. The line that is current is not touched.
     */
    silence(name: string): void {
        const keep = (node: VoxNode) => node.name !== name;
        if (this.pending?.name === name) {
            this.pending = undefined;
        }
        this.critical = this.critical.filter(keep);
        this.queuedInterrupts = this.queuedInterrupts.filter(keep);
        this.queues = this.queues.map((queue) => queue.filter(keep));
    }
    /** Retail enqueue 0x752590 (c:699133-699163), R7. A line that fits nowhere is dropped. */
    private enqueue(node: VoxNode): void {
        if (node.type === VoxType.QueuedInterrupt) {
            this.queuedInterrupts.push(node);
        }
        else if (node.type === VoxType.Queue) {
            this.queues[node.priority].push(node);
        }
        else if (node.priority === EvaPriority.Critical) {
            this.critical.push(node);
        }
        else if (!this.queuedInterrupts.length &&
            !this.critical.length &&
            (!this.pending || this.pending.priority < node.priority)) {
            this.pending = node;
        }
    }
    /**
     * Retail `FindByData` 0x752680 (c:699171-699224): the first node of this line, searched
     * in the order critical list, pending slot, QUEUE lists priority 3 down to 0, QI list.
     */
    private findQueued(name: string): VoxNode | undefined {
        const byName = (node: VoxNode) => node.name === name;
        return this.critical.find(byName) ??
            (this.pending?.name === name ? this.pending : undefined) ??
            this.queues[3].find(byName) ??
            this.queues[2].find(byName) ??
            this.queues[1].find(byName) ??
            this.queues[0].find(byName) ??
            this.queuedInterrupts.find(byName);
    }
    cancelLine(name: string): void {
        this.silence(name);
        if (this.currentName === name) this.stop(false);
    }
    isIdle(name: string): boolean {
        return this.currentName !== name && !this.findQueued(name);
    }
    /** Retail `ClearQueues` 0x752370 (c:699012-699058): pending slot and every list. */
    clearQueues(): void {
        this.pending = undefined;
        this.critical = [];
        this.queuedInterrupts = [];
        this.queues = [[], [], [], []];
    }
    /**
     * Retail service 0x752760 (c:699272-699366), R8 and R9: nothing while the stream plays
     * or while `now <= streamEnd + gap`; else the current line is cleared and one waiting
     * line is started, picked QI head (drops the pending slot) > critical head (drops the
     * pending slot) > pending slot > QUEUE lists priority 3 down to 0.
     */
    private service(): void {
        const now = this.now();
        if (this.handle) {
            if (this.handle.isPlaying()) {
                return;
            }
            // ceiling: the end is seen at the first poll after it, up to one renderer frame
            // late; retail's stream callback records it at once and polls every 33 ms.
            this.handle = undefined;
            this.endedAt = now;
        }
        if (this.pauseCount > 0) {
            return;
        }
        if (now <= this.endedAt + this.gapMs) {
            return;
        }
        this.currentName = undefined;
        const node = this.pickNext();
        if (!node) {
            return;
        }
        // Retail frees the node before it starts the stream (c:699341), so a line that does not start is lost.
        // getWavFile logs the missing file.
        const wavFile = this.sound.getWavFile(node.spec.sound);
        if (!wavFile) {
            return;
        }
        this.handle = this.sound.audioSystem.playWavFile(wavFile, ChannelType.Voice);
        this.currentName = node.name;
        this.gapMs = GAP_AFTER_START_MS;
        this.endedAt = now;
        this.playedSounds.push(node.spec.sound); // ceiling: unbounded, see the field
    }
    private pickNext(): VoxNode | undefined {
        const head = this.queuedInterrupts.shift() ?? this.critical.shift();
        if (head) {
            this.pending = undefined;
            return head;
        }
        if (this.pending) {
            const node = this.pending;
            this.pending = undefined;
            return node;
        }
        for (let priority = EvaPriority.Critical; priority >= EvaPriority.Low; priority--) {
            const node = this.queues[priority].shift();
            if (node) {
                return node;
            }
        }
        return undefined;
    }
}
