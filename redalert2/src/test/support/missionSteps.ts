type Targets = { house: string; names: string[]; at?: [number, number] };
type Destroy = Targets & { kind: 'destroy' };
export type Attack = Targets & { kind: 'attack'; unit: string; distance?: number; count?: number };
export type Clear = { kind: 'clear'; house: string; spare?: string };
export type Move = { kind: 'move'; unit: string; at: [number, number] };
export type Action = Clear | Move | { kind: 'sacrifice'; enemy: string } | Destroy | Attack;
export type Step = { id: string; within: number; opening?: true; action?: Action; prepare?: Destroy | Clear };

// Steps without an order only wait for the map. Observe both arrivals before the briefing.
const starters: Step[] = [
    { opening: true, id: '0939307C', within: 1 },
    { opening: true, id: '093A04FC', within: 50 },
    { opening: true, id: '0947BC0C', within: 600 },
    { opening: true, id: '092D8F3C', within: 155 },
    { opening: true, id: '0947B21C', within: 155 },
    { opening: true, id: '0947CB9C', within: 65 },
    { opening: true, id: '0947C79C', within: 260 },
];
const fleet: Step[] = [
    { opening: true, id: '09563D6C', within: 5 },
    { opening: true, id: '0956358C', within: 50 },
    { opening: true, id: '095633BC', within: 50 },
    { opening: true, id: '095631EC', within: 110 },
    { opening: true, id: '09564F3C', within: 50 },
    { opening: true, id: '09564D6C', within: 65 },
    { opening: true, id: '0E98F45C', within: 1300 },
];
const welcome: Step[] = [
    { opening: true, id: '0E6BC74C', within: 5 },
    { opening: true, id: '0E6BFADC', within: 1400 },
];

export const paths: Record<string, { win: Step[]; lose: Step[] }> = {
    sov07tmd: {
        win: [
            ...starters,
            { id: '0B0A52BC', within: 500,
                action: { kind: 'attack', house: 'BadGuy1 House', names: ['CATRAN03'], at: [65, 67], unit: 'APOC', count: 32 } },
            { id: '0B0A72AC', within: 50 },
            { id: '0B0A4B9C', within: 140 },
        ],
        lose: [...starters, { id: '05FD863C', within: 100, action: { kind: 'sacrifice', enemy: 'BadGuy1 House' } }],
    },
    sov05umd: {
        win: [
            ...fleet,
            { id: '0ED70C8C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['YAYARD'], at: [136, 149], unit: 'SUB', count: 24 } },
            { id: '08711D8C', within: 50 },
            { id: '08713CBC', within: 35 },
            { id: '087110CC', within: 35 },
            { id: '08711B7C', within: 110 },
            { id: '043AB44C', within: 80 },
            { id: '043A42BC', within: 80 },
            { id: '094429EC', within: 530 },
        ],
        lose: [...fleet, { id: '09442BBC', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
    all05umd: {
        win: [
            ...welcome,
            { id: '0689427C', within: 100, action: { kind: 'clear', house: 'BadGuy1 House' } },
            { id: '09374A1C', within: 500,
                prepare: { kind: 'clear', house: 'BadGuy2 House', spare: 'YACNST' },
                action: { kind: 'attack', house: 'BadGuy2 House', names: ['YACNST'], unit: 'SREF', count: 24 } },
            { id: '093759FC', within: 2 },
        ],
        lose: [...welcome, { id: '068969FC', within: 100, action: { kind: 'sacrifice', enemy: 'BadGuy1 House' } }],
    },
    all03umd: {
        win: [
            { id: '0C61D62C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['NAMISL'], at: [48, 89], unit: 'SREF', distance: 4, count: 32 } },
            { id: '0C61D87C', within: 165 },
        ],
        lose: [{ id: '0BE20ACC', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
    sov06lmd: {
        win: [
            { id: '08B8E03C', within: 32,
                action: { kind: 'destroy', house: 'Americans', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BE205C', within: 32,
                action: { kind: 'destroy', house: 'Alliance', names: ['YABRCK', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BEB06C', within: 500,
                prepare: { kind: 'destroy', house: 'YuriCountry', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] },
                action: { kind: 'attack', house: 'YuriCountry', names: ['YACOMD'], unit: 'APOC' } },
            { id: '0907E1DC', within: 2 },
            { id: '09078A2C', within: 905 },
            { id: '0B1EE03C', within: 2 },
            { id: '068847BC', within: 125 },
        ],
        lose: [{ id: '0B1E809C', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
};

export const missionMaps = Object.keys(paths);
