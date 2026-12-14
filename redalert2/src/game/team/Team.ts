import { ObjectType } from "@/engine/type/ObjectType";
import type { TeamType } from "@/game/team/TeamTypes";
import { actionHouse, houseOfType, type TriggerHouse } from "@/game/trigger/triggerHouse";
import { pushHashString } from "@/util/math";

/**
 * TeamClass of retail gamemd.exe 1.001: a live team made from a TeamType (yr-port 1.6b-1).
 * This file holds creation (CreateTeam 0x6F09C0 and the constructor 0x6E8A90), the member list
 * (AddMember 0x6EA500, the join test 0x6EA610, LiberateMember 0x6EA870), the count (0x6EA3E0),
 * recruitment (0x6EAA90), the parts of TeamClass::Update 0x6E9140 that are not the script
 * stepper, and the destructor 0x6E8DE0. The stepper and its gates are row 1.6c; the team centre,
 * the regroup cell and the orders a member gets on leaving are row 1.6b-2.
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-10..21, -44..-50. `c:N` and `asm:N` are lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c and .asm.
 */

/** What a team reads of a house (Player satisfies it). */
export interface TeamHouse extends TriggerHouse {
    isAi: boolean;
    isInPlayerControl: boolean;
    readonly isNeutral: boolean;
    getOwnedObjectsByType(type: ObjectType, includeLimbo?: boolean): readonly any[];
}

/** What a team reads and writes of a member (Techno satisfies it). */
export interface TeamMember {
    readonly id: number;
    readonly name: string;
    readonly type: ObjectType;
    owner: TeamHouse | undefined;
    isDestroyed: boolean;
    isSpawned: boolean;
    limboData?: unknown;
    healthTrait?: { getHitPoints(): number };
    rules: { passengers?: number };
    /** The map tag the object carries (ObjectClass+0x34). */
    tag?: unknown;
    /** FootClass+0x5D4: the team the object is a member of. */
    team?: Team;
    /** +0x214: Group. */
    teamGroup: number;
    /** +0x421: the Recruitable mark A of a map line. */
    recruitableA: boolean;
    /** +0x422: the Recruitable mark B; AddMember writes AreTeamMembersRecruitable here. */
    recruitableB: boolean;
    /** +0x689: the member has reached the team (SPEC-TEAM-45). */
    teamInitiated: boolean;
    position: { getMapPosition(): { x: number; y: number } | undefined };
    transportTrait?: { units: readonly any[] };
}

/** A map tile as the team holds it (CellClass). */
export interface TeamTile {
    rx: number;
    ry: number;
}

/** What a team reads of the game (Game satisfies it). */
export interface TeamGame {
    /** The retail TeamClass vector, in creation order. */
    teams: Team[];
    isCampaign: boolean;
    currentTick: number;
    teamData?: { readonly teamTypes: readonly TeamType[] };
    rules: {
        general: { dissolveUnfilledTeamDelay: number };
        findCountryByName(text: string): string | undefined;
        getCountryNames(): string[];
    };
    map: {
        getTags(): readonly { id: string }[];
        getWaypoint(n: number): { rx: number; ry: number } | undefined;
        getTileAtWaypoint(n: number): TeamTile | undefined;
    };
    getAllPlayers(): readonly any[];
}

/** The six member counts of TeamClass+0x88: one per TaskForce entry. */
const ENTRY_SLOTS = 6;
/** The group a team takes candidates of any group from (0x6EAA90 c:618801). */
const ANY_GROUP = -2;
/** Squared-distance penalty of a candidate of another group (c:618803-618804). */
const OTHER_GROUP_PENALTY = 12800;
/** Script action 8, Unload: a member with mark B off may join while it runs (c:618567-618568). */
const UNLOAD_ACTION = 8;
/** Action house values 4475..4482: the house on start location 0..7 (triggerHouse.ts). */
const START_LOCATION_HOUSE_FIRST = 4475;

