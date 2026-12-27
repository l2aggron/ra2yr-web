type Targets = { house: string; names: string[]; at?: [number, number] };
type Destroy = Targets & { kind: 'destroy'; enemy?: string; expected: number; cells?: [number, number][]; spareOne?: true };
export type Attack = Targets & { kind: 'attack'; unit: string; infantry?: true; transport?: 'SAPC'; distance?: number; count?: number };
type Defence = { house: string; at: [number, number]; radius: number };
export type Clear = { kind: 'clear'; house: string; scope?: 'units' | 'buildings' | 'land'; spare?: string } &
    (Defence | { at?: never; radius?: never });
export type Move = { kind: 'move'; house?: string; unit: string; at: [number, number] };
export type Capture = { kind: 'capture'; house: string; names: string[] };
export type Action = Capture | Clear | Move | { kind: 'sacrifice'; scope: 'all' | 'units' | 'buildings'; enemy: string } | Destroy | Attack;
type Preparation = Destroy | Clear | Attack | Extract<Action, { kind: 'sacrifice' }>;
export type Step = {
    id: string;
    within: number;
    after?: number;
    from?: string;
    automatic?: true;
    sale?: string;
    opening?: true;
    defend?: Defence;
    action?: Action;
    prepare?: Preparation | Preparation[];
    // The evacuation cutscenes in Tomb Raided B and Romanov run through victory.
    finalLock?: true;
    repeatLock?: true;
    evacuation?: string;
};

// Steps without an order only wait for the map. Observe both arrivals before the briefing.
const starters: Step[] = [
    { opening: true, id: '0939307C', within: 1 },
    { opening: true, id: '093A04FC', after: 45, from: '0939307C', within: 50 },
    { opening: true, id: '0947BC0C', within: 600 },
    { opening: true, id: '092D8F3C', after: 150, from: '0947BC0C', within: 155 },
    { opening: true, id: '0947B21C', after: 150, from: '092D8F3C', within: 155 },
    { opening: true, id: '0947CB9C', after: 60, from: '0947B21C', within: 65 },
    { opening: true, id: '0947C79C', after: 255, from: '0947CB9C', within: 260 },
];
const fleet: Step[] = [
    { opening: true, id: '09563D6C', after: 1, within: 5 },
    { opening: true, id: '0956358C', after: 45, from: '09563D6C', within: 50 },
    { opening: true, id: '095633BC', after: 45, from: '0956358C', within: 50 },
    { opening: true, id: '095631EC', after: 105, from: '095633BC', within: 110 },
    { opening: true, id: '09564F3C', after: 45, from: '095631EC', within: 50 },
    { opening: true, id: '09564D6C', after: 60, from: '09564F3C', within: 65 },
    ...timers('09564D6C', [
        ['09564B9C', 5], ['095649CC', 10], ['095647FC', 5], ['0956462C', 5],
        ['0956436C', 5], ['0956419C', 5], ['09565F3C', 17], ['09565D6C', 3],
        ['09565B9C', 1], ['095659CC', 1], ['095657FC', 1], ['0956562C', 1],
        ['0956545C', 1], ['0956528C', 1], ['095650BC', 1], ['09566E5C', 1],
        ['0E98EE5C', 1], ['0E98EC8C', 1], ['0E98EABC', 1], ['0E98E8EC', 1],
        ['0E98E71C', 1], ['0E98E54C', 1], ['0E98E37C', 1], ['0E98E1AC', 1],
        ['0E98FF3C', 1], ['0E98FD6C', 1], ['0E98FB9C', 1], ['0E98F9CC', 1],
        ['0E98F7FC', 1], ['0E98F62C', 3],
    ], true),
    { opening: true, id: '0E98F45C', after: 105, from: '0E98F62C', within: 1300 },
];
const welcome: Step[] = [
    { opening: true, id: '0E6BC74C', after: 0, within: 5 },
    { opening: true, id: '0E6BFADC', after: 1395, from: '0E6BC74C', within: 1400 },
];

