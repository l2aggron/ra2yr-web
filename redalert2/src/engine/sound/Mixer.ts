import { EventDispatcher } from "../../util/event";
export class Mixer {
    private volumes: Map<number, number> = new Map();
    /** Who holds each channel muted: the hidden tab and a movie can overlap on Master. */
    private mutes: Map<number, Set<string>> = new Map();
    private _onVolumeChange = new EventDispatcher<Mixer, number>();
    get onVolumeChange() {
        return this._onVolumeChange.asEvent();
    }
    setVolume(channel: number, volume: number): void {
        if (this.getVolume(channel) !== volume) {
            this.volumes.set(channel, volume);
            this._onVolumeChange.dispatch(this, channel);
        }
    }
    getVolume(channel: number): number {
        return this.volumes.get(channel) ?? 1;
    }
    private factors = new Map<number, Map<string, number>>();
    setFactor(channel: number, factor: number, owner: string): void {
        const owners = this.factors.get(channel) ?? new Map<string, number>();
        if (factor === 1) owners.delete(owner);
        else owners.set(owner, factor);
        this.factors.set(channel, owners);
        this._onVolumeChange.dispatch(this, channel);
    }
    gain(channel: number): number {
        if (this.isMuted(channel)) return 0;
        let level = this.getVolume(channel);
        for (const factor of this.factors.get(channel)?.values() ?? []) level *= factor;
        return level;
    }
    setMuted(channel: number, muted: boolean, owner = 'app'): void {
        const owners = this.mutes.get(channel) ?? new Set<string>();
        if (muted) owners.add(owner);
        else owners.delete(owner);
        this.mutes.set(channel, owners);
        this._onVolumeChange.dispatch(this, channel);
    }
    isMuted(channel: number): boolean {
        return !!this.mutes.get(channel)?.size;
    }
    serialize(): string {
        return [...this.volumes.entries()]
            .map(([channel, volume]) => channel + "," + volume)
            .join(";");
    }
    unserialize(data: string): Mixer {
        this.volumes = new Map(data.split(";").map((entry) => {
            const [channel, volume] = entry.split(",").map(Number);
            return [channel, volume];
        }));
        return this;
    }
}