/**
 * HouseClass::IsHumanControlled 0x50B730 (c:225012-225021): the human flag (+0x1EC); in a
 * campaign also PlayerControl (+0x1ED). The spec cited 0x50B6F0 before 1.6b-1; that is
 * ControlledByPlayer.
 * +0x1EC is 0 from the constructor (c:207841) and set to 1 only for a session player
 * (c:537823) and the campaign player house (c:539893), so a neutral house is not human. The
 * port's skirmish `@@NEUTRAL@@` house has `isAi` false, hence the `isNeutral` test.
 */
export function isHumanControlled(house: TeamHouse, isCampaign: boolean): boolean {
    return (!house.isAi && !house.isNeutral) || (isCampaign && house.isInPlayerControl);
}

/**
 * The owner of a team made with no house passed: the TeamType's `House=` (+0xC4), or the house
 * its placeholder names (+0xC8, IsSpecialType / FindOwnerHouse, c:623313-623318).
 * `<Player @ A>`..`<Player @ H>` is the house on start location 0..7, as action house values
 * 4475..4482; `<none>` and a name no HouseType has give no house; any other name is the first
 * house of that HouseType (0x502D30).
 * ceiling: retail resolves `House=` once, at the TeamType read, and an unresolvable text there
 * keeps the owner of an earlier read (c:623844); the port resolves the last text when the team is
 * made. Upgrade path: resolve in the TeamType reader once the houses exist before the read.
 */
export function resolveTeamOwner(game: TeamGame, type: TeamType): TeamHouse | undefined {
    const name = type.houseName;
    if (name === null || name.toLowerCase() === "<none>") {
        return undefined;
    }
    const players = game.getAllPlayers() as TeamHouse[];
    const slot = /^<Player @ ([A-H])>$/i.exec(name);
    if (slot) {
        const index = slot[1].toUpperCase().charCodeAt(0) - 65;
        return actionHouse(START_LOCATION_HOUSE_FIRST + index, { house: undefined, eventHouse: undefined }, players);
    }
    const country = game.rules.findCountryByName(name);
    if (country === undefined) {
        return undefined;
    }
    return houseOfType(game.rules.getCountryNames().indexOf(country), players);
}

/**
 * TeamTypeClass::CreateTeam 0x6F09C0 (c:623308-623342). The owner is `house`, else the TeamType's
 * (resolveTeamOwner); none means no team. Unless `knowWhatImDoing` (the global IKnowWhatImDoing,
 * which trigger action 4 raises around its call, asm:1267616-1267629), `Max` of 0 or more caps the
 * live teams: in a campaign the TeamType's live instances (+0xDC), in any other mode the teams of
 * this TeamType that this house owns (0x5095D0, c:223295-223317).
 */
export function createTeam(game: TeamGame, type: TeamType, house?: TeamHouse, knowWhatImDoing = false): Team | undefined {
    const owner = house ?? resolveTeamOwner(game, type);
    if (!owner) {
        return undefined;
    }
    if (!knowWhatImDoing && type.max >= 0) {
        const live = game.isCampaign
            ? type.liveInstances
            : game.teams.filter((team) => team.type === type && team.owner === owner).length;
        if (live >= type.max) {
            return undefined;
        }
    }
    return new Team(game, type, owner);
}

/** squared 2D distance in int32, as Math::DistSq2D 0x5F6560 (c:419716-419729). */
function distSq(obj: TeamMember, x: number, y: number): number {
    const position = obj.position.getMapPosition();
    const dx = (((position?.x ?? 0) | 0) - x) | 0;
    const dy = (((position?.y ?? 0) | 0) - y) | 0;
    return (Math.imul(dx, dx) + Math.imul(dy, dy)) | 0;
}

