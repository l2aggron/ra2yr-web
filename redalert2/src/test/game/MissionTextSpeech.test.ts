import { describe, expect, test, spyOn } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs, VoxType } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';
import { TriggerTextEvent } from '@/game/event/TriggerTextEvent';
import { TriggerEvaEvent } from '@/game/event/TriggerEvaEvent';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { EventType } from '@/game/event/EventType';
import { Strings } from '@/data/Strings';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';

// Task mission-text-speech (yr-port 1.8): actions 11 and 21 of a map trigger.
// Sections copied from retail evamd.ini (ra2md.mix > localmd.mix): the sov06lmd line has the same wav
// in both columns and no Yuri column; EVA_ConstructionComplete has three distinct columns.
const EVA_INI = `[DialogList]
0=Mis_xS6_ZofiaGoToTheEast
1=EVA_ConstructionComplete

[Mis_xS6_ZofiaGoToTheEast]
Russian=xs6so02
Allied=xs6so02

[EVA_ConstructionComplete]
Text=Construction Complete.
Russian=csof048
Allied=ceva048
Yuri=cyur048
Priority=LOW
`;
const STRINGS: Record<string, string> = {
    'MISSION:BuildBase': 'Objective: Find a location to set up base',
    'TXT_LIGHTNING_STORM': 'Lightning Storm created.',
};
// Retail [Colors] DarkBlue/DarkRed/DarkSky stand in as tagged fakes; the handler reads them by name.
const colorOf = (name: string) => ({ asHexString: () => `#${name}` });
const COLORS = new Map(['DarkBlue', 'DarkRed', 'DarkSky', 'LightGrey'].map((n) => [n, colorOf(n)]));
const sidePlayer = (side: SideType) => ({ color: { asHexString: () => '#ff0000' }, country: { side } });
const player = sidePlayer(SideType.Nod);

function make(eva: any = { play: () => undefined, silence: () => undefined }, localPlayer: any = player, stringTable?: Strings) {
    const added: any[][] = [];
    const played: any[][] = [];
    const effects: any[][] = [];
    const messageList = { addSystemMessage: (...a: any[]) => added.push(a) };
    const sound = { play: (...a: any[]) => played.push(a) };
    const strings = stringTable ?? { get: (k: string) => STRINGS[k] ?? k, has: (k: string) => k in STRINGS, hasLabel: (k: string) => k in STRINGS };
    const game = { rules: { colors: COLORS } };
    const worldSound = { playEffect: (...a: any[]) => effects.push(a) };
    const handler: any = new SoundHandler(game, worldSound, eva, sound, undefined, messageList, strings, localPlayer);
    return { handler, added, played, effects };
}

describe('action 11 text trigger (AC-1, AC-2; the sound is 1.8f AC-4)', () => {
    test('AC-1 the string-table text is added once', () => {
        const { handler, added } = make();
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe('Objective: Find a location to set up base');
        expect(added[0][1]).toBe('#DarkRed');
    });
    test('AC-2 an empty or 0 label adds no message and no sound', () => {
        const { handler, added, played } = make();
        for (const label of ['', '0', undefined]) {
            handler.handleGameEvent(new TriggerTextEvent(label));
        }
        expect(added.length).toBe(0);
        expect(played.length).toBe(0);
    });
    test('1.8f AC-4 the SoundHandler plays IncomingMessage zero times itself (the list plays it)', () => {
        const { handler, added, played } = make();
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added.length).toBe(1);
        expect(played).toEqual([]);
    });
    test('1.8f AC-4 a label that is missing from the table plays nothing either', () => {
        const { handler, added, played } = make();
        handler.handleGameEvent(new TriggerTextEvent('NO:SuchLabel'));
        expect(added.length).toBe(1);
        expect(played).toEqual([]);
    });
});

