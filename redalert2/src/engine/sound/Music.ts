import { getRandomInt } from "../../util/math";
export enum MusicType {
    Normal = 0,
    NormalShuffle = 1,
    Intro = "INTRO",
    Score = "SCORE",
    Loading = "LOADING",
    Credits = "CREDITS",
    Options = "RA2Options"
}
interface MusicSpec {
    name: string;
    sound: string;
    repeat: boolean;
    normal: boolean;
}
interface MusicSpecs {
    getSpec(name: string): MusicSpec | undefined;
    getAll(): MusicSpec[];
}
interface AudioSystem {
    playMusicFile(file: any, repeat: boolean, onEnded?: () => void): Promise<boolean>;
    resetMusicGain(): void;
    fadeMusic(): Promise<void>;
    stopMusic(): void;
    musicPlaying(): boolean;
    pauseMusic(): void;
    resumeMusic(): void;
}
interface AudioFiles {
    get(filename: string): Promise<any>;
}
export class Music {
    private audioSystem: AudioSystem;
    private audioFiles: AudioFiles;
    private musicSpecs: MusicSpecs;
    private playlist: MusicSpec[] = [];
    private currentPlaylistIdx: number = -1;
    private shuffle: boolean = false;
    private repeat: boolean = false;
    private currentMusicType?: MusicType;
    private initialRepeatName?: string;
    private playing?: MusicSpec;
    private queued?: MusicSpec;
    private request = 0;
    private pending = false;
    private fading = false;
    private ended = false;
    constructor(audioSystem: AudioSystem, audioFiles: AudioFiles, musicSpecs: MusicSpecs) {
        this.audioSystem = audioSystem;
        this.audioFiles = audioFiles;
        this.musicSpecs = musicSpecs;
    }
    unserializeOptions(data: string): void {
        const [shuffleStr, repeatStr, repeatName] = data.split(",");
        this.shuffle = Boolean(Number(shuffleStr));
        this.repeat = Boolean(Number(repeatStr));
        this.initialRepeatName = repeatName;
    }
    serializeOptions(): string {
        return [
            Number(this.shuffle),
            Number(this.repeat),
            this.repeat && this.currentPlaylistIdx !== -1
                ? this.playlist[this.currentPlaylistIdx].name
                : undefined,
        ].join(",");
    }
    getShuffleMode(): boolean {
        return this.shuffle;
    }
    getRepeatMode(): boolean {
        return this.repeat;
    }
    getPlaylist(): MusicSpec[] {
        return this.buildPlaylist(false);
    }
    getCurrentPlaylistItem(): MusicSpec | undefined {
        if (this.currentMusicType === MusicType.Normal && this.playing) return this.playing;
        if (this.currentPlaylistIdx !== -1) {
            return this.playlist[this.currentPlaylistIdx];
        }
    }
    private beginRequest(): number {
        if (this.fading) {
            this.audioSystem.resetMusicGain();
            this.fading = false;
        }
        this.pending = true;
        this.queued = undefined;
        return ++this.request;
    }
    // QueueSong writes the next slot even for the current song (c:659296-659297).
    // The theme update consumes that slot once, then selects normally (c:659200-659210).
    async queueSong(section: string): Promise<void> {
        const song = this.musicSpecs.getSpec(section);
        if (!song) return;
        const request = this.beginRequest();
        // A radar movie pauses the media element without ending the song.
        if (this.playing === song && !this.ended) {
            this.pending = false;
            this.queued = song;
            return;
        }
        const file = await this.getMp3File(song.sound);
        if (request !== this.request) return;
        if (!file) {
            this.pending = false;
            if (this.ended) await this.advancePlaylist();
            return;
        }
        if (this.musicPlaying()) {
            this.fading = true;
            await this.audioSystem.fadeMusic();
            if (request !== this.request) return;
            this.fading = false;
        }
        this.ended = false;
        this.pending = false;
        if (!this.playlist.length) this.playlist = this.buildPlaylist(this.shuffle);
        this.currentPlaylistIdx = this.playlist.indexOf(song);
        this.currentMusicType = MusicType.Normal;
        this.playing = song;
        await this.audioSystem.playMusicFile(file, song.repeat, () => this.advancePlaylist());
    }
    dispose(): void {
        this.stopPlaying();
    }
    private getMusicSpec(name: string): MusicSpec | undefined {
        console.log(`[Music] Looking for music spec: "${name}"`);
        const spec = this.musicSpecs.getSpec(name);
        if (spec) {
            console.log(`[Music] Found music spec for "${name}":`, spec);
            return spec;
        }
        console.warn(`[Music] Music "${name}" is not defined`);
        const allSpecs = this.musicSpecs.getAll();
        console.log(`[Music] Available music specs:`, allSpecs.map(s => ({ name: s.name, sound: s.sound })));
    }
    async play(type: MusicType): Promise<void> {
        if (this.currentMusicType === type)
            return;
        if (type === MusicType.Normal || type === MusicType.NormalShuffle) {
            const shouldShuffle = this.shuffle || type === MusicType.NormalShuffle;
            this.playlist = this.buildPlaylist(shouldShuffle);
            this.currentPlaylistIdx = 0;
            if (this.initialRepeatName) {
                const index = this.playlist.findIndex((spec) => spec.name === this.initialRepeatName);
                if (index !== -1) {
                    this.currentPlaylistIdx = index;
                }
            }
            const success = await this.playSpec(this.playlist[this.currentPlaylistIdx], () => this.advancePlaylist());
            if (success) {
                this.currentMusicType = type;
            }
        }
        else {
            const spec = this.getMusicSpec(type as string);
            if (spec) {
                const success = await this.playSpec(spec);
                if (success) {
                    this.currentMusicType = type;
                }
            }
            else {
                console.warn(`No music spec found for type "${type}"`);
            }
        }
    }
    musicPlaying(): boolean {
        return this.audioSystem.musicPlaying();
    }
    /** Holds the track at its position (a radar movie); `resumeMusic` goes on from there. */
    pauseMusic(): void {
        this.audioSystem.pauseMusic();
    }
    resumeMusic(): void {
        this.audioSystem.resumeMusic();
    }
    stopPlaying(): void {
        this.request++;
        this.ended = this.fading = false;
        this.pending = false;
        this.playing = this.queued = undefined;
        this.audioSystem.stopMusic();
        this.currentMusicType = undefined;
    }
    setShuffleMode(shuffle: boolean): void {
        if (shuffle !== this.shuffle) {
            this.shuffle = shuffle;
            const currentItem = this.currentPlaylistIdx !== -1
                ? this.playlist[this.currentPlaylistIdx]
                : undefined;
            this.playlist = this.buildPlaylist(this.shuffle);
            this.currentPlaylistIdx = currentItem
                ? this.playlist.findIndex((spec) => spec === currentItem)
                : -1;
        }
    }
    setRepeatMode(repeat: boolean): void {
        this.repeat = repeat;
    }
    private async playSpec(spec: MusicSpec, onEnded?: () => void): Promise<boolean> {
        const request = this.beginRequest();
        const file = await this.getMp3File(spec.sound);
        if (request !== this.request) return false;
        this.pending = false;
        if (!file) return false;
        this.ended = false;
        this.playing = spec;
        this.queued = undefined;
        await this.audioSystem.playMusicFile(file, spec.repeat, onEnded);
        return request === this.request;
    }
    private async getMp3File(name: string): Promise<any> {
        const filename = name.toLowerCase() + ".mp3";
        console.log(`[Music] Looking for audio file: "${filename}"`);
        let file;
        try {
            file = await this.audioFiles.get(filename);
            console.log(`[Music] audioFiles.get("${filename}") result:`, !!file);
        }
        catch (error) {
            console.error(`[Music] Failed to fetch audio file "${filename}":`, error);
            return;
        }
        if (file) {
            console.log(`[Music] Successfully got audio file: ${filename}`);
            return file;
        }
        console.warn(`[Music] Audio file "${filename}" not found.`);
        console.log(`[Music] Debugging themes directory access...`);
        try {
            console.log(`[Music] audioFiles type:`, typeof this.audioFiles);
            console.log(`[Music] audioFiles constructor:`, this.audioFiles.constructor.name);
        }
        catch (error) {
            console.error(`[Music] Error debugging audioFiles:`, error);
        }
    }
    private buildPlaylist(shuffle: boolean): MusicSpec[] {
        let playlist = this.musicSpecs.getAll().filter((spec) => spec.normal);
        if (shuffle) {
            playlist = this.shufflePlaylist(playlist);
        }
        return playlist;
    }
    private shufflePlaylist(playlist: MusicSpec[]): MusicSpec[] {
        const shuffled: MusicSpec[] = [];
        const remaining = [...playlist];
        while (remaining.length) {
            shuffled.push(...remaining.splice(getRandomInt(0, remaining.length - 1), 1));
        }
        return shuffled;
    }
    private async advancePlaylist(): Promise<void> {
        this.ended = true;
        if (this.pending) return;
        const next = this.queued ?? (this.repeat ? this.playing : undefined);
        if (next) {
            await this.playSpec(next, () => this.advancePlaylist());
            return;
        }
        if (!this.playlist.length) return;
        // A trigger can select a section outside the normal playlist. Continue
        // the retail search from that section, wrapping at the end of Themes.
        if (this.currentPlaylistIdx < 0 && this.playing && !this.shuffle) {
            const all = this.musicSpecs.getAll();
            const nextNormal = all.slice(all.indexOf(this.playing) + 1).find(song => song.normal);
            this.currentPlaylistIdx = nextNormal ? this.playlist.indexOf(nextNormal) : 0;
        } else {
            this.currentPlaylistIdx = (this.currentPlaylistIdx + 1) % this.playlist.length;
        }
        await this.playSpec(this.playlist[this.currentPlaylistIdx], () => this.advancePlaylist());
    }
    async selectPlaylistItem(item: MusicSpec): Promise<void> {
        const index = this.playlist?.findIndex((spec) => spec === item);
        if (index !== -1) {
            this.currentPlaylistIdx = index;
            this.stopPlaying();
            await this.playSpec(this.playlist[this.currentPlaylistIdx], () => this.advancePlaylist());
        }
    }
}