export class Team {
    readonly type: TeamType;
    /** +0x2C. */
    readonly owner: TeamHouse;
    /** +0x50: the frame of the constructor. */
    readonly creationTick: number;
    /** +0x34: the team's zone cell; the waypoint tile from the constructor. */
    zone: TeamTile | undefined;
    /** +0x70: the tag its members carry. */
    tag: { id: string } | undefined;
    /** +0x88: members per TaskForce entry. */
    readonly counts: number[] = new Array(ENTRY_SLOTS).fill(0);
    /** +0x48: the member total. */
    total = 0;
    /** ScriptClass+0x2C of the team's script (+0x28): the current line, -1 before the first. */
    cursor = -1;
    /** +0x54 and the FootClass+0x5D8 links: the member list, head first. */
    readonly members: TeamMember[] = [];
    /** The team object was deleted (the port keeps the JS object; retail frees it). */
    isDestroyed = false;

    // The flags of +0x74..+0x84 that 1.6b-1 reads or writes; the rest stay 0 from the constructor.
    /** +0x76: GuardSlower wrote "not under strength" here (0x6EA3E0 c:618427-618433). */
    guardSlowerReady = false;
    /** +0x77: forced active; nothing in 1.6b-1 sets it. */
    isForcedActive = false;
    /** +0x78: the team has once been at full strength. */
    isHasBeen = false;
    /** +0x79. */
    isFullStrength = false;
    /** +0x7A: on from the constructor. */
    isUnderStrength = true;
    /** +0x7B: the under-strength verdict changed at a count. */
    isReforming = false;
    /** +0x7D: the member list changed, so the next update counts first. On from the constructor. */
    needsCount = true;
    /** +0x7E: set with +0x7D. */
    justAltered = false;
    /** +0x7F: the script runs. */
    isRunning = false;
    /** +0x80: on from the constructor. */
    stepCompleted = true;

    /**
     * The constructor 0x6E8A90 (c:617150-617276): the flags of SPEC-TEAM-12, the team at the end
     * of the vector (c:617193-617203), the six counts 0 (c:617248), the zone on the waypoint cell
     * (c:617255-617258), +0xDC + 1 (c:617260), the tag (c:617261-617268), the cursor at -1
     * (c:617269-617271).
     * ceiling: retail gives the team a new tag instance of the TagType (+0x70); the port holds
     * the map tag of that id. The trigger manager collects its targets once, in `init`, so a
     * member that carries the tag is not a trigger target, and a member whose map tag AddMember
     * replaced stays a target of its old tag (retail's SetReference c:618500 detaches it).
     * Upgrade path: tag instances with their own trigger set, when row 1.7 needs a team tag to fire.
     * ceiling: `IsBaseDefense` (+0xF6) raises a house counter (+0x566C, c:617253-617254); row 3.4.
     */
    constructor(readonly game: TeamGame, type: TeamType, owner: TeamHouse) {
        this.type = type;
        this.owner = owner;
        this.creationTick = game.currentTick;
        game.teams.push(this);
        if (type.waypoint !== -1) {
            this.zone = game.map.getTileAtWaypoint(type.waypoint);
        }
        type.liveInstances++;
        if (type.tagName !== null) {
            // ceiling: exact id match; retail finds the TagType with `_strcmpi`. Stock tag ids are digits.
            this.tag = game.map.getTags().find((tag) => tag.id === type.tagName);
        }
    }

    /** The flags of +0x74..+0x84 as bits, bit = offset - 0x74 (the hash and AC-8 read it). */
    flagMask(): number {
        const bits: [boolean, number][] = [
            [this.guardSlowerReady, 0x76], [this.isForcedActive, 0x77], [this.isHasBeen, 0x78],
            [this.isFullStrength, 0x79], [this.isUnderStrength, 0x7a], [this.isReforming, 0x7b],
            [this.needsCount, 0x7d], [this.justAltered, 0x7e], [this.isRunning, 0x7f], [this.stepCompleted, 0x80],
        ];
        return bits.reduce((mask, [on, offset]) => (on ? mask | (1 << (offset - 0x74)) : mask), 0);
    }

