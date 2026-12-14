import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { EventType } from '@/game/event/EventType';

// Task chrono-screen-effect (yr-port 1.8l), AC-21 and AC-22: trigger action 127 "Chrono Screen Effect for",
// P2 = the frame count (retail 0x6DD8B0 case 127 passes [action+0x90] = params[1] to 0x53B460).
const ACTION = 127;

describe('action 127 (1.8l AC-21, AC-22)', () => {
    test('1.8l AC-21 the reader keeps an action of type 127 with its params[1]', () => {
        const section = new IniFile(`[Actions]\nTRIG=1,${ACTION},0,90,0,0,0,0,A\n`).getSection('Actions') as any;
        const read = (new TriggerReader() as any).readActions(section);
        const action = read.actions.get('TRIG')?.[0];
        expect(read.unknownActionTypes.size).toBe(0);
        expect(action.type).toBe(ACTION);
        expect(action.params[1]).toBe('90');
    });
    test('1.8l AC-22 the executor dispatches one ChronoScreenEffect event with the frame count', () => {
        const dispatched: any[] = [];
        const context = { events: { dispatch: (e: any) => dispatched.push(e) } };
        const action = { triggerId: 'TRIG', index: 0, type: ACTION, params: [0, '90', '0', '0', '0', '0', 0] };
        const executor = new TriggerExecutorFactory().create(action as any, {} as any);
        executor.execute(context as any, [], {} as any);
        expect(dispatched.length).toBe(1);
        expect(dispatched[0].type).toBe(EventType.ChronoScreenEffect);
        expect(dispatched[0].frames).toBe(90);
    });
});
