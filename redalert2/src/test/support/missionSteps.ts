type Targets = { house: string; names: string[]; at?: [number, number] };
type Destroy = Targets & { kind: 'destroy' };
export type Attack = Targets & { kind: 'attack'; unit: string; distance?: number; count?: number };
export type Clear = { kind: 'clear'; house: string; scope?: 'units' | 'buildings'; spare?: string };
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

const brothers: Step[] = [
    { opening: true, id: '0957D3FC', within: 5 },
    { opening: true, id: '0D99DC0C', within: 2000 },
];
const hollywood: Step[] = [
    { opening: true, id: '0B97536C', within: 5 },
    { opening: true, id: '043842DC', within: 1800 },
];
const briefing: Step[] = [
    { opening: true, id: '0D4ED32C', within: 5 },
    { opening: true, id: '0883F17C', within: 760 },
    { opening: true, id: '0883FBAC', within: 235 },
    { opening: true, id: '0883E27C', within: 5 },
    { opening: true, id: '0884076C', within: 190 },
];

export const paths: Record<string, { win: Step[]; lose: Step[]; limitTicks?: number }> = {
    sov03umd: {
        win: [
            ...brothers,
            { id: '0995432C', within: 50,
                action: { kind: 'destroy', house: 'YuriCountry', names: ['YAPPET'], at: [61, 20] } },
            { id: '043F3B9C', within: 160 },
            { id: '092C8A9C', within: 500,
                prepare: { kind: 'clear', house: 'YuriCountry', scope: 'units', spare: 'LTNK' },
                action: { kind: 'attack', house: 'YuriCountry', names: ['LTNK'], unit: 'APOC' } },
            { id: '0BF382DC', within: 55 },
        ],
        lose: [...brothers, { id: '0BEC10EC', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
    all02umd: {
        win: [
            ...hollywood,
            { id: '0CDDD74C', within: 100,
                prepare: { kind: 'clear', house: 'Yuri2', scope: 'buildings' },
                action: { kind: 'clear', house: 'YuriCountry', scope: 'buildings' } },
            { id: '0439850C', within: 10,
                action: { kind: 'destroy', house: 'Yuri3', names: ['YAGRND'], at: [104, 127] } },
            { id: '0439EDBC', within: 10,
                action: { kind: 'destroy', house: 'Yuri3', names: ['YAGRND'], at: [128, 78] } },
            { id: '0439EAAC', within: 10,
                action: { kind: 'destroy', house: 'Yuri3', names: ['YAGRND'], at: [151, 69] } },
            { id: '0439E79C', within: 500,
                action: { kind: 'attack', house: 'Yuri3', names: ['YAGRND'], at: [193, 102], unit: 'SREF', count: 24 } },
            { id: '0C42981C', within: 5 },
            { id: '0CDDECBC', within: 5 },
            { id: '0CDDC22C', within: 160 },
        ],
        lose: [...hollywood, { id: '0460D72C', within: 100, action: { kind: 'sacrifice', enemy: 'YuriCountry' } }],
    },
    sov02smd: {
        limitTicks: 12000, // Timer Hack guards for 605 seconds before the transfer.
        win: [
            ...briefing,
            { id: '08C5EB3C', within: 9500 },
            { id: '0A0C3E5C', within: 500 },
            { id: '0439777C', within: 20,
                action: { kind: 'destroy', house: 'Einstein House', names: ['CALAB'], at: [99, 173] } },
            { id: '0439E1BC', within: 500,
                action: { kind: 'attack', house: 'BadGuy2 House', names: ['GACSPH'], at: [98, 177], unit: 'APOC', count: 24 } },
            { id: '07B14C3C', within: 10 },
            { id: '0A3C3B8C', within: 160 },
        ],
        lose: [...briefing, { id: '07D4D4AC', within: 100, action: { kind: 'sacrifice', enemy: 'BadGuy1 House' } }],
    },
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