describe('action 21 play speech (AC-4, AC-5)', () => {
    const specsFor = (side: SideType) => new EvaSpecs(side).readIni(new IniFile(EVA_INI));
    const evaFor = (side: SideType, wavs: string[]) => {
        const sound = {
            getWavFile: (n: string) => { wavs.push(n); return { n }; },
            audioSystem: { playWavFile: () => ({ isPlaying: () => true, stop() { } }) },
        };
        let frame: (t: number) => void = () => undefined;
        const renderer = { onFrame: { subscribe: (h: any) => { frame = h; }, unsubscribe: () => undefined } };
        const eva = new Eva(specsFor(side) as any, sound as any, renderer as any);
        eva.init();
        return { eva, frame: (t: number) => frame(t) };
    };
    test('AC-4 the local side column of the named section plays', () => {
        const wavs: string[] = [];
        const { eva, frame } = evaFor(SideType.Nod, wavs);
        const { handler } = make(eva);
        handler.handleGameEvent(new TriggerEvaEvent('Mis_xS6_ZofiaGoToTheEast'));
        frame(10000);
        expect(wavs).toEqual(['xs6so02']);
    });
    test('AC-4 the Allied side (GDI) plays the Allied column of the sov06lmd line', () => {
        const wavs: string[] = [];
        const { eva, frame } = evaFor(SideType.GDI, wavs);
        const { handler } = make(eva);
        handler.handleGameEvent(new TriggerEvaEvent('Mis_xS6_ZofiaGoToTheEast'));
        frame(10000);
        expect(wavs).toEqual(['xs6so02']);
    });
    test.each([
        [SideType.GDI, 'ceva048'],
        [SideType.Nod, 'csof048'],
        [SideType.Yuri, 'cyur048'],
    ])('AC-4 side %p picks its own column of a three-column section (%s)', (side, wav) => {
        const wavs: string[] = [];
        const { eva, frame } = evaFor(side as SideType, wavs);
        const { handler } = make(eva);
        handler.handleGameEvent(new TriggerEvaEvent('EVA_ConstructionComplete'));
        frame(10000);
        expect(wavs).toEqual([wav]);
    });
    test('AC-5 an unknown name warns once and plays nothing', () => {
        const wavs: string[] = [];
        const { eva, frame } = evaFor(SideType.Nod, wavs);
        const { handler } = make(eva);
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            expect(() => handler.handleGameEvent(new TriggerEvaEvent('No_Such_Line'))).not.toThrow();
            frame(10000);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(wavs).toEqual([]);
        } finally {
            warn.mockRestore();
        }
    });
});

// Task message-lifetime (yr-port 1.8b). Action 11 colours its text by the
// scenario side (asm:1266591-1266614 through 0x69A310 c:551837-551846):
// side 0 -> DarkBlue, side 1 -> DarkRed, any other -> DarkSky. The port takes
// the local player's country side (decision F1); no local player -> DarkSky.
describe('action 11 colour and missing label (AC-10..AC-13)', () => {
    test('AC-10 a Nod-side local player gets DarkRed', () => {
        const { handler, added } = make(undefined, sidePlayer(SideType.Nod));
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added[0][1]).toBe('#DarkRed');
    });
    test('AC-11 a GDI-side local player gets DarkBlue', () => {
        const { handler, added } = make(undefined, sidePlayer(SideType.GDI));
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added[0][1]).toBe('#DarkBlue');
    });
    test.each([
        ['Yuri', sidePlayer(SideType.Yuri)],
        // null, not undefined: undefined would pick make()'s default player.
        ['no local player', null],
    ])('AC-12 %s gets DarkSky', (_name, localPlayer) => {
        const { handler, added } = make(undefined, localPlayer);
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added[0][1]).toBe('#DarkSky');
    });
    test('AC-13 a label missing from the string table shows MISSING:\'<label>\'', () => {
        const { handler, added } = make();
        handler.handleGameEvent(new TriggerTextEvent('MISSION:NoSuchLabel'));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe("MISSING:'MISSION:NoSuchLabel'");
    });
});

// Retail Ion.cpp AddMessage calls pass a fixed 150-tick timeout for the
// lightning storm messages (c:263156, c:263634, c:263866).
describe('lightning storm message lifetime (AC-6)', () => {
    test('AC-6 the storm message is added with timeoutTicks 150', () => {
        const { handler, added } = make();
        handler.handleGameEvent({ type: EventType.LightningStormManifest, target: { rx: 1, ry: 1, z: 0 } });
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe('Lightning Storm created.');
        expect(added[0][2]).toBe(150);
    });
});

