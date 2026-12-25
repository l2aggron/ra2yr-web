export interface LanRelayedBatch {
    tick: number;
    turnId: string;
    actionData: string;
    checkpoint?: { tick: number; hash: number };
}

interface Frozen {
    peerId: string;
    held: number;
    batches: LanRelayedBatch[];
}

export interface Vote {
    type: 'lan-game-vote';
    originId: string;
    round: number;
    kept: string[];
    excluded: Frozen[];
}

export interface Decision {
    type: 'lan-game-drop';
    round: number;
    kept: string[];
    drops: Array<{ peerId: string; fromTick: number; batches: LanRelayedBatch[] }>;
}

export type AgreementMessage = Vote | Decision;
type Freeze = (peerId: string) => Frozen;

// R3-R9, peer-timeout round 3. Arrays follow slot order. A transition returns
// the flood (if any), local votes and decisions in transmission order.
export class LanDropAgreement {
    round = 0;
    kept: string[];
    out = false;
    readonly frozen = new Map<string, Frozen>();
    readonly dropTicks = new Map<string, number>();
    private readonly closed = new Map<string, string[]>();
    private readonly votes = new Map<string, Vote>();
    private readonly future = new Map<number, Map<string, Vote>>();

    constructor(readonly self: string, public members: string[], private readonly turnTicks: number,
        private readonly validVote: (vote: Vote) => boolean = () => true) {
        this.kept = members;
    }

    link(origin: string, closed: string[]): void {
        this.closed.set(origin, closed.slice());
    }

    private matches(id: string): boolean {
        const vote = this.votes.get(id);
        return !!vote && vote.kept.length === this.kept.length && this.kept.every(p => vote.kept.includes(p));
    }

    wait(missing: string[], timeout: boolean, freeze: Freeze): AgreementMessage[] {
        if (this.out) return [];
        const reached = new Set([this.self]);
        for (const src of reached) {
            for (const dst of this.kept) {
                if (!this.closed.get(src)?.includes(dst) && !this.closed.get(dst)?.includes(src)) {
                    reached.add(dst);
                }
            }
        }
        const keep = this.kept.filter(id => id === this.self || (!timeout && reached.has(id)) ||
            // A matching voter may be waiting behind an earlier frozen turn.
            (this.frozen.size ? this.matches(id) : !missing.includes(id)));
        return this.advance(keep, freeze);
    }

    vote(vote: Vote, freeze: Freeze): AgreementMessage[] {
        if (this.out || vote.originId === this.self || vote.round < this.round) return [];
        if (vote.round > this.round) {
            if (!this.future.has(vote.round)) this.future.set(vote.round, new Map());
            return this.record(this.future.get(vote.round)!, vote) ? [vote] : [];
        }
        if (!this.validVote(vote) || !this.record(this.votes, vote)) return [];
        return [vote, ...this.adopt(vote, freeze)];
    }

    private record(map: Map<string, Vote>, vote: Vote): boolean {
        const old = map.get(vote.originId);
        if (old && (old.kept.length <= vote.kept.length || !vote.kept.every(id => old.kept.includes(id)))) return false;
        map.set(vote.originId, vote);
        return true;
    }

    private adopt(vote: Vote, freeze: Freeze): AgreementMessage[] {
        if (!this.kept.includes(vote.originId) || !vote.kept.includes(this.self)) return [];
        return this.advance(this.kept.filter(id => vote.kept.includes(id)), freeze);
    }

    private advance(keep: string[], freeze: Freeze): AgreementMessage[] {
        const result: AgreementMessage[] = [];
        if (keep.length < this.kept.length) {
            for (const id of this.kept) {
                if (!keep.includes(id)) this.frozen.set(id, freeze(id));
            }
            this.kept = keep;
            const vote: Vote = {
                type: 'lan-game-vote', originId: this.self, round: this.round, kept: keep,
                excluded: this.members.filter(id => !keep.includes(id)).map(id => this.frozen.get(id)!),
            };
            this.votes.set(this.self, vote);
            result.push(vote);
            if (keep.length === 1 && this.members.length >= 3) {
                this.out = true;
                return result;
            }
        }
        if (!this.frozen.size || !keep.every(id => this.matches(id))) return result;
        const drops = this.members.filter(id => !keep.includes(id)).map(peerId => {
            const reports = keep.map(id => this.votes.get(id)!.excluded.find(e => e.peerId === peerId)!);
            const held = Math.max(...reports.map(e => e.held));
            const batches = new Map<number, LanRelayedBatch>();
            for (const report of reports) {
                for (const batch of report.batches) {
                    if (batch.tick <= report.held) batches.set(batch.tick, batch);
                }
            }
            return { peerId, fromTick: held + this.turnTicks, batches: [...batches.values()].sort((a, b) => a.tick - b.tick) };
        });
        return result.concat(this.commit({ type: 'lan-game-drop', round: this.round, kept: keep, drops }, freeze));
    }

    decision(sender: string, decision: Decision, freeze: Freeze): AgreementMessage[] {
        if (this.out || !this.kept.includes(sender)) return [];
        if (!decision.kept.includes(this.self)) {
            if (decision.round === this.round || decision.round === this.round - 1) this.out = true;
            return [];
        }
        return decision.round === this.round ? this.commit(decision, freeze) : [];
    }

    private commit(decision: Decision, freeze: Freeze): AgreementMessage[] {
        for (const drop of decision.drops) this.dropTicks.set(drop.peerId, drop.fromTick);
        this.members = this.kept = this.members.filter(id => decision.kept.includes(id));
        this.round++;
        this.frozen.clear();
        this.votes.clear();
        const result: AgreementMessage[] = [decision];
        const pending = this.future.get(this.round);
        if (pending) {
            this.future.delete(this.round);
            for (const id of this.members) {
                const vote = pending.get(id);
                if (!vote || !this.validVote(vote)) continue;
                this.votes.set(id, vote);
                result.push(...this.adopt(vote, freeze));
                if (this.out || this.round !== vote.round) break;
            }
        }
        return result;
    }
}
