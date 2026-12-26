// gamemd.exe 0x82D028, in MouseCursorType order. Frame numbers index mouse.sha.
const half = 12345;
const full = 54321;

function row(frame: number, count = 1, interval = 0, miniFrame = -1, miniCount = -1, hotX = half, hotY = half) {
    return { frame, count, interval, miniFrame, miniCount, hotX, hotY };
}

function scroll(first: number) {
    return [[half, 0], [full, 0], [full, half], [full, full],
        [half, full], [0, full], [0, half], [0, 0]]
        .map(([x, y], i) => row(first + i, 1, 0, -1, -1, x, y));
}

export const cursorTable = [
    row(0, 1, 0, 1, 1, 0, 0), ...scroll(2), ...scroll(10),
    row(18, 13, 4), row(31, 10, 4, 42, 10), row(41, 1, 0, 52, 1),
    row(53, 5, 4, 63, 5), row(58, 5, 4, 63, 5), row(68, 5, 4, 73, 5),
    row(78, 10, 4, -1, 10), row(88, 1, 0, -1, 1), row(89, 10, 4, 100, 10), row(99, 1, 0, 63, 1),
    row(110, 9, 4), row(119), row(120, 9, 4), row(129, 10, 4), row(139, 10, 4),
    row(149), row(150, 20, 4), row(170, 20, 4), row(190), row(191, 7),
    row(199, 5), row(204, 5), row(209, 5), row(214, 5), row(219, 5),
    row(224, 5), row(229, 5), row(234, 5), row(239, 10), row(249, 10),
    row(259, 10, 0, 516), row(269, 10), row(356), row(279, 20, 4, 514, 1),
    row(299, 10), row(309, 10, 4), row(319, 10, 4, 513, 1), row(329, 10),
    row(339, 6), row(345), row(346, 5), row(357, 12), row(369, 15), row(384),
    row(385), row(386), row(387), row(388), row(389), row(390), row(391), row(392), row(393),
    row(394, 10, 4), row(404, 9, 4, 63, 5), row(413, 9, 4), row(422, 9, 4),
    row(431), row(432), row(433), row(434), row(435, 15, 4),
    row(450, 10, 4, -1, 1), row(460, 10, 4), row(470, 10, 4), row(480, 8, 4),
    row(488, 8, 4, 516), row(496, 8, 4, 515, 1), row(504, 8, 4, 512, 1),
];

const byFrame = new Map(cursorTable.map(cursor => [cursor.frame, cursor]));
// PointerType.Unknown18 names unused art between Iron and CloseWaypoint.
byFrame.set(351, row(351));
for (const cursor of cursorTable) {
    // Orders request minis directly. The first owner of 63 is Attack (five frames).
    const { miniFrame, miniCount, interval, hotX, hotY } = cursor;
    if (miniFrame !== -1 && !byFrame.has(miniFrame)) {
        byFrame.set(miniFrame, row(miniFrame, Math.max(1, miniCount), interval, -1, -1, hotX, hotY));
    }
}

export function cursorForFrame(frame: number) {
    const cursor = byFrame.get(frame);
    if (!cursor) throw new RangeError(`Unknown cursor frame ${frame}`);
    return cursor;
}

export function hotspotOffset(value: number, size: number): number {
    return value === half ? Math.floor(size / 2) : value === full ? size : value;
}