const brothers: Step[] = [
    { opening: true, id: '0957D3FC', after: 1, within: 5 },
    ...timers('0957D3FC', [
        ['0D1DACFC', 7], ['08C029CC', 15], ['0D1DA24C', 12], ['09AF270C', 70],
        ['09AF146C', 15],
    ], true),
    { opening: true, id: '0D99DC0C', after: 180, from: '09AF146C', within: 2000 },
];
const hollywood: Step[] = [
    { opening: true, id: '0B97536C', after: 0, within: 5 },
    ...timers('0B97536C', [
        ['0930F29C', 0], ['0895FDFC', 27], ['093093FC', 8], ['0930CDEC', 2],
        ['0930C5CC', 17], ['0932705C', 2], ['091B6F3C', 43], ['088509DC', 2],
        ['04384E4C', 12],
    ], true),
    { opening: true, id: '043842DC', after: 30, from: '04384E4C', within: 1800 },
];
const briefing: Step[] = [
    { opening: true, id: '0D4ED32C', within: 5 },
    { opening: true, id: '0883F17C', after: 751, within: 760 },
    { opening: true, id: '0883FBAC', after: 976, within: 235 },
    { opening: true, id: '0883E27C', within: 5 },
    { opening: true, id: '0884076C', after: 180, from: '0883E27C', within: 190 },
];

const tomb: Step[] = [
    { opening: true, id: '088E9F3C', after: 0, within: 5 },
    { opening: true, id: '092600DC', after: 915, from: '088E9F3C', within: 925 },
    { opening: true, id: '00000000', after: 1005, from: '092600DC', within: 1020 },
];
const brain: Step[] = [
    { opening: true, id: '0DE26E5C', after: 0, within: 5 },
    { opening: true, id: '0DE1124C', after: 15, within: 20 },
    { opening: true, id: '094E805C', after: 375, within: 380 },
    { opening: true, id: '0BB2E0FC', after: 570, from: '094E805C', within: 580 },
];
const romanov: Step[] = [
    { opening: true, id: '0931CAFC', after: 0, within: 5 },
    { opening: true, id: '0972D7DC', after: 120, from: '0931CAFC', within: 130 },
    { opening: true, id: '0CCC3B6C', after: 2055, from: '0972D7DC', within: 2070 },
];

export const pending: Record<string, string> = {};

const london: Step[] = [
    { opening: true, id: '09AD534C', after: 106, within: 120 },
    ...timers('09AD534C', [
        ['09AD6A2C', 10], ['048E961C', 11], ['070A410C', 12],
    ], true),
    { opening: true, id: '09ADDB1C', within: 2000 },
    ...timers('09ADDB1C', [['0BDAF1CC', 10]], true),
    ...timers('070A410C', [['09A5D20C', 28]], true),
    ...timers('0BDAF1CC', [['0713041C', 7], ['08F6F03C', 1]], true),
    ...timers('09A5D20C', [['09A5D3DC', 10]], true),
];
// At nine cells Parliament falls before wave four.
const defend: Defence = { house: 'YuriCountry', at: [91, 114], radius: 10 };

function timers(from: string | undefined, chain: [string, number][], opening = false): Step[] {
    return chain.map(([id, seconds], i) => ({
        id, after: seconds * 15, from: i ? chain[i - 1][0] : from,
        within: seconds * 15 + 15, opening: opening ? true : undefined,
    }));
}

const silo = timers(undefined, [
    ['0918703C', 0], ['091603CC', 7], ['08ED86CC', 18], ['09164A7C', 10],
    ['091645BC', 19], ['0916417C', 19], ['091654CC', 18],
], true);
const moon = timers(undefined, [['0923103C', 0], ['09231BFC', 119]], true);
const timeMachine = timers(undefined, [
    ['094B2A9C', 5], ['094BE2BC', 35], ['0D0E096C', 10], ['0D0E024C', 7],
    ['06B6F36C', 3], ['0D0E418C', 7],
], true);

