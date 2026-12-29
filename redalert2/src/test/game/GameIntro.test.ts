import { expect, spyOn, test } from 'bun:test';
import { LocalPrefs, StorageKey } from '@/LocalPrefs';
import { Mixer } from '@/engine/sound/Mixer';
import { MoviePlayer } from '@/gui/screen/game/MoviePlayer';
import * as movies from '@/game/campaign/Movies';

test('AC-16 movie URL separates matching filenames', async () => {
    const { Engine } = await import('@/engine/Engine');
    const { EngineType } = await import('@/engine/EngineType');
    const { movieUrl } = await import('@/gui/screen/game/movieUrl');
    const engine = spyOn(Engine, 'getActiveEngine').mockReturnValue(EngineType.RedAlert2);
    try {
        expect(movieUrl('A00_F00E')).toBe('/gameres/movies/ra2/a00_f00e.webm');
        engine.mockReturnValue(EngineType.YurisRevenge);
        expect(movieUrl('A00_F00E')).toBe('/gameres/movies/md/a00_f00e.webm');
    } finally { engine.mockRestore(); }
});

test('AC-17 missing classic archive warns once and continues', () => {
    const calls: string[] = [];
    const warnings: string[] = [];
    movies.importMovieArchives(true, () => ['first'], (archive, names, folder) => {
        if (archive === 'movies01.mix') throw Error('missing movies01.mix');
        calls.push([folder, archive, ...names].join(' '));
    }, message => warnings.push(message), () => ['last']);
    expect(warnings).toEqual([expect.stringContaining('movies01.mix')]);
    expect(calls).toContain('ra2 movies02.mix a00_f00e ea_wwlogo last');
    expect(calls).toContain('md movmd03.mix a00_f00e first');
});

function fixture(error?: Error) {
    const values = new Map<string, string>();
    const prefs = new LocalPrefs({
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
    } as unknown as Storage);
    const events: string[] = [];
    const player = new MoviePlayer(new Mixer());
    Object.assign(player, {
        async show(name: string) {
            events.push(name + ':' + prefs.getBool(StorageKey.IntroPlayed));
            if (error && name === 'a00_f00e') throw error;
        },
    });
    return { events, values, start: (search = '', key?: StorageKey) => movies.playStartupMovies(search, prefs, player, key) };
}

test('fixture AC-1 AC-2 AC-3 logo then marked intro, only logo on reload', async () => {
    const { start, events } = fixture();
    await start();
    await start('?movies=1');
    expect(events).toEqual(['ea_wwlogo:false', 'a00_f00e:true', 'ea_wwlogo:true']);
});

test('each edition shows its own intro once', async () => {
    const { start, events } = fixture();
    await start();
    await start('', StorageKey.IntroPlayedRa2);
    await start('', StorageKey.IntroPlayedRa2);
    expect(events.filter(name => name.startsWith('a00_f00e'))).toHaveLength(2);
});

for (const name of ['NotAllowedError', 'NotFoundError', 'EncodingError']) {
    test('fixture AC-4 AC-7 retry only a browser refusal: ' + name, async () => {
        const error = Object.assign(Error(name), { name });
        const { start, values } = fixture(error);
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            await start();
            expect(warn).toHaveBeenCalledWith('[MoviePlayer] Skipping', 'a00_f00e', error);
            expect(values.has(StorageKey.IntroPlayed)).toBe(name !== 'NotAllowedError');
        } finally {
            warn.mockRestore();
        }
    });
}

for (const search of ['?movies=0', '?mission=test.map', '?campaign=TEST']) {
    test('fixture AC-5 skip ' + search, async () => {
        const { start, events, values } = fixture();
        await start(search);
        expect(events).toEqual([]);
        expect(values.size).toBe(0);
    });
}

test('fixture AC-6 independent movie archives', () => {
    const calls: string[] = [];
    movies.importMovieArchives(true, () => ['first'], (archive, names) => {
        calls.push([archive, ...names].join(' '));
        if (archive === 'langmd.mix') throw Error('missing logo archive');
    }, message => calls.push(message));
    expect(calls).toEqual(['langmd.mix ea_wwlogo', expect.stringContaining('missing logo archive'),
        'movmd03.mix a00_f00e first']);
});
