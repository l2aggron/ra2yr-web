import { GameSpeed } from '@/game/GameSpeed';

// The LAN lockstep turn schedule (yr-port 8.3b, task input-delay): turns are
// `turnTicks` long, and the actions a peer dequeues on boundary tick T run on
// tick T + inputDelayTicks on every peer. The host decides both before tick 0
// and sends them in the launch descriptor (kflow/wiki/input-delay-research.md
// § 3, P-1..P-4). Retail citations are lines of the 1.001 decompile
// (kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c).

export interface LanTurnSchedule {
    /** Ticks per turn; turns are sent, awaited and executed only on multiples of it. */
    turnTicks: number;
    /** Ticks between the boundary tick that dequeues an action and the tick that executes it. */
    inputDelayTicks: number;
}

/**
 * Retail FrameSendRate of a LAN game: the LAN lobby host sets FSR = 5 (c:399430,
 * c:399201) and protocol 2 sends, waits and executes only on frames that are a
 * multiple of it (c:485443-485446).
 */
export const LAN_TURN_TICKS = 5;

/** Retail floor of MaxAhead: 3 x FSR (c:485386-485392). */
const INPUT_DELAY_FLOOR_TURNS = 3;
/** Retail ceiling of MaxAhead: FSR x ((FSR + 249) / FSR), 250 frames at FSR 5 (c:485386-485392). */
const INPUT_DELAY_CEILING_TICKS = 250;

function roundUpTo(value: number, step: number): number {
    return step * Math.ceil(value / step);
}

/** Ticks per second of a lobby game speed (0..6), as the match runs it. */
export function ticksPerSecondOfGameSpeed(gameSpeed: number): number {
    return GameSpeed.computeGameSpeed(gameSpeed) * GameSpeed.BASE_TICKS_PER_SECOND;
}

/**
 * The fixed input delay of a match: `max(3 x FSR, roundup_FSR(tps x RT / 2000))`, at
 * most 250 ticks. Retail's master computes `fps x RT / 120` (c:485383); with RT in
 * 1/60 s that is half the round trip in frames, the one-way delay, which is what
 * `tps x RTms / 2000` gives in milliseconds. Above the floor the formula acts only
 * for a round trip above ~0.5 s at 60 ticks per second.
 * ceiling: the unit of retail's Response_Time() in 1.001 was not read (research O-1;
 * the lead says 16 ms units from timeGetTime() >> 4). If it is not 1/60 s, the
 * divisor 2000 changes; the floor keeps every link under ~0.5 s at 15 ticks either way.
 * ceiling: fixed for the match. Retail's master re-decides it every 256 frames with
 * event TIMING 0x20 (c:485238-485416) and opens at max(10, ...) (c:399434-399445);
 * both are queue row 8.3g net-timing-event.
 */
export function computeInputDelayTicks(ticksPerSecond: number, roundTripMillis: number, turnTicks = LAN_TURN_TICKS): number {
    const oneWayTicks = (ticksPerSecond * roundTripMillis) / 2000;
    // No sample yet (0), or a speed or round trip that is not a number: the floor applies.
    const measuredTicks = Number.isFinite(oneWayTicks) && oneWayTicks > 0 ? roundUpTo(oneWayTicks, turnTicks) : 0;
    const delay = Math.max(INPUT_DELAY_FLOOR_TURNS * turnTicks, measuredTicks);
    return Math.min(delay, roundUpTo(INPUT_DELAY_CEILING_TICKS, turnTicks));
}

/** The schedule before task input-delay: a turn every tick, executed on the tick it is sent for. */
export const LAN_SINGLE_TICK_SCHEDULE: Readonly<LanTurnSchedule> = { turnTicks: 1, inputDelayTicks: 0 };

/** What the host launches: the seats that play (humans and AI, observers excluded) and the peers that send turns. */
export interface LanMatchSeats {
    combatantSeats: number;
    peerCount: number;
}

/**
 * The schedule of a LAN match, from the host's speed and its worst average round trip.
 * The host decides alone, like retail's master (R-9, c:485238).
 * ceiling: only a match of two seats and at most two peers gets the delayed schedule. With three
 * or more peers and k > 0, a peer X can execute a boundary turn that the control peer later
 * rewrites with a drop list (LanMatchSession.refreshLocalControlTurns), so a quit splits the
 * match. Such a match keeps one-tick turns and no delay, as before this task. Upgrade path:
 * queue row 8.3f (K-1), a drop decided on an agreed tick, then lift this guard.
 */
export function decideLanTurnSchedule(gameSpeed: number, worstRoundTripMillis: number, seats: LanMatchSeats): LanTurnSchedule {
    if (seats.combatantSeats !== 2 || seats.peerCount > 2) {
        return { ...LAN_SINGLE_TICK_SCHEDULE };
    }
    return {
        turnTicks: LAN_TURN_TICKS,
        inputDelayTicks: computeInputDelayTicks(ticksPerSecondOfGameSpeed(gameSpeed), worstRoundTripMillis, LAN_TURN_TICKS),
    };
}

/**
 * A schedule received from the network is untrusted: it is accepted only as one the host can
 * decide, the single-tick schedule (1, 0) or turns of `LAN_TURN_TICKS` with a delay that is a
 * whole number of turns between the retail floor (3 turns) and the ceiling (250 ticks).
 */
export function isValidTurnSchedule(value: unknown): value is LanTurnSchedule {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const { turnTicks, inputDelayTicks } = value as { turnTicks?: unknown; inputDelayTicks?: unknown };
    if (turnTicks === LAN_SINGLE_TICK_SCHEDULE.turnTicks && inputDelayTicks === LAN_SINGLE_TICK_SCHEDULE.inputDelayTicks) {
        return true;
    }
    return turnTicks === LAN_TURN_TICKS &&
        typeof inputDelayTicks === 'number' && Number.isInteger(inputDelayTicks) &&
        inputDelayTicks % LAN_TURN_TICKS === 0 &&
        inputDelayTicks >= INPUT_DELAY_FLOOR_TURNS * LAN_TURN_TICKS &&
        inputDelayTicks <= roundUpTo(INPUT_DELAY_CEILING_TICKS, LAN_TURN_TICKS);
}