// Camera_Harriers re-enables Camera_Player_Base after Start_Briefing, resetting its timer.
const timeLapse: Step[] = [
    ...timers(undefined, [['0972981C', 0]], true),
    ...timers(undefined, [['0B024E1C', 2]], true),
    ...timers('0972981C', [
        ['0C077BCC', 9], ['0B0246CC', 17], ['0885DE3C', 15], ['0B025F3C', 9],
        ['0B022DEC', 0], ['08A8FBCC', 8], ['08A8E55C', 0], ['08A868EC', 14],
        ['0A81253C', 1], ['0A81491C', 3], ['0A815AFC', 1], ['0A81149C', 15], ['068F215C', 1],
    ], true),
];

/** How an idle player ends: 'lose' must happen inside the control; 'overrun' may, when the enemy razes an undefended base. */
export type IdleResult = 'lose' | 'overrun';

export const paths: Record<string, { win: Step[]; lose: Step[]; pathB?: Step[]; limitTicks?: number; idleResult?: IdleResult }> = {
    all01umd: {
        limitTicks: 6000,
        win: [
            ...timeLapse,
            { id: '096E0AAC', after: 75, within: 500, action: { kind: 'capture', house: 'PowerHouse',
                names: ['CAPOWR01', 'CAPOWR02', 'CAPOWR03', 'CAPOWR04'] } },
            { id: '0691357C', within: 100 },
            ...timers('0691357C', [
                ['0A8E573C', 12], ['0A8EA21C', 5], ['0A8E0E9C', 12], ['089AE11C', 1],
                ['089AE71C', 0], ['089AFC3C', 0], ['067DD4BC', 3], ['0CF0864C', 0],
                ['0693BF3C', 0], ['08AE3E3C', 0], ['085159EC', 0], ['067DD9FC', 1], ['089D5A8C', 0],
            ]),
            { id: '0899832C', within: 15 },
            ...timers('0899832C', [
                ['0B3778EC', 0], ['0692A65C', 0], ['06A1D17C', 0], ['08A6340C', 0],
                ['0692C4AC', 0], ['06A4918C', 0], ['04C23C0C', 0], ['04C230EC', 0],
                ['04C24A8C', 0], ['04C2263C', 0], ['04C19E5C', 0], ['0951879C', 0],
                ['0B8A090C', 1], ['0BD650AC', 50],
            ]),
            { id: '0BD6117C', within: 1800, action: { kind: 'attack', house: 'Confederation',
                names: ['YAPPPT'], at: [46, 69], unit: 'JUMPJET', infantry: true, count: 32 } },
            ...timers('0BD6117C', [['089EC79C', 10]]),
        ],
        lose: [...timeLapse, { id: '08A3E03C', within: 30,
            action: { kind: 'destroy', expected: 1, house: 'Americans', enemy: 'YuriCountry', names: ['CATIME01'], at: [91, 105] } }],
    },
    all06umd: {
        limitTicks: 34000,
        idleResult: 'lose',
        win: [
            ...london,
            ...timers('08F6F03C', [['0BF330EC', 1130], ['0BF31EFC', 20]])
                .map(step => ({ ...step, automatic: true as const })),
            ...timers('0BF31EFC', [
                ['06C160CC', 160], ['095ECF3C', 100], ['095EB2AC', 120], ['095EB0DC', 120],
            ]).map(step => ({ ...step, automatic: true as const, defend })),
            { id: '0CD2E62C', within: 2000, action: { kind: 'clear', house: 'YuriCountry', scope: 'units' } },
            ...timers('0CD2E62C', [
                ['0CD2F42C', 6], ['0E2F6B1C', 20], ['0B913B6C', 27], ['0957813C', 30], ['06C2AAFC', 1],
            ]),
            { id: '07A07B8C', sale: 'YuriCountry', within: 100,
                action: { kind: 'destroy', house: 'YuriCountry', names: ['YACNST', 'YABRCK', 'YAWEAP', 'NACLON', 'YAYARD'], expected: 5 } },
            ...timers('07A07B8C', [['07A0745C', 3]]),
            { id: '06C3694C', within: 1000,
                prepare: { kind: 'clear', house: 'YuriCountry', scope: 'land', spare: 'INIT' },
                action: { kind: 'attack', house: 'YuriCountry', names: ['INIT'], unit: 'JUMPJET', infantry: true, count: 32 } },
            ...timers('06C3694C', [['0BD7E82C', 5]]),
        ],
        lose: [
            ...london,
            ...timers('08F6F03C', [['0BF330EC', 1130], ['0BF31EFC', 20]]),
            { id: '08F91C4C', within: 30, action: { kind: 'destroy', house: 'Neutral', enemy: 'YuriCountry',
                names: ['CALOND04'], at: [91, 114], expected: 1 } },
            ...timers('08F91C4C', [['048BB6BC', 1], ['0BD7FB3C', 2]]),
        ],
    },
    all07smd: {
        win: [
            ...brain,
            // The landing island is 17 water cells from the mainland. Fly from reachable land.
            { id: '07CA72BC', within: 1600,
                prepare: [
                    { kind: 'clear', house: 'Yuri2', scope: 'units' },
                    { kind: 'clear', house: 'YuriCountry', scope: 'units', spare: 'LTNK' },
                ],
                action: { kind: 'attack', house: 'YuriCountry', names: ['LTNK'], unit: 'JUMPJET', infantry: true, count: 32 } },
            { id: '06B9B43C', after: 150, from: '07CA72BC', within: 160 },
        ],
        lose: [...brain, { id: '08ED7A3C', after: 45, from: '0BB2E0FC', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
    },
    all04dmd: {
        win: [
            ...tomb,
            { id: '092711DC', within: 50, action: { kind: 'destroy', expected: 8, house: 'Arabs', names: ['YAPOWR'] } },
            { id: '08A2A46C', within: 20 },
            { id: '08E7DCFC', within: 20 },
            { id: '079F1A6C', after: 225, from: '08E7DCFC', within: 235 },
            { id: '092C67FC', after: 270, from: '079F1A6C', within: 600, evacuation: 'EINS:SHAD' },
            { id: '08877E1C', within: 600,
                prepare: { kind: 'clear', house: 'YuriCountry', spare: 'YACNST' },
                action: { kind: 'attack', house: 'YuriCountry', names: ['YACNST'], unit: 'APOC' } },
            { id: '0682668C', after: 30, from: '08877E1C', within: 40 },
        ],
        pathB: [
            ...tomb,
            { id: '07C9797C', within: 100, action: { kind: 'clear', house: 'YuriCountry', scope: 'buildings' } },
            { id: '092711DC', within: 500,
                prepare: { kind: 'destroy', expected: 8, house: 'Arabs', names: ['YAPOWR'], spareOne: true },
                action: { kind: 'attack', house: 'Arabs', names: ['YAPOWR'], unit: 'APOC' } },
            { id: '07BC56CC', within: 20 },
            { id: '0A2FCF3C', after: 225, from: '07BC56CC', within: 235 },
            { id: '0A2F818C', after: 225, from: '0A2FCF3C', within: 235, finalLock: true, evacuation: 'EINS:SHAD' },
        ],
        lose: [...tomb, { id: '09F7C5BC', within: 150, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
    },
    sov04dmd: {
        limitTicks: 8500,
        // Yuri's tanks reach the base at tick 5000 and end it near tick 10160; the control runs to 10202.
        idleResult: 'overrun',
        win: [
            ...romanov,
            { id: '0921E84C', within: 2300,
                prepare: [
                    { kind: 'destroy', expected: 7, house: 'YuriCountry', names: ['YAPOWR'] },
                    { kind: 'clear', house: 'YuriCountry', scope: 'units' },
                ],
                action: { kind: 'move', unit: 'HTNK', at: [136, 64] } },
            { id: '0C9E79EC', after: 60, from: '0921E84C', within: 70 },
            { id: '0524289C', after: 735, from: '0C9E79EC', within: 750 },
            { id: '0921DEDC', within: 3000,
                prepare: { kind: 'attack', house: 'Special', names: ['YURI'], unit: 'APOC' },
                action: { kind: 'move', unit: 'RMNV', house: 'Germans', at: [103, 18] } },
            { id: '0CA00ABC', after: 0, from: '0921DEDC', within: 10 },
            { id: '0CA0ABDC', within: 900, finalLock: true },
        ],
        lose: [
            ...romanov,
            { id: '094132BC', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } },
            { id: '0921D45C', within: 1000, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } },
        ],
    },
    sov01umd: {
        limitTicks: 13000,
        win: [
            ...timeMachine,
            { id: '0B752F3C', within: 50,
                prepare: [
                    { kind: 'destroy', expected: 2, house: 'Alliance', names: ['GTGCAN'] },
                    { kind: 'destroy', expected: 4, house: 'Americans', names: ['CARRIER', 'DEST'],
                        cells: [[64, 83], [65, 85], [64, 78], [64, 87]] },
                ],
                action: { kind: 'destroy', expected: 1, house: 'Americans', names: ['DEST'], at: [64, 80] } },
            { id: '0D17F50C', within: 3000 },
            { id: '0D17FAAC', within: 1200 },
            ...timers('0D17FAAC', [
                ['0D17876C', 3], ['091B431C', 23],
            ]),
            { id: '0B8A231C', after: 45, from: '091B431C', within: 500 },
            { id: '094A4E1C', within: 50,
                prepare: { kind: 'destroy', expected: 4, house: 'Confederation', names: ['GAPILL'], spareOne: true },
                action: { kind: 'destroy', expected: 1, house: 'Confederation', names: ['GAPILL'] } },
            { id: '0DECD98C', after: 15, from: '094A4E1C', within: 20 },
            ...timers('094A4E1C', [
                ['096012AC', 3],
            ]),
            { id: '094A4ADC', after: 75, from: '094A4E1C', within: 90 },
            { id: '06AF616C', after: 375, from: '096012AC', within: 420 },
            // Let the paradrop land before the time jump moves the army.
            ...timers('094A4ADC', [
                ['079DB44C', 60], ['043DF33C', 3],
            ]),
            { id: '08FC09DC', after: 225, from: '043DF33C', within: 850 },
            { id: '0BDE024C', within: 500, action: { kind: 'capture', house: 'Alliance',
                names: ['GAPOWRA', 'GAPOWRB', 'GAPOWRD', 'GAPOWRE'] } },
            { id: '0951864C', after: 15, from: '0BDE024C', within: 20 },
            { id: '0BDE0ADC', after: 15, from: '0951864C', within: 20 },
            { id: '0BDE287C', after: 105, from: '0951864C', within: 110 },
            { id: '0952ED0C', after: 45, from: '0BDE287C', within: 50 },
            { id: '0C4A628C', after: 75, from: '0952ED0C', within: 80 },
            { id: '0961762C', after: 15, from: '0C4A628C', within: 20 },
            // SP3.7 repeats the camera lock from SP3.2a before SP3.8 releases it.
            { id: '0952E0FC', after: 360, from: '0952ED0C', within: 370, repeatLock: true },
            { id: '0952F87C', after: 930, from: '0952E0FC', within: 940 },
            { id: '0BDE333C', after: 1800, from: '0952F87C', within: 1820 },
            ...timers('0BDE333C', [['0BDE064C', 1], ['0BDC985C', 10], ['0BDCDD0C', 8], ['0937049C', 2]]),
            { id: '0BDCD47C', after: 45, from: '0937049C', within: 1000 },
            ...timers('0BDCD47C', [
                ['095F1B8C', 3], ['090435FC', 10],
            ]),
            { id: '09040ADC', after: 720, from: '090435FC', within: 950 },
            { id: '0962D87C', within: 2400, action: { kind: 'move', unit: 'HTNK', at: [90, 110] } },
            // SP5 replaces Boris after the dinosaurs. The base transfer gives us the landing craft.
            { id: '0439F31C', within: 5 },
            { id: '0439F14C', after: 135, from: '0439F31C', within: 145 },
            { id: '0439CF3C', within: 400 },
            { id: '0439CD6C', after: 45, from: '0439CF3C', within: 50 },
            { id: '0439C90C', after: 105, from: '0439CD6C', within: 110 },
            { id: '0439C73C', after: 120, from: '0439C90C', within: 125 },
            { id: '0439C2DC', after: 150, from: '0439C73C', within: 155 },
            { id: '0C47F71C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['YAPPPT'], at: [39, 69], unit: 'APOC', transport: 'SAPC' } },
            { id: '06B600EC', after: 75, from: '0C47F71C', within: 80 },
        ],
        lose: [
            ...timeMachine,
            { id: '095180BC', within: 50,
                action: { kind: 'destroy', expected: 1, house: 'Neutral', names: ['CATIME01'], at: [142, 96] } },
            { id: '06B602BC', after: 225, from: '095180BC', within: 240 },
        ],
    },
    sov03umd: {
        limitTicks: 6500,
        win: [
            ...brothers,
            { id: '09A29C5C', within: 50,
                action: { kind: 'destroy', expected: 1, house: 'BadGuy1', names: ['NAPSYB'], at: [47, 94] } },
            { id: '099E9D1C', within: 1000 },
            ...timers('099E9D1C', [
                ['0C5E6AEC', 3], ['099E9B4C', 8], ['0DE526AC', 5], ['099E997C', 25],
                ['0BD31ABC', 30], ['0BBDB3EC', 45], ['0BBDB21C', 16], ['0BBDBF3C', 18],
            ]),
            { id: '0F189D9C', after: 120, from: '0BBDBF3C', within: 3500 },
            { id: '0CC121AC', after: 150, from: '0F189D9C', within: 160 },
            { id: '0995432C', sale: 'YuriCountry', within: 50,
                action: { kind: 'destroy', expected: 1, house: 'YuriCountry', names: ['YAPPET'], at: [61, 20] } },
            { id: '043F3B9C', after: 150, from: '0995432C', within: 160 },
            { id: '092C8A9C', within: 500,
                prepare: { kind: 'clear', house: 'YuriCountry', scope: 'units', spare: 'INIT' },
                action: { kind: 'attack', house: 'YuriCountry', names: ['INIT'], unit: 'APOC' } },
            { id: '0BF382DC', after: 45, from: '092C8A9C', within: 55 },
        ],
        lose: [...brothers, { id: '0BEC10EC', within: 100,
            prepare: { kind: 'sacrifice', scope: 'buildings', enemy: 'YuriCountry' },
            action: { kind: 'sacrifice', scope: 'units', enemy: 'YuriCountry' } }],
    },
    all02umd: {
        win: [
            ...hollywood,
            { id: '0CDDD74C', within: 100,
                prepare: { kind: 'clear', house: 'Yuri2', scope: 'buildings' },
                action: { kind: 'clear', house: 'YuriCountry', scope: 'buildings' } },
            { id: '0439850C', within: 10,
                action: { kind: 'destroy', expected: 1, house: 'Yuri3', names: ['YAGRND'], at: [104, 127] } },
            { id: '0439EDBC', within: 10,
                action: { kind: 'destroy', expected: 1, house: 'Yuri3', names: ['YAGRND'], at: [128, 78] } },
            { id: '0439EAAC', within: 10,
                action: { kind: 'destroy', expected: 1, house: 'Yuri3', names: ['YAGRND'], at: [151, 69] } },
            { id: '0439E79C', within: 500,
                action: { kind: 'attack', house: 'Yuri3', names: ['YAGRND'], at: [193, 102], unit: 'SREF', count: 24 } },
            { id: '0C42981C', within: 5 },
            { id: '0CDDECBC', within: 5 },
            { id: '0CDDC22C', after: 150, from: '0CDDECBC', within: 160 },
        ],
        lose: [...hollywood, { id: '0460D72C', after: 75, within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
    },
    sov02smd: {
        limitTicks: 12000, // Timer Hack guards for 605 seconds before the transfer.
        win: [
            ...briefing,
            { id: '08C5EB3C', after: 9075, from: '0A0C334C', automatic: true, within: 9500 },
            { id: '0A0C3E5C', automatic: true, within: 500 },
            { id: '0439777C', within: 20,
                action: { kind: 'destroy', expected: 1, house: 'Einstein House', names: ['CALAB'], at: [99, 173] } },
            { id: '0439E1BC', within: 500,
                action: { kind: 'attack', house: 'BadGuy2 House', names: ['GACSPH'], at: [98, 177], unit: 'APOC', count: 24 } },
            { id: '07B14C3C', within: 10 },
            { id: '0A3C3B8C', after: 150, from: '07B14C3C', within: 160 },
        ],
        lose: [...briefing, { id: '07D4D4AC', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'BadGuy1 House' } }],
    },
    sov07tmd: {
        win: [
            ...starters,
            { id: '0B0A52BC', within: 500,
                action: { kind: 'attack', house: 'BadGuy1 House', names: ['CATRAN03'], at: [65, 67], unit: 'APOC', count: 32 } },
            { id: '0B0A72AC', after: 45, from: '0B0A52BC', within: 50 },
            { id: '0B0A4B9C', after: 135, from: '0B0A72AC', within: 140 },
        ],
        lose: [...starters, { id: '05FD863C', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'BadGuy1 House' } }],
    },
    sov05umd: {
        win: [
            ...fleet,
            { id: '0ED70C8C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['YAYARD'], at: [136, 149], unit: 'SUB', count: 24 } },
            { id: '08711D8C', after: 45, from: '0ED70C8C', within: 50 },
            { id: '08713CBC', after: 30, from: '08711D8C', within: 35 },
            { id: '087110CC', after: 30, from: '08713CBC', within: 35 },
            { id: '08711B7C', after: 105, from: '087110CC', within: 110 },
            { id: '043AB44C', after: 75, from: '08711B7C', within: 80 },
            { id: '043A42BC', after: 75, from: '043AB44C', within: 80 },
            { id: '094429EC', after: 525, from: '043A42BC', within: 530 },
        ],
        lose: [...fleet, { id: '09442BBC', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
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
        lose: [...welcome, { id: '068969FC', within: 100, action: { kind: 'sacrifice', scope: 'buildings', enemy: 'BadGuy1 House' } }],
    },
    all03umd: {
        win: [
            ...silo,
            { id: '0C61D62C', within: 500,
                action: { kind: 'attack', house: 'YuriCountry', names: ['NAMISL'], at: [48, 89], unit: 'SREF', distance: 4, count: 32 } },
            { id: '0C61D87C', after: 150, from: '0C61D62C', within: 165 },
        ],
        lose: [...silo, { id: '0BE20ACC', after: 15, within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
    },
    sov06lmd: {
        win: [
            ...moon,
            { id: '08B8E03C', within: 32,
                action: { kind: 'destroy', expected: 9, house: 'Americans', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BE205C', within: 32,
                action: { kind: 'destroy', expected: 7, house: 'Alliance', names: ['YABRCK', 'YAWEAP', 'YAPOWR'] } },
            { id: '08BEB06C', within: 500,
                prepare: { kind: 'destroy', expected: 16, house: 'YuriCountry', names: ['YABRCK', 'YACNST', 'YAWEAP', 'YAPOWR'] },
                action: { kind: 'attack', house: 'YuriCountry', names: ['YACOMD'], unit: 'APOC' } },
            { id: '0907E1DC', within: 2 },
            { id: '09078A2C', after: 900, from: '0907E1DC', sale: 'YuriCountry', within: 905 },
            { id: '0B1EE03C', after: 0, from: '09078A2C', within: 2 },
            { id: '068847BC', after: 120, from: '0B1EE03C', within: 125 },
        ],
        lose: [...moon, { id: '0B1E809C', within: 100, action: { kind: 'sacrifice', scope: 'all', enemy: 'YuriCountry' } }],
    },
};

export const missionMaps = Object.keys(paths);