// Retail CSF_GetString 0x734E60 (c:676770-676786, asm GetStringCSF): a label
// found by bsearch returns its stored string as it is, empty included; a label
// not found returns MISSING:'<label>'. Nothing strips a NOSTR: prefix (the only
// "nostr" in the binary is the -nostr command-line switch, asm:1777472).
describe('action 11 label lookup against a real string table (CSF_GetString 0x734E60)', () => {
    const table = () => new Strings({ 'MISSION:Empty': '', 'MISSION:BuildBase': 'Objective: Find a location to set up base' });
    test('a label present with an empty string shows the empty string, not MISSING', () => {
        const { handler, added } = make(undefined, player, table());
        handler.handleGameEvent(new TriggerTextEvent('MISSION:Empty'));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe('');
    });
    test("a NOSTR: label absent from the table shows MISSING:'NOSTR:...' (no prefix strip)", () => {
        const { handler, added } = make(undefined, player, table());
        handler.handleGameEvent(new TriggerTextEvent('NOSTR:Hello there'));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe("MISSING:'NOSTR:Hello there'");
    });
    test('the lookup ignores case, as bsearch with _strcmpi', () => {
        const { handler, added } = make(undefined, player, table());
        handler.handleGameEvent(new TriggerTextEvent('mission:buildbase'));
        expect(added[0][0]).toBe('Objective: Find a location to set up base');
    });
    test('Strings.get keeps its NOSTR: strip for other callers', () => {
        expect(table().get('NOSTR:Hello')).toBe('Hello');
    });
});

// Retail lists TXT_LIGHTNING_STORM_APPROACHING at launch with the fixed
// 150-tick timeout too (Ion.cpp, c:263156); other super weapons are untouched.
describe('lightning storm launch message (AC-6, launch path)', () => {
    const launch = (target: SuperWeaponType) => ({
        type: EventType.SuperWeaponActivate, target, noSfxWarning: true,
        atTile: { rx: 1, ry: 1, z: 0 }, owner: player,
    });
    test('AC-6 the launch message of a lightning storm is added with timeoutTicks 150', () => {
        const { handler, added } = make();
        handler.handleGameEvent(launch(SuperWeaponType.LightningStorm));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe('TXT_LIGHTNING_STORM_APPROACHING');
        expect(added[0][2]).toBe(150);
    });
    test('a nuclear missile launch lists no message', () => {
        const { handler, added } = make();
        handler.handleGameEvent(launch(SuperWeaponType.MultiMissile));
        expect(added.length).toBe(0);
    });
});

// Task eva-arbitration (yr-port 1.8c): the PlayIndex arguments of each caller (R14).
// Retail action 21 passes (idx, 2, -1) (asm:1267384-1267388); every other caller passes
// (-1, -1), so the line's own evamd Type= and Priority= decide.
describe('EVA caller arguments (1.8c AC-21..AC-23)', () => {
    const spyEva = () => {
        const calls: any[][] = [];
        return { calls, play: (...a: any[]) => { calls.push(a); }, silence: () => undefined };
    };
    test('1.8c AC-21 a TriggerEva event plays its line as an Interrupt', () => {
        const eva = spyEva();
        const { handler } = make(eva);
        handler.handleGameEvent(new TriggerEvaEvent('Mis_xS6_ZofiaGoToTheEast'));
        expect(eva.calls).toEqual([['Mis_xS6_ZofiaGoToTheEast', VoxType.Interrupt]]);
    });
    test('1.8c AC-22 a SuperWeaponActivate event plays its line with no type argument', () => {
        const eva = spyEva();
        const { handler } = make(eva);
        handler.handleGameEvent({
            type: EventType.SuperWeaponActivate, target: SuperWeaponType.IronCurtain, noSfxWarning: false,
            atTile: { rx: 1, ry: 1, z: 0 }, owner: player,
        });
        expect(eva.calls).toEqual([['EVA_IronCurtainActivated']]);
    });
    test('1.8c AC-23 a UnitPromote event of the local player plays EVA_UnitPromoted with no type argument', () => {
        const eva = spyEva();
        const { handler } = make(eva);
        handler.handleGameEvent({ type: EventType.UnitPromote, target: { owner: player, veteranLevel: 'Veteran' } });
        expect(eva.calls).toEqual([['EVA_UnitPromoted']]);
    });
});

