import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { IniFile } from "../../data/IniFile";
import { MixFile } from "../../data/MixFile";
import { Palette } from "../../data/Palette";
import { ShpFile } from "../../data/ShpFile";
import { RealFileSystemDir } from "../../data/vfs/RealFileSystemDir";
import { mixDatabase } from "../mixDatabase";
import { mediaNames } from "./installFiles";
import { VideoConverter } from "./VideoConverter";

async function loadConverter() {
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const converter = new FFmpeg();
    const global = window as Window & {define?: unknown};
    const define = global.define;
    global.define = undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([converter.load(), new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error("FFmpeg load timed out")), 180000);
        })]);
        return converter;
    } catch (error) {
        converter.terminate();
        throw error;
    } finally {
        clearTimeout(timer);
        global.define = define;
    }
}

async function openMix(root: RealFileSystemDir, name: string) {
    return new MixFile((await root.openFile(name)).stream);
}

async function expansionTracks(root: RealFileSystemDir) {
    const core = await openMix(root, "ra2md.mix");
    const local = new MixFile(core.openFile("localmd.mix").stream);
    const tracks = new Set<string>();
    for (const section of new IniFile(local.openFile("thememd.ini")).getOrderedSections()) {
        const sound = section.getString("Sound");
        if (sound && !/[\\/]/.test(sound)) tracks.add(sound.toLowerCase() + ".wav");
    }
    return [...tracks];
}

async function splash(root: RealFileSystemDir, classic: boolean, name: string) {
    if (await root.containsEntry(name)) return;
    const mix = classic
        ? new MixFile((await openMix(root, "ra2.mix")).openFile("local.mix").stream)
        : await openMix(root, "langmd.mix");
    const shp = new ShpFile(mix.openFile(classic ? "glsl.shp" : "glslmd.shp"));
    const palette = new Palette(mix.openFile(classic ? "gls.pal" : "glsmd.pal"));
    const { ImageUtils } = await import("../gfx/ImageUtils");
    await root.writeBlob(name, await ImageUtils.convertShpToPng(shp, palette));
}

// ceiling: media skipped here come back only with another folder import or the setup script.
export async function importMedia(root: RealFileSystemDir, classic: boolean, load = loadConverter,
    onItem: (name: string, percent?: number) => void = () => {}) {
    const {splashImgFileName, menuVideoFileName} = mediaNames(classic);
    const absent = {music: false, menuVideo: false};
    let pending: Promise<FFmpeg> | undefined;
    const converter = () => pending ??= load();
    await splash(root, classic, splashImgFileName).catch(error => console.warn("Skipping splash", error));
    try {
        if (!await root.containsEntry(menuVideoFileName)) {
            const language = await openMix(root, classic ? "language.mix" : "langmd.mix");
            const video = language.openFile("ra2ts_l.bik");
            onItem("ra2ts_l.bik");
            const bytes = await new VideoConverter().convertBinkVideo(await converter(), video);
            if (!bytes.length) throw Error("Empty menu video");
            await root.writeBlob(menuVideoFileName, new Blob([bytes.slice()]));
        }
    } catch (error) {
        console.warn("Skipping menu video", error);
        absent.menuVideo = true;
    }
    for (const expansion of classic ? [false] : [false, true]) {
        try {
            const tracks = expansion ? await expansionTracks(root) : mixDatabase.get("theme.mix") ?? [];
            const music = await root.containsEntry("music") ? await root.getDirectory("music") : undefined;
            const present = new Set((await music?.listEntries() ?? []).map(n => n.toLowerCase()));
            const missing = tracks.filter(n => !present.has(n.replace(/\.wav$/i, ".mp3")));
            if (!tracks.length) absent.music = true;
            if (!missing.length) continue;
            const mix = await openMix(root, expansion ? "thememd.mix" : "theme.mix");
            const ffmpeg = await converter();
            const dir = music ?? await root.getOrCreateDirectory("music");
            let found = tracks.length > missing.length;
            for (const [index, wav] of missing.entries()) {
                onItem(expansion ? "thememd.mix" : "theme.mix", Math.round(index / missing.length * 100));
                if (!mix.containsFile(wav)) {
                    if (!expansion) absent.music = true;
                    continue;
                }
                const mp3 = wav.replace(/\.wav$/i, ".mp3");
                try {
                    await ffmpeg.writeFile(wav, new Uint8Array(mix.openFile(wav).getBytes()));
                    if (await ffmpeg.exec(["-i", wav, "-vn", "-ar", "22050", "-q:a", "5", mp3])) throw Error(wav);
                    const bytes = await ffmpeg.readFile(mp3);
                    if (!bytes.length) throw Error(mp3);
                    await dir.writeBlob(mp3, new Blob([bytes.slice()]));
                    found = true;
                } catch (error) {
                    console.warn("Skipping track", wav, error);
                    absent.music = true;
                } finally {
                    await ffmpeg.deleteFile(wav).catch(() => {});
                    await ffmpeg.deleteFile(mp3).catch(() => {});
                }
            }
            if (!found) absent.music = true;
        } catch (error) {
            console.warn("Skipping music", error);
            absent.music = true;
        }
    }
    await pending?.then(ffmpeg => ffmpeg.terminate(), () => {});
    return absent;
}