    /** The index of the first TaskForce entry of the object's type, or the entry count. */
    private entryOf(obj: TeamMember): number {
        const entries = this.type.taskForce?.entries ?? [];
        const index = entries.findIndex((entry) => entry.type === obj.type && entry.typeName === obj.name);
        return index === -1 ? entries.length : index;
    }

    /**
     * The join test 0x6EA610 (c:618531-618580), its identified tests in retail order. `entry` is
     * the entry index the test writes back through its pointer argument (c:618544-618556), or
     * undefined when it returns before the search. `force` is AddMember's third argument.
     * ceiling: five tests are not identified and pass here: Team::AllMembersValid with the
     * aircraft-type +0xE0D exception (c:618541-618542), the mission test 0x5B36E0 on vtable
     * +0x184 (c:618557-618562), 0x4E0080 and 0x70FEB0 (c:618571-618572), the fields +0x2E4
     * (c:618573, c:618579), +0x2B0 (c:618580) and the aircraft dock test (c:618575-618577).
     * Upgrade path: row 1.6b-2.
     */
    private validate(obj: TeamMember, force: boolean): { ok: boolean; entry?: number } {
        // IKnowWhatImDoing is 0 outside trigger action 4's call of CreateTeam, which adds no
        // member, so a limbo object is always refused (c:618537).
        const inLimbo = !obj.isSpawned || obj.limboData !== undefined && obj.limboData !== null;
        if (obj.team === this || obj.isDestroyed || !((obj.healthTrait?.getHitPoints() ?? 0) > 0) || inLimbo || obj.owner !== this.owner) {
            return { ok: false };
        }
        const entries = this.type.taskForce?.entries ?? [];
        const entry = this.entryOf(obj);
        if (entry === entries.length && !force) {
            return { ok: false, entry };
        }
        if (!obj.recruitableA && !this.type.autocreate) {
            return { ok: false, entry };
        }
        const unloading = this.cursor !== -1 && this.type.script?.lines[this.cursor]?.action === UNLOAD_ACTION;
        const exempt = unloading || obj.type === ObjectType.Aircraft;
        const oldTeam = obj.team;
        const ok = (obj.recruitableB || !this.type.autocreate || exempt)
            && (!oldTeam || oldTeam.type.priority < this.type.priority)
            && (force || this.counts[entry] < entries[entry].count);
        return { ok, entry };
    }

    /** The identified tests of 0x6EA610 (SPEC-TEAM-15). */
    canJoin(obj: TeamMember, force = false): boolean {
        return this.validate(obj, force).ok;
    }

    /**
     * TeamClass::AddMember 0x6EA500 (c:618480-618512). `force` is the third argument; 0x6EA4F0
     * passes 1, which skips the count and lets a type outside the TaskForce in.
     * ceiling: the threat sum +0x4C (vtable +0x2C0, c:618500-618501) is not kept, and an empty
     * zone is not filled by the centre search 0x6EAEE0 (c:618502-618503). Upgrade path: row 1.6b-2.
     */
    addMember(obj: TeamMember, force = false): boolean {
        const result = this.validate(obj, force);
        if (!result.ok) {
            return false;
        }
        const entry = result.entry!;
        obj.team?.liberateMember(obj);
        if (!force) {
            this.counts[entry]++;
        }
        obj.teamInitiated = this.members.length === 0;
        this.members.unshift(obj);
        obj.team = this;
        obj.teamGroup = this.type.teamGroup();
        if (this.tag && (!this.type.onTransOnly || (obj.rules.passengers ?? 0) > 0)) {
            obj.tag = this.tag;
        }
        this.total++;
        this.justAltered = true;
        this.needsCount = true;
        obj.recruitableB = this.type.areTeamMembersRecruitable;
        return true;
    }

