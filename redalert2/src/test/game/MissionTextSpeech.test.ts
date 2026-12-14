import { describe, expect, test, spyOn } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';
import { ChannelType } from '@/engine/sound/ChannelType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { TriggerTextEvent } from '@/game/event/TriggerTextEvent';
import { TriggerEvaEvent } from '@/game/event/TriggerEvaEvent';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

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
};
const player = { color: { asHexString: () => '#ff0000' } };

function make(eva: any = { play: () => undefined }, options?: any) {
    const added: any[][] = [];
    const played: any[][] = [];
    const messageList = { addSystemMessage: (...a: any[]) => added.push(a) };
    const sound = { play: (...a: any[]) => played.push(a) };
    const strings = { get: (k: string) => STRINGS[k] ?? k };
    const handler: any = new SoundHandler({}, {}, eva, sound, undefined, messageList, strings, player, options);
    return { handler, added, played };
}

describe('action 11 text trigger (AC-1..AC-3)', () => {
    test('AC-1 the string-table text is added once', () => {
        const { handler, added } = make();
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(added.length).toBe(1);
        expect(added[0][0]).toBe('Objective: Find a location to set up base');
        expect(added[0][1]).toBe(player);
    });
    test('AC-2 an empty or 0 label adds no message and no sound', () => {
        const { handler, added, played } = make();
        for (const label of ['', '0', undefined]) {
            handler.handleGameEvent(new TriggerTextEvent(label));
        }
        expect(added.length).toBe(0);
        expect(played.length).toBe(0);
    });
    test('AC-3 IncomingMessage plays once on the UI channel', () => {
        const { handler, played } = make();
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
        expect(played).toEqual([[SoundKey.IncomingMessage, ChannelType.Ui]]);
    });
    test('AC-3 the replay host plays IncomingMessage zero times (its own message listener plays it)', () => {
        const { handler, added, played } = make(undefined, { playsIncomingMessage: false });
        handler.handleGameEvent(new TriggerTextEvent('MISSION:BuildBase'));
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
