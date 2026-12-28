import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { ObjectType } from '@/engine/type/ObjectType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { InfDeathType } from '@/game/gameobject/infantry/InfDeathType';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { Techno } from '@/game/gameobject/Techno';
import { IdleActionTrait } from '@/game/gameobject/trait/IdleActionTrait';
import { CrashableTrait } from '@/game/gameobject/trait/CrashableTrait';
import { AgentTrait } from '@/game/gameobject/trait/AgentTrait';
import { CrateBonuses, pushUnitHashFields, unitHashFieldsState } from '@/game/gameobject/unit/CrateBonuses';
import { HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { SUB_CELLS } from '@/game/gameobject/infantry/subCells';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { PanicTrait } from '@/game/gameobject/trait/PanicTrait';
export class Infantry extends Techno {
    static SUB_CELLS = SUB_CELLS;
    direction: number;
    onBridge: boolean;
    zone: ZoneType;
    private _stance: StanceType;
    isFiring: boolean;
    infDeathType: InfDeathType;
    /**
     * The house whose colours the death animation is drawn in: set only by an
     * InfDeath=9 mutation, to the killer's house (retail gives GENDEATH alone
     * a LightConvert, InfantryClass_ReceiveDamage_0x517FA0.c:352-363).
     */
    deathAnimRemapHouse?: any;
    crateBonuses: CrateBonuses;
    moveTrait: MoveTrait;
    crashableTrait?: CrashableTrait;
    agentTrait?: AgentTrait;
    harvesterTrait?: HarvesterTrait;
    idleActionTrait: IdleActionTrait;
    panicTrait: PanicTrait;
    get isMoving(): boolean {
        return this.moveTrait.isMoving();
    }
    /** Retail shows the Panic sequence WHILE the panic counter (+0x6D4) is at least 200. */
    get isPanicked(): boolean {
        return !!this.panicTrait?.isPanicked;
    }
    static factory(id: string, rules: any, owner: any, general: any): Infantry {
        const infantry = new this(id, rules, owner);
        infantry.moveTrait = new MoveTrait(infantry as any, general);
        infantry.traits.add(infantry.moveTrait);
        if (infantry.rules.crashable) {
            infantry.crashableTrait = new CrashableTrait(infantry);
            infantry.traits.add(infantry.crashableTrait);
        }
        if (infantry.rules.agent) {
            infantry.agentTrait = new AgentTrait();
            infantry.traits.add(infantry.agentTrait);
        }
        if (infantry.rules.harvester) {
            // Yuri's slaves: infantry that gather ore like harvesters and
            // deliver to the slave miner (a refinery-flagged building).
            infantry.harvesterTrait = new HarvesterTrait(infantry.rules.storage);
            infantry.traits.add(infantry.harvesterTrait);
            infantry.traits.add(new DockableTrait());
        }
        infantry.idleActionTrait = new IdleActionTrait();
        infantry.traits.add(infantry.idleActionTrait);
        infantry.panicTrait = new PanicTrait();
        infantry.traits.add(infantry.panicTrait);
        return infantry;
    }
    constructor(id: string, rules: any, owner: any) {
        super(ObjectType.Infantry as any, id, rules, owner);
        this.direction = 0;
        this.onBridge = false;
        this.zone = ZoneType.Ground;
        this._stance = StanceType.None;
        this.isFiring = false;
        this.infDeathType = InfDeathType.Gunfire;
        this.crateBonuses = new CrateBonuses();
    }
    /**
     * Prone comes from the panic counter (PanicTrait.prone, retail +0x6DB, 0x5200B0).
     * ceiling: a Cheer hides prone until it ends; retail's setter accepts Down (5)
     * during Cheer (32) and cuts the cheer short. Seen only under a Cheer order.
     */
    get stance(): StanceType {
        return this._stance === StanceType.None && this.panicTrait?.prone
            ? StanceType.Prone
            : this._stance;
    }
    set stance(value: StanceType) {
        this._stance = value;
        if (value === StanceType.Deployed && this.panicTrait) {
            this.panicTrait.prone = false;
        }
        this.moveTrait.setDisabled([StanceType.Deployed, StanceType.Cheer].includes(value), DisableReason.Stance);
        this.attackTrait?.setDisabled([StanceType.Paradrop, StanceType.Cheer].includes(value), DisableReason.Stance);
    }
    /**
     * SPEC-NET-HASHCOV-7, after the Techno fields: the raw `_stance` (the getter folds in the
     * panic prone flag, which PanicTrait hashes), then the shared unit fields.
     * Skipped: direction (MoveTrait folds `gameObject.direction`); isFiring (picks the
     * sequence the renderer draws); infDeathType and deathAnimRemapHouse (the death animation).
     */
    getHashFields(out: number[]): void {
        super.getHashFields(out);
        out.push(this._stance);
        pushUnitHashFields(out, this);
    }
    debugGetFields(): Record<string, unknown> {
        return { ...super.debugGetFields(), stance: this._stance, ...unitHashFieldsState(this) };
    }
    isUnit(): boolean {
        return true;
    }
    isInfantry(): boolean {
        return true;
    }
}