    /**
     * TeamClass::LiberateMember 0x6EA870 (c:618608-718), with the entry argument -1 and a4 = 0:
     * the tag comes off when it is the team's and the owner is not human-controlled; the entry
     * count and the total drop; the object leaves the list. IF no member left is initiated, THEN
     * the head gets the mark and the zone empties. The two change flags go on.
     * ceiling: not ported (row 1.6b-2): the order through vtable +0x484 a live member gets
     * (c:618694-618698), the fields +0xB0, +0x5A8 and +0x2B8 cleared on the object
     * (c:618665-618667), its +0x6B8 set (c:618630) and the threat sum +0x4C.
     */
    liberateMember(obj: TeamMember): void {
        if (obj.team !== this) {
            return;
        }
        if (obj.tag !== undefined && obj.tag === this.tag && obj.owner && !isHumanControlled(obj.owner, this.game.isCampaign)) {
            obj.tag = undefined;
        }
        const entry = this.entryOf(obj);
        if (entry < (this.type.taskForce?.entries.length ?? 0)) {
            this.counts[entry]--;
        }
        const index = this.members.indexOf(obj);
        if (index !== -1) {
            this.members.splice(index, 1);
            this.total--;
        }
        obj.team = undefined;
        if (!this.members.some((member) => member.teamInitiated) && this.members.length > 0) {
            this.members[0].teamInitiated = true;
            this.zone = undefined;
        }
        this.justAltered = true;
        this.needsCount = true;
    }

    /**
     * The count 0x6EA3E0 (c:618407-618460). Returns false when it destroyed the team.
     * ceiling: on that destruction retail first walks the triggers for event 23 when +0x82 is
     * on (c:618447-618454); only the stepper sets +0x82 (row 1.6c), so the walk is not ported.
     */
    countStrength(): boolean {
        const wasUnder = this.isUnderStrength;
        const sum = (this.type.taskForce?.entries ?? []).reduce((total, entry) => total + entry.count, 0);
        if (this.total > 0) {
            this.isFullStrength = this.total === sum;
            if (this.isFullStrength) {
                this.isHasBeen = true;
            }
            if (this.type.reinforce) {
                // `v2 / 3` is a signed int division (c:618423).
                this.isUnderStrength = sum <= 2 ? this.total < sum : this.total <= Math.trunc(sum / 3);
            }
            else {
                this.isUnderStrength = !this.isHasBeen;
            }
            if (this.type.guardSlower) {
                this.guardSlowerReady = !this.isUnderStrength;
            }
            this.justAltered = false;
            this.needsCount = false;
        }
        else {
            this.guardSlowerReady = false;
            this.isUnderStrength = true;
            this.isFullStrength = false;
            this.zone = undefined;
            if (this.isHasBeen) {
                this.destroy();
                return false;
            }
        }
        if (wasUnder !== this.isUnderStrength) {
            this.isReforming = true;
        }
        return true;
    }

    /**
     * The stop of 0x6EA0D0 (c:618307-618314): the script stops with the cursor at -1, and a
     * team with no member loses its zone.
     * ceiling: a team with members picks a regroup cell (+0x40) and sends its members there
     * (c:618315-618388); row 1.6b-2.
     */
    private stop(): void {
        this.isRunning = false;
        this.cursor = -1;
        if (this.total <= 0) {
            this.zone = undefined;
        }
    }

    /** The start of 0x6E9140 c:617601-617617 (the same body as 0x6EA080, c:618246-618263). */
    private start(): void {
        this.isRunning = true;
        this.isHasBeen = true;
        this.isUnderStrength = false;
        for (const member of this.members) {
            if (this.isReforming || this.isForcedActive) {
                member.teamInitiated = true;
            }
        }
        this.cursor = -1;
        this.stepCompleted = true;
    }

