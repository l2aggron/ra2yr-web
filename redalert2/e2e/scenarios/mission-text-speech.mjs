// Map actions 11 (Text Trigger) and 21 (Play Speech) on a real mission --
// task mission-text-speech (yr-port 1.8), SPEC-TRIG-28 and SPEC-TRIG-33.
//
// The page opens `/?mission=sov06lmd.map&speed=6`. The scenario cheats nothing:
// it waits, by the game's own ticks, until a trigger fires
// action 11 (`MISSION:DestroyLunarCommand`, tick 3002) and until a speech action (21) has started a
// line, then reads the messages the list received (`__ra2debug.messageLog`,
// recorded from tick 0) and the wav names the EVA started (`__ra2debug.eva.playedSounds`).
//
// Phases, captioned:
//   A  the mission runs at speed 6, opening view framed         AC-8
//   B  wait for the objective text and a speech line            AC-6, AC-7
//   C  the message text and the wav name are read               AC-6, AC-7
//
// Red: take the two `case` arms of TriggerText and TriggerEva out of
// SoundHandler.handleGameEvent; AC-6 and AC-7 fail in one run with E2E_KEEP_GOING=1.
//
// Open retail question: AC-6 relies on `Objective 2` (action 11, MISSION:DestroyLunarCommand) firing by
// itself at tick 3002 and every 3000 ticks while `Objective 1` waits. Whether retail fires it the same
// way is unverified -- that is trigger-engine work (yr-port rows 1.4, 1.9), see SPEC-TRIG-36.
//
// Env: E2E_MTS_MAX_TICKS (default 4500) caps the wait.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'sov06lmd at speed 6: a text trigger lists its CSF objective text and a speech action plays an eva(md) line';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

// Measured on sov06lmd, 8000 ticks with no player action: `Objective 1` (MISSION:BuildBase)
// does not fire. The trigger that does, at tick 3002 and every 3000 ticks after, is
// action 11 with MISSION:DestroyLunarCommand.
const OBJECTIVE = "Objective: Locate and destroy Yuri's Lunar Command Center";
// The Russian column of the 13 action-21 names of sov06lmd (evamd.ini, kflow task brief).
const SPEECH_WAVS = ['csof120', 'xs6so02', 'xs6yu02', 'xs6yu01', 'S06_p02', 'xs6so03', 'xs4yu01', 'xa3yu01',
    'xs3yu05', 'xs6so04', 'csofu43', 'csofu49', 'xs6so01'].map((name) => name.toLowerCase());
const MAX_TICKS = Number(process.env.E2E_MTS_MAX_TICKS ?? 4500);

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission runs');
    // The probes (`messageLog`, `eva.playedSounds`) record from the game's first tick,
    // so a trigger that fires before this scenario starts to look is still seen.
    const start = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        window.__e2eCast = {}; // no spawned cast: the opening view is the scene
        const home = game.map.getStartViewLocation();
        return { tick: game.currentTick, speed: game.speed.value, home: home ? { rx: home.x, ry: home.y } : null };
    });
    const reveal = await revealCast(page, [], { extraTiles: [start.home] });
    const framed = await frameCast(page, [], { extraTiles: [start.home] });
    expect(reveal.clear && framed.visible, 'the opening view is out of the shroud and on screen',
        `shrouded ${reveal.shrouded.join(',')}, zoom ${framed.zoom.got}`);
    await markAction(page, {
        caption: `mission-text-speech: ${mission} at speed ${config.gameSpeed}, tick ${start.tick}\nwaiting for a text trigger and a speech action  AC-8`,
    });
    expect(start.speed === 4, 'AC-8 the game runs at the multiplier of speed 6 (x4, 60 ticks/s)', `game.speed ${start.speed}`);

    section(`B: wait up to ${MAX_TICKS} ticks`);
    await caption(page, `mission-text-speech: waiting (up to tick ${MAX_TICKS}) for the objective text trigger`
        + ` and a speech action line  AC-6 AC-7`);
    const wall0 = Date.now();
    let lastReport = 0;
    let seen;
    for (;;) {
        seen = await page.evaluate((objective) => {
            const debug = window.__ra2debug;
            return {
                tick: debug.game.currentTick,
                text: debug.messageLog.some((m) => m.text === objective),
                voices: debug.eva.playedSounds.length,
            };
        }, OBJECTIVE);
        if ((seen.text && seen.voices > 0) || seen.tick > MAX_TICKS) break;
        if (Date.now() - lastReport > 30000) {
            lastReport = Date.now();
            log(`  tick ${seen.tick}, ${((Date.now() - wall0) / 1000).toFixed(0)} s: text ${seen.text}, voices ${seen.voices}`);
        }
        await page.waitForTimeout(200);
    }

    section('C: what the game showed');
    const result = await page.evaluate(() => ({
        messages: window.__ra2debug.messageLog,
        voices: [...window.__ra2debug.eva.playedSounds],
        tick: window.__ra2debug.game.currentTick,
    }));
    const objective = result.messages.find((m) => m.text === OBJECTIVE) ?? null;
    const voice = result.voices[0] ?? null;
    // Game ticks run at 60 per second at speed 6, so seconds are the tick over 60.
    const sec = (tick) => Number((tick / 60).toFixed(1));
    table('messages', result.messages.map((m) => ({ text: JSON.stringify(m.text), color: m.color, tick: m.tick, seconds: sec(m.tick) })));
    table('voices', result.voices.map((wav) => ({ wav })));
    await caption(page, `mission-text-speech: text ${objective ? `at tick ${objective.tick} (${sec(objective.tick)} s)` : 'MISSING'}, `
        + `EVA ${voice ?? 'MISSING'}, read at tick ${result.tick}  AC-6 AC-7`);
    expect(!!objective, `AC-6 the message list received "${OBJECTIVE}"`,
        `${result.messages.length} messages: ${result.messages.map((m) => JSON.stringify(m.text)).join(' | ')}; tick ${result.tick}`);
    expect(result.voices.some((wav) => SPEECH_WAVS.includes(wav.toLowerCase())),
        'AC-7 the EVA played a line of a sov06lmd speech action',
        `played ${result.voices.join(',') || 'nothing'}; tick ${result.tick}`);
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(2500);
}
