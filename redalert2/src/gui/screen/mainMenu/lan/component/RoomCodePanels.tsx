import React, { useEffect, useRef, useState } from 'react';
import { CODE_PATTERN, normalizeCode } from '../../../../../../signalling/roomCode';
import type { RoomListSession } from '@/network/signalling/RoomListSession';
import type { RoomCodeReason, RoomCodeSession, RoomCodeSnapshot } from '@/network/signalling/RoomCodeSession';

/** "ABC234" -> "ABC 234": two groups of three read and dictate better than six symbols. */
export function groupCode(code: string): string {
    return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function formatRemaining(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** One text per close reason (SPEC-NET-SIG-29). The host sees the wording of its own side. */
export function describeRoomCodeError(reason: RoomCodeReason, role: RoomCodeSnapshot['role']): string {
    switch (reason) {
        case 'no-room':
            return 'No room has this code. Check it with the host.';
        case 'full':
            return 'This room already has two players.';
        case 'expired':
            return role === 'host' ? 'The code expired.' : 'This code expired. Ask the host for a new one.';
        case 'host-gone':
            return 'The host left the room.';
        case 'unreachable':
            return 'Cannot reach the signalling server.';
        default:
            return 'Pairing failed. Try again.';
    }
}

const NO_URL_HINT = 'No room server is set in config.ini. Choose "Paste Text Instead" to use an invite.';

/** Host side: the room code in the status strip of the waiting room. */
export const RoomCodeChip: React.FC<{ session: RoomCodeSession; snapshot: RoomCodeSnapshot; canInvite: boolean }> = ({ session, snapshot, canInvite }) => {
    const [now, setNow] = useState(() => Date.now());
    const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
    useEffect(() => {
        if (snapshot.state !== 'waiting') {
            return;
        }
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [snapshot.state]);
    useEffect(() => setCopy('idle'), [snapshot.code]);

    if (snapshot.state === 'off' || snapshot.state === 'idle') {
        return null;
    }
    const newCode = (
        <button type="button" className="dialog-button" data-lan-action="new-room-code"
            title="Close the current code and open a new one" onClick={() => session.host()}>
            New Code
        </button>
    );
    const copyCode = async () => {
        try {
            await navigator.clipboard.writeText(snapshot.code ?? '');
            setCopy('done');
        }
        catch (error) {
            console.warn('[RoomCodeChip] The browser refused the clipboard write', error);
            setCopy('failed');
        }
    };
    switch (snapshot.state) {
        case 'waiting':
            return (
                <div className="lan-status-chip" data-lan-state="waiting"
                    title="Give this code to the other player. It works for one player and stops working when the time runs out. Players sharing your internet address also see this room in their list.">
                    Code <strong className="lan-room-code" data-lan-output="room-code">{groupCode(snapshot.code ?? '')}</strong>
                    <button type="button" className="dialog-button" data-lan-action="copy-room-code" onClick={() => void copyCode()}>
                        {copy === 'done' ? 'Copied' : copy === 'failed' ? 'Copy failed' : 'Copy'}
                    </button>
                    <span className="lan-hint">{formatRemaining((snapshot.expiresAt ?? now) - now)}</span>
                </div>
            );
        case 'opening':
            return <div className="lan-status-chip tone-warn" data-lan-state="opening">Code: connecting…</div>;
        case 'pairing':
            return <div className="lan-status-chip tone-warn" data-lan-state="pairing">Code: pairing…</div>;
        case 'paired':
            return (
                <div className="lan-status-chip tone-good" data-lan-state="paired" title="The code was used. A free slot can take another player with a new code.">
                    Code used
                    {canInvite ? newCode : null}
                </div>
            );
        default:
            return (
                <div className="lan-status-chip tone-bad" data-lan-state="error">
                    <span data-lan-output="room-code-error">{describeRoomCodeError(snapshot.reason ?? 'failed', 'host')}</span>
                    {snapshot.canRenew && canInvite ? newCode : null}
                </div>
            );
    }
};

/** Guest side: the code field at the top of the join dialog. */
export const RoomCodeJoinPanel: React.FC<{ session: RoomCodeSession; snapshot: RoomCodeSnapshot }> = ({ session, snapshot }) => {
    // A rerender of the screen (window resize) remounts the panel while the session keeps its state.
    const [text, setText] = useState(snapshot.role === 'guest' ? snapshot.code ?? '' : '');
    const input = useRef<HTMLInputElement>(null);
    const off = snapshot.state === 'off';
    const busy = snapshot.state === 'joining' || snapshot.state === 'pairing';
    const valid = CODE_PATTERN.test(text);
    const retry = snapshot.state === 'error' && (snapshot.reason === 'unreachable' || snapshot.reason === 'failed');
    useEffect(() => input.current?.focus(), []);
    // A Join in the room list starts an attempt with its own code: the field shows it, so Retry repeats that attempt.
    // The state is a dependency: a second attempt at the same room must replace text typed in between.
    useEffect(() => {
        if (snapshot.role === 'guest' && snapshot.code) {
            setText(snapshot.code);
        }
    }, [snapshot.role, snapshot.code, snapshot.state]);
    const submit = () => {
        if (valid && !busy && !off) {
            session.join(text);
        }
    };

    let status: { text: string; tone?: string; error?: boolean } | undefined;
    if (off) {
        status = { text: 'Room codes are off.' };
    }
    else if (snapshot.state === 'joining') {
        status = { text: 'Connecting…', tone: 'warn' };
    }
    else if (snapshot.state === 'pairing') {
        status = { text: 'Pairing…', tone: 'warn' };
    }
    else if (snapshot.state === 'paired') {
        status = { text: 'Paired.', tone: 'good' };
    }
    else if (snapshot.state === 'error') {
        status = { text: describeRoomCodeError(snapshot.reason ?? 'failed', 'guest'), tone: 'bad', error: true };
    }

    return (
        <div className="lan-panel" data-lan-state={snapshot.state}>
            <div className="lan-actions lan-room-code-row">
                <label htmlFor="lan-room-code-input"><strong>Room Code</strong></label>
                <input
                    id="lan-room-code-input"
                    ref={input}
                    type="text"
                    className="lan-text-input lan-room-code"
                    spellCheck={false}
                    autoComplete="off"
                    value={text}
                    disabled={off || busy}
                    data-lan-input="room-code"
                    title={off ? NO_URL_HINT : 'The 6-symbol code from the host. Case, spaces and dashes do not matter.'}
                    placeholder="ABC234"
                    onChange={(event) => setText(normalizeCode(event.target.value).slice(0, 6))}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            submit();
                        }
                    }}
                />
                <button type="button" className="dialog-button" data-lan-action="join-by-code"
                    disabled={off || busy || !valid} title={off ? NO_URL_HINT : valid ? 'Join the host\'s room' : 'Enter all 6 symbols first'}
                    onClick={submit}>
                    {retry ? 'Retry' : 'Join'}
                </button>
                <button type="button" className="dialog-button" data-lan-action="cancel-join-by-code"
                    disabled={!busy} style={{ visibility: busy ? 'visible' : 'hidden' }}
                    title="Stop connecting" onClick={() => session.dispose()}>
                    Cancel
                </button>
            </div>
            <div className="lan-room-code-status" role="status">
                {status ? (
                    <span className={status.tone ? `tone-${status.tone}` : undefined}
                        data-lan-output={status.error ? 'room-code-error' : 'room-code-status'}
                        title={off ? NO_URL_HINT : undefined}>
                        {status.text}
                    </span>
                ) : null}
            </div>
        </div>
    );
};