    /**
     * Recruit 0x6EAA90 (c:618761-618899) for TaskForce entry `entry`: the candidate of least
     * squared distance to the origin, +12800 for another group; a strict `<`, so a tie keeps the
     * first of the pool. The origin is the waypoint cell centre, else the zone cell centre, else
     * (0,0). A vehicle candidate must have the team's owner and the entry's type before the join
     * test (c:618805-618806); infantry and aircraft go to the join test directly. A recruited
     * vehicle offers its passengers to the team (c:618823-618832). Returns true on a recruit.
     * The pool is the owner's objects of the entry's kind in id order, which is creation order,
     * as in retail's object vectors; the join test refuses every other house's object.
     * ceiling: dword_B0E968, the origin with no waypoint and no zone, was not read; the port takes
     * (0,0). Upgrade path: row 1.6b-2, with the centre search 0x6EAEE0.
     * ceiling: the call through vtable +0x3C8 on the recruit (c:618821, c:618898) is not ported;
     * row 1.6b-2.
     */
    recruit(entry: number): boolean {
        const type = this.type;
        const entries = type.taskForce?.entries ?? [];
        if (!entries[entry] || entries[entry].count <= this.counts[entry]) {
            return false;
        }
        let originX = 0;
        let originY = 0;
        if (this.zone) {
            originX = (this.zone.rx << 8) + 128;
            originY = (this.zone.ry << 8) + 128;
        }
        const waypoint = type.waypoint !== -1 ? this.game.map.getWaypoint(type.waypoint) : undefined;
        if (waypoint) {
            originX = (waypoint.rx << 8) + 128;
            originY = (waypoint.ry << 8) + 128;
        }
        const group = type.teamGroup();
        const kind = entries[entry].type;
        const pool = ([...this.owner.getOwnedObjectsByType(kind)] as TeamMember[]).sort((a, b) => a.id - b.id);
        let index = entry;
        let best: TeamMember | undefined;
        let bestDistance = -1;
        for (const candidate of pool) {
            if (group !== ANY_GROUP && candidate.teamGroup !== group && !type.recruiter) {
                continue;
            }
            let distance = distSq(candidate, originX, originY);
            if (candidate.teamGroup !== group) {
                distance = (distance + OTHER_GROUP_PENALTY) | 0;
            }
            if (kind === ObjectType.Vehicle) {
                const wanted = entries[index];
                if (candidate.owner !== this.owner || !wanted || candidate.type !== wanted.type || candidate.name !== wanted.typeName) {
                    continue;
                }
            }
            if (distance < bestDistance || bestDistance === -1) {
                // The join test writes the entry index back into the argument (c:618807).
                const result = this.validate(candidate, false);
                if (result.entry !== undefined) {
                    index = result.entry;
                }
                if (result.ok) {
                    best = candidate;
                    bestDistance = distance;
                }
            }
        }
        if (!best) {
            return false;
        }
        this.addMember(best);
        if (kind === ObjectType.Vehicle) {
            for (const passenger of [...(best.transportTrait?.units ?? [])] as TeamMember[]) {
                this.addMember(passenger);
            }
        }
        return true;
    }

    /**
     * TeamClass::Update 0x6E9140, the parts of 1.6b-1: the count when the list changed
     * (c:617595-617596), the stop (c:617597-617600), the start (c:617601-617617), the recruit
     * (c:617620-617638) and the dissolve (c:617639-617662).
     * ceiling: not ported here: the suspend timer (c:617576-617593, +0x83 is never set yet), the
     * centre search (c:617618-617619, row 1.6b-2) and everything after the dissolve
     * (c:617665-617728, the stepper gates and the stepper, row 1.6c). The trigger walk for event
     * 23 on the dissolve (c:617644-617655) needs +0x82, which only the stepper sets.
     */
    update(): void {
        if (this.needsCount && !this.countStrength()) {
            return;
        }
        if (this.isRunning && this.isUnderStrength) {
            this.stop();
        }
        if (!this.isRunning && (this.isFullStrength || this.isForcedActive)) {
            this.start();
        }
        const mayRecruit = (!this.isRunning || (!this.isFullStrength && this.type.reinforce))
            && (!isHumanControlled(this.owner, this.game.isCampaign) || !this.isHasBeen);
        if (mayRecruit) {
            const entries = this.type.taskForce?.entries ?? [];
            for (let entry = 0; entry < entries.length; entry++) {
                if (this.counts[entry] < entries[entry].count) {
                    this.recruit(entry);
                }
            }
        }
        if (this.members.length === 0) {
            const age = (this.game.currentTick - this.creationTick) | 0;
            if (this.isHasBeen || (!this.game.isCampaign && age > this.game.rules.general.dissolveUnfilledTeamDelay)) {
                this.destroy();
            }
        }
    }