// Task eva-mute-silence (yr-port 1.8k): retail SuperClass::Launch calls Silence(<Ready line>) when the
// launching house is the local player (HouseClass::FireSuperWeapon passes `this == HouseClass::Player`
// as isPlayer to ClickFire, which passes it to Launch; 0x4FAE50).
describe('super weapon launch silences its Ready line (1.8k AC-10, AC-11)', () => {
    const silenceEva = () => {
        const silenced: string[] = [];
        return { silenced, play: () => undefined, silence: (n: string) => { silenced.push(n); } };
    };
    const launch = (owner: any, noSfxWarning = false) => ({
        type: EventType.SuperWeaponActivate, target: SuperWeaponType.IronCurtain, noSfxWarning,
        atTile: { rx: 1, ry: 1, z: 0 }, owner,
    });
    test('1.8k AC-10 a launch by the local player silences that type\'s Ready line', () => {
        const eva = silenceEva();
        const { handler } = make(eva);
        handler.handleGameEvent(launch(player));
        expect(eva.silenced).toEqual(['EVA_IronCurtainReady']);
    });
    // Retail Silence lives only in SuperClass::Launch, reached through ClickFire <- FireSuperWeapon; the
    // crate path and the trigger NukeStrike/LightningStrike/IronCurtain executors (noSfxWarning) never
    // reach Launch (trigger nuke builds its bullet directly, asm:1275290-1275313).
    test('1.8k AC-10 a crate or trigger effect (noSfxWarning) silences nothing', () => {
        const eva = silenceEva();
        const { handler } = make(eva);
        handler.handleGameEvent(launch(player, true));
        expect(eva.silenced).toEqual([]);
    });
    // Retail plays the Activated line first, then Silence (Chrono asm:1238260-1238271; nuke 0x6CDC93
    // then 0x6CDCBE). With Ready waiting in the pending slot at a priority >= Activated, PlayIndex
    // drops Activated (slot taken), then Silence removes Ready: neither line ever starts.
    test('1.8k AC-10 the Activated line is played before the silence, so a waiting Ready line blocks it', () => {
        const ini = '[DialogList]\n0=Other\n1=EVA_IronCurtainReady\n2=EVA_IronCurtainActivated\n\n' +
            '[Other]\nRussian=other\n\n[EVA_IronCurtainReady]\nRussian=ready\n\n' +
            '[EVA_IronCurtainActivated]\nRussian=activated\n';
        let clock = 0;
        const handles: { playing: boolean; isPlaying(): boolean; stop(): void }[] = [];
        const sound = {
            getWavFile: (n: string) => ({ n }),
            audioSystem: {
                playWavFile: () => {
                    const h = { playing: true, isPlaying() { return this.playing; }, stop() { this.playing = false; } };
                    handles.push(h);
                    return h;
                },
            },
        };
        let frame: (t: number) => void = () => undefined;
        const renderer = { onFrame: { subscribe: (h: any) => { frame = h; }, unsubscribe: () => undefined } };
        const eva = new Eva(new EvaSpecs(SideType.Nod).readIni(new IniFile(ini)) as any, sound as any, renderer as any, () => clock);
        eva.init();
        const { handler } = make(eva);
        eva.play('Other');
        eva.play('EVA_IronCurtainReady');
        handler.handleGameEvent(launch(player));
        for (let i = 0; i < 10; i++) {
            handles.forEach((h) => { h.playing = false; });
            clock += 501;
            frame(clock);
        }
        expect(eva.playedSounds).toEqual(['other']);
    });
    test('1.8k AC-11 a launch by another player silences nothing', () => {
        const eva = silenceEva();
        const { handler } = make(eva);
        handler.handleGameEvent(launch(sidePlayer(SideType.GDI)));
        expect(eva.silenced).toEqual([]);
    });
});
