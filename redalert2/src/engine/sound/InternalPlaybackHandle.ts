export class InternalPlaybackHandle {
    private playing: boolean = true;
    public stopRequested: boolean = false;
    private sourceNode?: AudioBufferSourceNode;
    private gainNode?: GainNode;
    private panNode?: StereoPannerNode;
    private volumeRequested?: number;
    private panRequested?: number;
    setNodes(sourceNode: AudioBufferSourceNode, gainNode: GainNode, panNode: StereoPannerNode): void {
        this.sourceNode = sourceNode;
        this.gainNode = gainNode;
        this.panNode = panNode;
        if (this.stopRequested) {
            sourceNode.stop();
        }
        else {
            if (this.volumeRequested !== undefined)
                gainNode.gain.value = this.volumeRequested;
            else
                this.volumeRequested = gainNode.gain.value;
            if (this.panRequested !== undefined)
                panNode.pan.value = this.panRequested;
            else
                this.panRequested = panNode.pan.value;
        }
    }
    isPlaying(): boolean {
        return this.playing;
    }
    stop(): void {
        if (!this.playing)
            return;
        this.setVolume(0);
        this.playing = false;
        if (this.sourceNode) {
            this.sourceNode.stop(this.sourceNode.context.currentTime + 0.03);
        }
        else {
            this.stopRequested = true;
        }
    }
    setVolume(volume: number): void {
        if (!this.playing || this.volumeRequested === volume)
            return;
        this.volumeRequested = volume;
        this.gainNode?.gain.setTargetAtTime(volume, this.gainNode.context.currentTime, 0.005);
    }
    setPan(pan: number): void {
        if (!this.playing || this.panRequested === pan)
            return;
        this.panRequested = pan;
        this.panNode?.pan.setTargetAtTime(pan, this.panNode.context.currentTime, 0.005);
    }
}
