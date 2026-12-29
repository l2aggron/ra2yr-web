import type { IniFile } from '@/data/IniFile';
import type { MapBasic } from '@/data/map/MapBasic';
import { type LocalPrefs, StorageKey } from '../../LocalPrefs';
import type { MoviePlayer } from '@/gui/screen/game/MoviePlayer';

const logo = 'ea_wwlogo';
const intro = 'a00_f00e';

function startupMovies(search: string, played: boolean) {
    const params = new URLSearchParams(search);
    if (params.get('movies') === '0' || params.has('mission') || params.has('campaign')) return [];
    return played ? [logo] : [logo, intro];
}

export async function playStartupMovies(search: string, prefs: LocalPrefs, player: Pick<MoviePlayer, 'play'>,
    playedKey = StorageKey.IntroPlayed) {
    for (const name of startupMovies(search, prefs.getBool(playedKey))) {
        if (name === intro) {
            prefs.setItem(playedKey, '1');
            await player.play(name, () => prefs.removeItem(playedKey));
        } else {
            await player.play(name);
        }
    }
}

export function importMovieArchives(ffmpeg: boolean, missions: () => string[],
    convert: (archive: string, names: string[], folder: 'md' | 'ra2') => void,
    warn?: (message: string) => void, classicMissions?: () => string[]) {
    importMovies(ffmpeg, () => {
        importMovies(true, () => convert('langmd.mix', [logo], 'md'), warn);
        const names = new Set([intro]);
        importMovies(true, () => missions().forEach(name => names.add(name)), warn);
        importMovies(true, () => convert('movmd03.mix', [...names], 'md'), warn);
        if (!classicMissions) return;
        const classic = new Set([intro, logo]);
        importMovies(true, () => classicMissions().forEach(name => classic.add(name)), warn);
        for (const archive of ['movies01.mix', 'movies02.mix']) {
            importMovies(true, () => convert(archive, [...classic], 'ra2'), warn);
        }
        importMovies(true, () => convert('language.mix', [intro, logo], 'ra2'), warn);
    }, warn);
}

// 0x674550 builds the list in file order. 0x5BF390 indexes it from zero.
export function readMovieList(art: IniFile) {
    const unique = new Map<string, string>();
    for (const name of art.getSection('Movies')?.entries.values() ?? []) {
        if (typeof name === 'string' && name && !unique.has(name.toLowerCase())) {
            unique.set(name.toLowerCase(), name);
        }
    }
    const names = [...unique.values()];
    const hasMovie = (name: string) => unique.has(name.toLowerCase());
    return {
        names, hasMovie,
        movieAt: (index: number): string | undefined => names[index],
        before({ intro, brief }: Pick<MapBasic, 'intro' | 'brief'>, resume: boolean) {
            if (resume) return;
            if (hasMovie(intro)) return intro;
            if (hasMovie(brief)) return brief;
        },
    };
}

export function neededMovies(list: ReturnType<typeof readMovieList>, maps: Iterable<IniFile>): string[] {
    const needed = new Set<string>();
    for (const map of maps) {
        const basic = map.getSection('Basic');
        for (const key of ['Intro', 'Brief', 'Win', 'Lose', 'Action', 'PostScore', 'PreMapSelect']) {
            const name = basic?.getString(key);
            if (name && list.hasMovie(name)) needed.add(name.toLowerCase());
        }
        for (const raw of map.getSection('Actions')?.entries.values() ?? []) {
            if (typeof raw !== 'string') continue;
            const fields = raw.split(',');
            for (let i = 1; i < fields.length && i <= Number(fields[0]) * 8; i += 8) {
                if (![10, 100, 117].includes(Number(fields[i]))) continue;
                const name = list.movieAt(Number(fields[i + 2]));
                if (name) needed.add(name.toLowerCase());
            }
        }
    }
    return list.names.map(name => name.toLowerCase()).filter(name =>
        needed.has(name) && /^[a-z0-9_-]+$/.test(name));
}

export function seedEntry(name: string): boolean {
    return name !== 'movies' && name !== '.DS_Store' && name !== 'manifest.json';
}

export function importMovies(ffmpeg: boolean, convert: () => void, warn = (message: string) => console.warn(message)) {
    if (!ffmpeg) return warn('Skipping movies: no ffmpeg');
    try {
        convert();
    } catch (error) {
        warn('Skipping movies: ' + error);
    }
}