    /**
     * The destructor 0x6E8DE0 (c:617326-617425): every member is liberated, the TeamType's live
     * instances drop by 1, the tag goes, and the team leaves the vector with the rest shifted, so
     * the order holds.
     * ceiling: the AITrigger success or failure (c:617332-617338) and the IsBaseDefense house
     * counter (c:617340-617348) belong to row 3.4; the delete of a transient TeamType when +0x74
     * is on (c:617418-617423) has no setter of +0x74 yet.
     */
    destroy(): void {
        if (this.isDestroyed) {
            return;
        }
        while (this.members.length > 0) {
            this.liberateMember(this.members[0]);
        }
        this.type.liveInstances--;
        this.tag = undefined;
        const index = this.game.teams.indexOf(this);
        if (index !== -1) {
            this.game.teams.splice(index, 1);
        }
        this.isDestroyed = true;
    }
}

/**
 * The team loop of LogicClass::Update 0x55AFB0 (asm:613941-614012, c:291512-291542): a copy of the
 * vector, then Update (vtable +0x5C = 0x6E9140) of each team in it. A team made during the loop
 * waits for the next frame. A team that another team's update destroyed is skipped; retail would
 * call a freed object, which no path of 1.6b-1 reaches.
 */
export function updateTeams(game: TeamGame): void {
    if (game.teams.length === 0) {
        return;
    }
    for (const team of [...game.teams]) {
        if (!team.isDestroyed) {
            team.update();
        }
    }
}

/**
 * The team term of the game hash (SPEC-TEAM-50): nothing with no team, so the hash of a game
 * with no team is unchanged. Else the team count, then per team in vector order: the TeamType
 * index, the owner's house index, the creation tick, the flag mask, the six counts, the total,
 * the cursor, the tag id (-1 for none), the zone rx and ry (-1 for none), then per member, head
 * first: its id, group, mark B and initiated mark.
 */
export function pushTeamsHash(out: number[], game: TeamGame): void {
    if (game.teams.length === 0) {
        return;
    }
    const teamTypes = game.teamData?.teamTypes ?? [];
    const players = game.getAllPlayers();
    out.push(game.teams.length);
    for (const team of game.teams) {
        out.push(teamTypes.indexOf(team.type), players.indexOf(team.owner), team.creationTick, team.flagMask(), ...team.counts, team.total, team.cursor);
        pushHashString(out, team.tag?.id);
        if (team.zone) {
            out.push(team.zone.rx, team.zone.ry);
        }
        else {
            out.push(-1);
        }
        for (const member of team.members) {
            out.push(member.id, member.teamGroup, member.recruitableB ? 1 : 0, member.teamInitiated ? 1 : 0);
        }
    }
}

/** The teams as JSON values, in the order `pushTeamsHash` folds them (`Game.debugGetFields`). */
export function debugTeams(game: TeamGame): unknown[] {
    const players = game.getAllPlayers();
    return game.teams.map((team) => ({
        type: team.type.id,
        house: players.indexOf(team.owner),
        created: team.creationTick,
        flags: team.flagMask(),
        counts: [...team.counts],
        total: team.total,
        cursor: team.cursor,
        tag: team.tag?.id ?? null,
        zone: team.zone ? [team.zone.rx, team.zone.ry] : null,
        members: team.members.map((member) => [member.id, member.teamGroup, member.recruitableB, member.teamInitiated]),
    }));
}