export function RoomListPanel({ list, session, snapshot }: {
    list: RoomListSession;
    session: RoomCodeSession;
    snapshot: RoomCodeSnapshot;
}) {
    const [{ state, rooms }, setList] = useState(list.getSnapshot());
    useEffect(() => {
        list.onChange.subscribe(setList);
        list.start();
        setList(list.getSnapshot());
        return () => {
            list.onChange.unsubscribe(setList);
            list.stop();
        };
    }, [list]);

    if (state === 'off') return null;
    const busy = snapshot.state === 'joining' || snapshot.state === 'pairing';
    const hint = state === 'unavailable' ? 'The room list is not available. Use the room code.'
        : state === 'open' ? 'No open rooms yet. A room on your network shows up here by itself.'
        : 'Looking for rooms...';
    return (
        <div className="lan-panel lan-network-rooms" data-lan-state={state} data-lan-list="network-rooms">
            <strong title="The room server lists rooms that share your internet address. It does not scan the local network.">
                Rooms on your network
            </strong>
            {rooms.length === 0 ? <span className="lan-hint">{hint}</span> : (
                <div className="lan-network-rows">
                    {rooms.map(({ code, name }) => (
                        <div key={code} data-lan-room={code}>
                            <span title={name}>{name}</span>
                            <small>{groupCode(code)}</small>
                            <button type="button" className="dialog-button" data-lan-action="join-listed-room"
                                disabled={busy} onClick={() => session.join(code)}>Join</button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
