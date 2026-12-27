import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { isWallObject } from '@/game/map/TileOccupation';
import { isCrushKill } from '@/game/gameobject/unit/crush';
import { EventType } from '@/game/event/EventType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChannelType } from '@/engine/sound/ChannelType';
import { VoxType } from '@/engine/sound/EvaSpecs';
import { SoundControl } from '@/engine/sound/SoundSpecs';
import { aiUiNames } from '@/game/gameopts/constants';
import { Coords } from '@/game/Coords';
import { PowerupType } from '@/game/type/PowerupType';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { SideType } from '@/game/SideType';
import { deckElevationOnTile } from '@/game/map/bridgeLevel';
import { RadarEventType } from '@/game/rules/general/RadarRules';
import { OrderFeedbackType } from '@/game/order/OrderFeedbackType';
import { QueueType, QueueStatus } from '@/game/player/production/ProductionQueue';
import { isGattlingSpinningUp } from '@/game/gameobject/trait/GattlingTrait';
import { WeaponType } from '@/game/WeaponType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { isEnslaved, canTakeOrders } from '@/game/gameobject/unit/isEnslaved';
import { InfiltrationBranch } from '@/game/gameobject/trait/AgentTrait';

/**
 * Port of TechnoClass::VoiceAttack 0x7090A0: the line for an explicit attack order follows the
 * weapon the order picked. A weapon slot other than Primary reads the Secondary keys, elite units
 * read the Elite key, and an absent key falls back to VoiceAttack.
 * ceiling: retail picks one string at random from a list and has a special case for a unit whose
 * picked weapon has field +0xA4 < 0 (Rules+0x230, "FV"); we hold one VoiceAttack string and skip it.
 * ceiling: retail SelectWeapon 0x6F3330 returns an index != 0 for Gattling units and multi-weapon units (IFV)
 * and reads the secondary keys for them; we build such a weapon as Primary. No stock unit is affected.
 */
export function selectAttackVoice(rules: any, weapon: any, isElite: boolean): string | undefined {
    const secondary = !!weapon && weapon.type !== WeaponType.Primary;
    const line = secondary
        ? (isElite ? rules.voiceSecondaryEliteWeaponAttack : rules.voiceSecondaryWeaponAttack)
        : (isElite ? rules.voicePrimaryEliteWeaponAttack : rules.voicePrimaryWeaponAttack);
    return line || rules.voiceAttack;
}

const detectedSuperWeaponEvaByType = new Map([
    [SuperWeaponType.MultiMissile, 'EVA_NuclearSiloDetected'],
    [SuperWeaponType.IronCurtain, 'EVA_IronCurtainDetected'],
    [SuperWeaponType.ChronoSphere, 'EVA_ChronosphereDetected'],
    [SuperWeaponType.LightningStorm, 'EVA_WeatherDeviceReady'],
    [SuperWeaponType.PsychicDominator, 'EVA_PsychicDominatorDetected'],
    [SuperWeaponType.GeneticConverter, 'EVA_GeneticMutatorDetected'],
]);

const superWeaponReadyEvaByType = new Map([
    [SuperWeaponType.MultiMissile, 'EVA_NuclearMissileReady'],
    [SuperWeaponType.IronCurtain, 'EVA_IronCurtainReady'],
    [SuperWeaponType.ChronoSphere, 'EVA_ChronosphereReady'],
    [SuperWeaponType.LightningStorm, 'EVA_LightningStormReady'],
    [SuperWeaponType.ParaDrop, 'EVA_ReinforcementsReady'],
    [SuperWeaponType.AmerParaDrop, 'EVA_ReinforcementsReady'],
    [SuperWeaponType.PsychicDominator, 'EVA_PsychicDominatorReady'],
    [SuperWeaponType.GeneticConverter, 'EVA_GeneticMutatorReady'],
    [SuperWeaponType.ForceShield, 'EVA_ForceShieldReady'],
    [SuperWeaponType.PsychicReveal, 'EVA_PsychicRevealReady'],
    [SuperWeaponType.SpyPlane, 'EVA_SpyPlaneReady'],
]);

const superWeaponActivateEvaByType = new Map([
    [SuperWeaponType.MultiMissile, 'EVA_NuclearMissileLaunched'],
    [SuperWeaponType.IronCurtain, 'EVA_IronCurtainActivated'],
    [SuperWeaponType.ChronoSphere, 'EVA_ChronosphereActivated'],
    [SuperWeaponType.LightningStorm, 'EVA_LightningStormCreated'],
    [SuperWeaponType.PsychicDominator, 'EVA_PsychicDominatorActivated'],
    [SuperWeaponType.GeneticConverter, 'EVA_GeneticMutatorActivated'],
    [SuperWeaponType.ForceShield, 'EVA_ForceShieldActivated'],
]);

const superWeaponActivateSoundByType = new Map([
    [SuperWeaponType.MultiMissile, SoundKey.DigSound],
]);

const superWeaponActivateMessageByType = new Map([
    [SuperWeaponType.LightningStorm, 'TXT_LIGHTNING_STORM_APPROACHING'],
]);

// Retail Ion.cpp lists the lightning storm messages with a fixed timeout of
// 150 ticks of 16 ms (c:263156, c:263634, c:263866), not MessageDelay.
const LIGHTNING_STORM_MESSAGE_TIMEOUT_TICKS = 150;

const crateSoundByType = new Map([
    [PowerupType.Veteran, SoundKey.CratePromoteSound],
    [PowerupType.Money, SoundKey.CrateMoneySound],
    [PowerupType.Reveal, SoundKey.CrateRevealSound],
    [PowerupType.Firepower, SoundKey.CrateFireSound],
    [PowerupType.Armor, SoundKey.CrateArmourSound],
    [PowerupType.Speed, SoundKey.CrateSpeedSound],
    [PowerupType.Unit, SoundKey.CrateUnitSound],
]);

const crateEvaByType = new Map([
    [PowerupType.Armor, 'EVA_UnitArmorUpgraded'],
    [PowerupType.Firepower, 'EVA_UnitFirePowerUpgraded'],
    [PowerupType.Speed, 'EVA_UnitSpeedUpgraded'],
]);

// EVA line of each radar event whose creation retail announces (types 8, 10, 11, 14, 15).
const CREATED_EVENT_EVA_LINES: Partial<Record<RadarEventType, string>> = {
    [RadarEventType.UnitRepaired]: 'EVA_UnitRepaired',
    [RadarEventType.BuildingCaptured]: 'EVA_BuildingCaptured',
    [RadarEventType.BeaconPlaced]: 'EVA_BeaconDetected',
    [RadarEventType.BridgeRepaired]: 'EVA_BridgeRepaired',
    [RadarEventType.GarrisonAbandoned]: 'EVA_StructureAbandoned',
};

// EVA lines of BuildingClass::Infiltrate 0x4571E0 by branch: [victim, spy] (c:74185-74292, asm:151077-151341).
const INFILTRATION_EVA_LINES: Record<number, [string[], string[]]> = {
    [InfiltrationBranch.Radar]: [['EVA_RadarSabotaged'], ['EVA_BuildingInfRadarSabotaged']],
    [InfiltrationBranch.Power]: [['EVA_PowerSabotaged'], ['EVA_BuildingInfiltrated', 'EVA_EnemyBasePoweredDown']],
    [InfiltrationBranch.TechSteal]: [['EVA_TechnologyStolen'], ['EVA_BuildingInfiltrated', 'EVA_NewTechnologyAcquired']],
    [InfiltrationBranch.SuperWeapon]: [['EVA_BuildingInfiltrated'], ['EVA_BuildingInfiltrated']],
    [InfiltrationBranch.Cash]: [['EVA_CashStolen'], ['EVA_BuildingInfCashStolen']],
    [InfiltrationBranch.Veteran]: [['EVA_TechnologyStolen'], ['EVA_BuildingInfiltrated', 'EVA_NewTechnologyAcquired']],
};

export class SoundHandler {
    private lastAvailableObjectNames: string[] = [];
    private lastQueueStatuses = new Map();
    private lastAvailableNames?: Set<string>;
    private triggerSoundHandles = new Map();
    private disposables = new CompositeDisposable();
    private lastFeedbackTime?: number;
    private orderVoices = new Map<any, { handle: { isPlaying(): boolean }; pending?: string }>();
    private weaponLoopHandles = new Map<any, { handle: any; soundName: string }>();
    // Report -> is it a Loop/Ambient spec. getSoundSpec() is not memoised and
    // console.warn()s for every report with no sound.ini section (e.g.
    // SILENCER, JUMPJET1), so resolving it per shot
    // on the hottest event in the game is a real cost on device.
    private loopingReportCache = new Map<string, boolean>();
    // sound.ini caps GattlingGunAttackLoop1/2/3 at Limit=2 each; anything past
    // ~6 loops is hard-muted by WorldSound yet still schedules audio forever.
    private static readonly MAX_WEAPON_LOOPS = 6;
    private soundTimer?: ReturnType<typeof setInterval>;
    constructor(private game: any, private worldSound: any, private eva: any, private sound: any, private gameEvents: any, private messageList: any, private strings: any, private player: any) { }
    init(): void {
        this.disposables.add(this.gameEvents.subscribe((event: any) => this.handleGameEvent(event)));
        // Looping weapon reports (gattling) have no cease-fire event; poll the
        // shooter's sim state to spin the loop down when firing stops.
        this.soundTimer = setInterval(() => this.updateSounds(), 100);
    }
    dispose(): void {
        this.disposables.dispose();
        if (this.soundTimer !== undefined) {
            clearInterval(this.soundTimer);
            this.soundTimer = undefined;
        }
        for (const [, loop] of this.weaponLoopHandles) {
            loop.handle.stop();
        }
        this.weaponLoopHandles.clear();
        this.orderVoices.clear();
    }
    /**
     * Map action 11 (TActionClass::Execute 0x6DD8B0 case 11): an empty label
     * shows nothing; otherwise the CSF text is listed (the list plays
     * IncomingMessage itself). A label missing from the string table shows
     * MISSING:'<label>' (0x734E60 c:676782-676787); a label present with an
     * empty string shows it empty, and a NOSTR: label is looked up as written. The timeout is the default
     * RoundToInt(MessageDelay x 900) ticks, and the colour is that of the
     * scenario side (see sideMessageColor).
     */
    private handleTriggerText(event: any): void {
        const label = event.label;
        if (!label || label === '0') {
            return;
        }
        // Retail 0x734E60 returns a found label's string as stored (empty
        // included) and strips no NOSTR: prefix (c:676770-676786).
        const text = this.strings.hasLabel(label) ? this.strings.get(label) : `MISSING:'${label}'`;
        this.messageList.addSystemMessage(text, this.sideMessageColor());
    }
    /**
     * Action 11 colours its text by the scenario side (asm:1266591-1266614,
     * Scenario+0x34B8 through 0x69A310 c:551837-551846): side 0 -> DarkBlue,
     * side 1 -> DarkRed, any other -> DarkSky. The port reads the local
     * player's country side; with no local player (a replay) the "any other"
     * branch applies.
     */
    private sideMessageColor(): string {
        const side = this.player?.country?.side;
        const name = side === SideType.GDI ? 'DarkBlue' : side === SideType.Nod ? 'DarkRed' : 'DarkSky';
        const color = this.game.rules.colors.get(name);
        if (!color) {
            throw new Error(`[SoundHandler] rules [Colors] has no ${name} for a trigger text message`);
        }
        return color.asHexString();
    }
    /**
     * PlacePlayerBeacon: the placer hears EVA_BeaconPlaced (c:43249) when the house is the local
     * player (c:43241) in a network game (GameMode != 0 and != 5, c:43239). No radar event is involved.
     * ceiling: retail's three-beacon limit (c:43176-43186) is not ported, the line plays for every processed
     * ping; the port's beacons live 7 s and a repeat ping of one tile is allowed. Upgrade path: count live beacons.
     */
    private handleBeaconPlacedEva(event: any): void {
        if (this.player && event.player === this.player && this.game.isNetworkGame) {
            this.eva.play('EVA_BeaconPlaced');
        }
    }
    private handleGameEvent(event: any): void {
        switch (event.type) {
            case EventType.TriggerText:
                this.handleTriggerText(event);
                break;
            case EventType.TriggerEva:
                // Retail action 21 calls PlayIndex(idx, 2, -1): INTERRUPT, the line's own priority
                // (asm:1267384-1267388). An unknown name is warned about by Eva.play; nothing plays.
                this.eva.play(event.soundId, VoxType.Interrupt);
                break;
            case EventType.Cheer:
                this.sound.play(SoundKey.CheerSound, ChannelType.Effect);
                break;
            case EventType.BuildingPack: {
                const { building, voice } = event;
                if (voice && this.player && building.owner === this.player) {
                    const order = this.orderVoices.get(building);
                    if (order?.handle.isPlaying()) {
                        order.pending = voice;
                    } else {
                        this.orderVoices.delete(building);
                        this.sound.play(voice, ChannelType.Effect);
                    }
                }
                if (building.rules.deploySound) {
                    this.worldSound.playEffect(building.rules.deploySound, building, building.owner);
                }
                break;
            }
            case EventType.UnitDeployUndeploy:
                const isUndeploy = event.deployType === 'undeploy';
                const unit = event.unit;
                const deploySound = isUndeploy ? unit.rules.undeploySound : unit.rules.deploySound;
                if (deploySound) {
                    this.worldSound.playEffect(deploySound, unit, unit.owner);
                }
                break;
            case EventType.WeaponFire:
                this.handleWeaponFireSound(event);
                break;
            case EventType.BunkerWalls: {
                const rules = this.game.rules.audioVisual;
                const sound = event.up ? rules.bunkerWallsUpSound : rules.bunkerWallsDownSound;
                if (sound) this.worldSound.playEffect(sound, event.building.position.worldPosition);
                break;
            }
            case EventType.GattlingStageUp:
                this.handleGattlingStageUp(event);
                break;
            case EventType.ObjectCloakChange:
                if (event.audible) {
                    this.worldSound.playEffect(SoundKey.CloakSound, event.target.position.worldPosition);
                }
                break;
            case EventType.GateDoor:
                // Mission_Open 0x44E440 starts GateDown on opening and GateUp
                // on closing at the gate's coordinate (asm 136561, 136622).
                // SPEC-GATE-8.
                if (event.sound) {
                    this.worldSound.playEffect(event.sound, event.gameObject, event.gameObject.owner);
                }
                break;
            case EventType.InflictDamage:
                this.handleDamageSound(event);
                this.handleVoiceFeedback(event);
                break;
            case EventType.RadarEvent:
                this.handleRadarEventSound(event);
                break;
            case EventType.BuildingInfiltration:
                this.handleInfiltrationEva(event);
                break;
            case EventType.PingLocation:
                this.handleBeaconPlacedEva(event);
                break;
            case EventType.SuperWeaponReady:
                this.handleSuperWeaponReadySound(event);
                break;
            case EventType.ForceShieldFade:
                this.playTargetCellSound(event, event.superWeaponRules.specialSound, true);
                break;
            case EventType.SuperWeaponActivate:
                this.handleSuperWeaponActivateSound(event);
                break;
            case EventType.EnterObject:
                this.handleEnterObjectSound(event);
                break;
            case EventType.LightningStormManifest:
                this.handleLightningStormManifestSound(event);
                break;
            case EventType.WarheadDetonate:
                this.handleWarheadDetonateSound(event);
                break;
            case EventType.MindControlCapture:
                this.handleMindControlCaptureSound(event);
                break;
            case EventType.MindControlRelease:
                this.handleMindControlReleaseSound(event);
                break;
            case EventType.MindControlOverload:
                this.handleMindControlOverloadSound(event);
                break;
            case EventType.DiskLaserStep:
                this.handleDiskLaserStepSound(event);
                break;
            case EventType.ObjectDestroy:
                this.handleObjectDestroySound(event);
                const destroyedLoop = this.weaponLoopHandles.get(event.target);
                if (destroyedLoop) {
                    destroyedLoop.handle.stop();
                    this.weaponLoopHandles.delete(event.target);
                }
                break;
            case EventType.ObjectSpawn:
                this.handleObjectSpawnSound(event);
                break;
            case EventType.BuildingPlace:
                this.handleBuildingPlaceSound(event);
                break;
            case EventType.PlayerDefeated:
                this.handlePlayerDefeatedSound(event);
                break;
            case EventType.UnitPromote:
                this.handleUnitPromoteSound(event);
                break;
            case EventType.CratePickup:
                this.handleCratePickupSound(event);
                break;
            case EventType.SpySatChange:
                this.handleSpySatChangeSound(event);
                break;
            case EventType.PowerLow:
                if (event.target === this.player) {
                    this.eva.play('EVA_LowPower');
                }
                break;
            default:
                break;
        }
    }
    /**
     * Called by CombatantUi whenever the buildable set may have changed;
     * announces newly unlocked tech.
     */
    handleAvailableObjectsUpdate(availableObjects: any[]): void {
        const names = new Set<string>(availableObjects.map((obj: any) => obj.name));
        const previous = this.lastAvailableNames;
        this.lastAvailableNames = names;
        if (!previous) {
            return;
        }
        for (const name of names) {
            if (!previous.has(name)) {
                this.eva.play('EVA_NewConstructionOptions');
                break;
            }
        }
    }
    seedQueueStatuses(): void {
        for (const queue of this.player.production.getAllQueues()) {
            this.lastQueueStatuses.set(queue.type, queue.status);
        }
    }
    /** Called by CombatantUi on production queue updates. */
    handleProductionQueueUpdate(queue: any): void {
        const previousStatus = this.lastQueueStatuses.get(queue.type);
        this.lastQueueStatuses.set(queue.type, queue.status);
        if (previousStatus === queue.status) {
            return;
        }
        if (queue.status === QueueStatus.Ready &&
            (queue.type === QueueType.Structures || queue.type === QueueType.Armory)) {
            this.eva.play('EVA_ConstructionComplete');
        }
        else if (queue.status === QueueStatus.OnHold) {
            this.eva.play('EVA_OnHold');
        }
    }
    private handleWeaponFireSound(event: any): void {
        const weapon = event.weapon;
        const gameObject = event.gameObject;
        // A DiskLaser shot reports at the end of its ring, not as it is fired
        // (handleDiskLaserStepSound).
        if (!weapon.rules.report?.length || weapon.rules.diskLaser) {
            return;
        }
        if (gameObject.rules.isGattling) {
            // Retail TechnoClass::Fire 0x6FDD50 plays no report for a gattling
            // shot; its cue belongs to the stage (handleGattlingStageUp).
            // GattlingRateUp 0x70DE70 starts Report[Random % n] of the ground
            // weapon GetWeapon(2*stage) whenever flag +0x4B8 is clear, whatever
            // the sound's control, and sets the flag in GattlingTrait.
            if (this.weaponLoopHandles.has(gameObject)) {
                return;
            }
            const groundWeapon = gameObject.armedTrait?.primaryWeapon ?? weapon;
            if (groundWeapon.rules.report?.length) {
                this.startGattlingReport(gameObject, groundWeapon);
            }
            return;
        }
        const volume = weapon.warhead.rules.electricAssault ? 0.25 : 1;
        const soundIndex = Math.floor(Math.random() * weapon.rules.report.length);
        const soundName = weapon.rules.report[soundIndex];
        if (!this.isLoopingReport(soundName)) {
            this.worldSound.playEffect(soundName, gameObject.position.worldPosition, gameObject.owner, volume);
            return;
        }
        this.startGattlingReport(gameObject, weapon, soundName);
    }
    private isLoopingReport(soundName: string): boolean {
        let isLoop = this.loopingReportCache.get(soundName);
        if (isLoop === undefined) {
            const spec = this.sound.getSoundSpec?.(soundName);
            isLoop = !!spec && (spec.control.has(SoundControl.Loop) || spec.control.has(SoundControl.Ambient));
            this.loopingReportCache.set(soundName, isLoop);
        }
        return isLoop;
    }
    /**
     * Keep exactly one report per shooter instead of stacking a new infinite
     * loop per shot. `soundName` is the random Report= entry; omitted, it is
     * drawn here (retail GattlingRateUp: Report[Random % n]).
     */
    private startGattlingReport(gameObject: any, weapon: any, soundName?: string): void {
        const reports = weapon.rules.report;
        const name = soundName ?? reports[Math.floor(Math.random() * reports.length)];
        const volume = weapon.warhead.rules.electricAssault ? 0.25 : 1;
        const existing = this.weaponLoopHandles.get(gameObject);
        if (existing) {
            if (existing.handle.isPlaying() && reports.includes(existing.soundName)) {
                return; // same gattling stage still firing: let the loop run
            }
            existing.handle.stop(); // stage changed: retire the old loop (plays its decay tail)
            this.weaponLoopHandles.delete(gameObject);
        }
        // Refuse to open more loops than can physically be audible.
        if (this.weaponLoopHandles.size >= SoundHandler.MAX_WEAPON_LOOPS) {
            return;
        }
        // Pass the game object itself so the loop follows the shooter and is
        // auto-stopped by WorldSound.handleObjectRemoved on death/removal.
        const handle = this.worldSound.playEffect(name, gameObject, gameObject.owner, volume);
        if (handle) {
            this.weaponLoopHandles.set(gameObject, { handle, soundName: name });
        }
    }
    /**
     * Retail GattlingRateUp 0x70DE70: on a step up the playing cue stops and a
     * random Report= of the new stage's ground weapon starts at the shooter. A
     * step down starts no cue (no event is raised for it).
     */
    private handleGattlingStageUp(event: any): void {
        const shooter = event.gameObject;
        const playing = this.weaponLoopHandles.get(shooter);
        if (playing) {
            playing.handle.stop();
            this.weaponLoopHandles.delete(shooter);
        }
        const weapon = shooter.armedTrait?.primaryWeapon;
        if (!weapon?.rules.report?.length) {
            return;
        }
        this.startGattlingReport(shooter, weapon);
    }
    private updateSounds(): void {
        this.updateWeaponLoops();
        // ceiling: the existing audio poll can delay the queued line by 100 ms.
        // Use an end callback when Sound.play exposes one.
        for (const [unit, voice] of this.orderVoices) {
            if (!voice.handle.isPlaying()) {
                this.orderVoices.delete(unit);
                if (voice.pending && unit.isSpawned && unit.owner === this.player) {
                    this.sound.play(voice.pending, ChannelType.Effect);
                }
            }
        }
    }
    /** Stop looping weapon reports whose shooter is gone or disengaged. */
    private updateWeaponLoops(): void {
        for (const [gameObject, loop] of this.weaponLoopHandles) {
            const playing = loop.handle.isPlaying();
            // The loop lives exactly as long as the escalation climbs.
            if (!isGattlingSpinningUp(gameObject)) {
                if (playing) {
                    loop.handle.stop(); // AudioLoop.stop() plays the spin-down (decay) sound
                }
                this.weaponLoopHandles.delete(gameObject);
                continue;
            }
            // A gattling keeps its entry (retail flag +0x4B8) while it spins
            // up, even after a one-shot cue has ended, so the next shot does
            // not restart the cue (RateDown 0x70E000 clears the flag). An
            // object taken off the map stops ticking, so it never disengages:
            // drop its entry here instead of holding a loop slot for good.
            if (!playing && (!gameObject.rules?.isGattling || !gameObject.isSpawned)) {
                this.weaponLoopHandles.delete(gameObject);
            }
        }
    }
    /**
     * Retail TechnoClass::ReceiveDamage 0x701900 case 2 (gamemd.exe.c:635635-635648): the local player's
     * object that a hit takes from half its strength to below half cries out in 30 of 100 cases. A hit
     * that also crosses ConditionRed or kills has another state (0x5F5390, c:418891-418907) and is silent.
     * The roll is off the scenario RNG there too.
     */
    private handleVoiceFeedback(event: any): void {
        const sounds = event.target.rules.voiceFeedback;
        const { prevHitPoints, hitPoints, maxHitPoints } = event;
        const half = maxHitPoints >> 1;
        const red = maxHitPoints * this.game.rules.audioVisual.conditionRed;
        if (sounds?.length &&
            event.target.owner === this.player &&
            hitPoints > 0 && prevHitPoints >= half && hitPoints < half &&
            !(prevHitPoints > red && hitPoints < red) &&
            Math.random() < 0.3) {
            this.worldSound.playEffect(sounds[Math.floor(Math.random() * sounds.length)], event.target, event.target.owner);
        }
    }
    private handleDamageSound(event: any): void {
        if (event.target.isBuilding() && !event.target.wallTrait) {
            const damagePercent = (event.damageHitPoints / event.target.healthTrait.maxHitPoints) * 100;
            const rules = this.game.rules.audioVisual;
            const redThreshold = 100 * rules.conditionRed;
            const yellowThreshold = 100 * rules.conditionYellow;
            const health = event.target.healthTrait.health;
            if ((health <= yellowThreshold && yellowThreshold < health + damagePercent) ||
                (health <= redThreshold && redThreshold < health + damagePercent)) {
                this.worldSound.playEffect(SoundKey.BuildingDamageSound, event.target, event.target.owner);
            }
        }
    }
    private handleInfiltrationEva(event: any): void {
        const outcome = event.outcome;
        const lines = outcome && INFILTRATION_EVA_LINES[outcome.branch as InfiltrationBranch];
        if (!lines || !this.player) {
            return;
        }
        // Retail voices the line only when RadarEventClass::Create made the local event (v14); the victim's super weapon
        // line is the one exception (asm:151163-151166). A victim with a SpySat building hears no Radar line (+22394).
        const radarMuted = outcome.branch === InfiltrationBranch.Radar && outcome.victimSpySat;
        let played: string[] | undefined;
        if (event.target.owner === this.player) {
            if (outcome.victimEvent || outcome.branch === InfiltrationBranch.SuperWeapon) {
                played = lines[0];
            }
        }
        else if (event.source.owner === this.player && outcome.spyEvent) {
            played = lines[1];
        }
        if (played && !radarMuted) {
            for (const line of played) {
                this.eva.play(line);
            }
        }
    }
    private handleRadarEventSound(event: any): void {
        // Retail plays these only when RadarEventClass::Create made the event (FootClass::Destroyed 0x4D98C0, CompleteProduction).
        // A map trigger's TAction 55 (c:610277-610281) creates the event silently, so a line needs `announce`.
        if (event.radarEventType === RadarEventType.UnitLost) {
            if (event.announce && event.target === this.player) {
                this.eva.play('EVA_UnitLost');
            }
            return;
        }
        if (event.radarEventType === RadarEventType.UnitProduced) {
            if (event.announce && event.target === this.player) {
                this.eva.play('EVA_UnitReady');
            }
            return;
        }
        // RadarEventClass::Create 0x65FA70 made the event; retail plays the line of each site for its owner (1.8n).
        const createdLine = CREATED_EVENT_EVA_LINES[event.radarEventType as RadarEventType];
        if (createdLine) {
            if (event.announce && event.target === this.player) {
                this.eva.play(createdLine);
            }
            return;
        }
        // The under-attack and super weapon detected lines are voiced by their game sites only, as above.
        if (!event.announce) {
            return;
        }
        if (event.radarEventType === RadarEventType.BaseUnderAttack || event.radarEventType === 'BaseUnderAttack') {
            if (event.target === this.player) {
                this.eva.play('EVA_OurBaseIsUnderAttack');
                this.sound.play(SoundKey.BaseUnderAttackSound, ChannelType.Effect);
            }
            else if (this.player && this.game.alliances.areAllied(this.player, event.target)) {
                this.eva.play('EVA_OurAllyIsUnderAttack');
                this.sound.play(SoundKey.BaseUnderAttackSound, ChannelType.Effect);
            }
        }
        else if (event.radarEventType === RadarEventType.HarvesterUnderAttack || event.radarEventType === 'HarvesterUnderAttack') {
            if (event.target === this.player) {
                this.eva.play('EVA_OreMinerUnderAttack');
            }
        }
        else if ((event.radarEventType === RadarEventType.EnemyObjectSensed || event.radarEventType === 'EnemyObjectSensed') && event.target === this.player) {
            const building = this.game.map.getGroundObjectsOnTile(event.tile).find((object: any) => object.isBuilding() && object.superWeaponTrait);
            const superWeaponType = building?.superWeaponTrait?.getSuperWeapon(building)?.rules.type;
            const eva = detectedSuperWeaponEvaByType.get(superWeaponType);
            if (eva) {
                this.eva.play(eva);
            }
        }
    }
    private handleSuperWeaponReadySound(event: any): void {
        if (event.target.owner === this.player) {
            const eva = event.target.rules?.type !== undefined
                ? superWeaponReadyEvaByType.get(event.target.rules.type)
                : undefined;
            if (eva) {
                this.eva.play(eva);
            }
        }
    }
    private handleSuperWeaponActivateSound(event: any): void {
        if (!event.noSfxWarning) {
            const eva = superWeaponActivateEvaByType.get(event.target);
            if (eva) {
                this.eva.play(eva);
            }
            // Retail SuperClass::Launch 0x6CC390 calls VoxClass::Silence on the type's Ready line when
            // isPlayer is set; HouseClass::FireSuperWeapon 0x4FAE50 passes `this == HouseClass::Player`.
            // It runs after the Activated line is played (Chrono asm:1238260-1238271; nuke 0x6CDC93
            // then 0x6CDCBE). A crate or trigger effect (noSfxWarning) never reaches Launch.
            if (this.player && event.owner === this.player) {
                const ready = superWeaponReadyEvaByType.get(event.target);
                if (ready) {
                    this.eva.silence(ready);
                }
            }
            const sound = superWeaponActivateSoundByType.get(event.target);
            if (sound) {
                this.worldSound.playEffect(sound, Coords.tile3dToWorld(event.atTile.rx, event.atTile.ry, event.atTile.z), event.owner);
            }
        }
        if (event.target === SuperWeaponType.GeneticConverter) {
            this.playGeneticMutatorActivateSound(event);
        }
        this.playTargetCellLaunchSound(event);
        const message = superWeaponActivateMessageByType.get(event.target);
        if (message) {
            // Only the lightning storm has the fixed Ion.cpp timeout; any other
            // launch message would keep the default MessageDelay timeout.
            const timeoutTicks = event.target === SuperWeaponType.LightningStorm
                ? LIGHTNING_STORM_MESSAGE_TIMEOUT_TICKS
                : undefined;
            this.messageList.addSystemMessage(this.strings.get(message), this.player ?? 'grey', timeoutTicks);
        }
    }
    /**
     * Retail SuperClass::Launch case 9 (SuperClass_Launch_0x6CC390.c:794-797):
     * the EVA line is gated on MuteSWLaunches, the sound is not - it plays
     * [AudioVisual] GeneticMutatorActivateSound at the target cell's coords,
     * raised to the deck when the cell carries a bridge (:781-783).
     */
    private playGeneticMutatorActivateSound(event: any): void {
        const sound = this.game.rules.audioVisual.geneticMutatorActivateSound;
        this.playTargetCellSound(event, sound, true);
    }
    private playTargetCellSound(event: any, sound: string | undefined, onDeck: boolean): void {
        if (!sound) {
            return;
        }
        const tile = event.atTile;
        const z = (onDeck ? deckElevationOnTile(this.game.map.tileOccupation, tile) : undefined) ?? tile.z;
        this.worldSound.playEffect(sound, Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, z), event.owner);
    }
    /**
     * Retail SuperClass::Launch plays these at the target cell, outside the MuteSWLaunches gate:
     * case 7 [AudioVisual] PsychicDominatorActivateSound (asm:1238341-354), case 11
     * PsychicRevealActivateSound (asm:1239156-165), case 10 the Force Shield type's own
     * StartSound, raised to the deck on a bridge cell.
     */
    private playTargetCellLaunchSound(event: any): void {
        let sound: string | undefined;
        let onDeck = false;
        switch (event.target) {
            case SuperWeaponType.PsychicDominator:
                sound = this.game.rules.audioVisual.psychicDominatorActivateSound;
                break;
            case SuperWeaponType.PsychicReveal:
                sound = this.game.rules.audioVisual.psychicRevealActivateSound;
                break;
            case SuperWeaponType.ForceShield:
                sound = event.superWeaponRules?.startSound;
                onDeck = true;
                break;
        }
        this.playTargetCellSound(event, sound, onDeck);
    }
    /**
     * Retail InfantryClass::Mission_Enter 0x519630: an infantryman entering a Grinding building
     * plays [AudioVisual] EnterGrinderSound (asm:500591-604), one entering an InfantryAbsorb
     * building EnterBioReactorSound (asm:501551-564), both at the entrant. Vehicles play nothing.
     */
    private handleEnterObjectSound(event: any): void {
        const entrant = event.source;
        const building = event.target;
        if (!event.playsEnterSound || !entrant?.isInfantry?.() || !building?.isBuilding?.()) {
            return;
        }
        const audioVisual = this.game.rules.audioVisual;
        const sound = building.rules.grinding
            ? audioVisual.enterGrinderSound
            : building.rules.infantryAbsorb
                ? audioVisual.enterBioReactorSound
                : undefined;
        if (sound) {
            this.worldSound.playEffect(sound, entrant.position.worldPosition, entrant.owner);
        }
    }
    private handleLightningStormManifestSound(event: any): void {
        this.messageList.addSystemMessage(this.strings.get('TXT_LIGHTNING_STORM'), this.player ?? 'grey', LIGHTNING_STORM_MESSAGE_TIMEOUT_TICKS);
        this.worldSound.playEffect(SoundKey.StormSound, Coords.tile3dToWorld(event.target.rx, event.target.ry, event.target.z));
    }
    private handleWarheadDetonateSound(event: any): void {
        if (event.isLightningStrike) {
            this.worldSound.playEffect(SoundKey.LightningSounds, event.position);
        }
    }
    /**
     * Retail DiskLaserClass::Update 0x4A7340: the first ring step plays
     * [AudioVisual] DiskLaserChargeUp (.c:140789-140791) and the final step the
     * weapon's Report (.c:140766), both at the ring point of that step - as
     * rulesmd.ini says, "the Report on DiskLaser will sound at the end of the ring".
     */
    private handleDiskLaserStepSound(event: any): void {
        const at = event.segments[0].from;
        const owner = event.firer.owner;
        if (event.step === 0) {
            const chargeUp = this.game.rules.audioVisual.diskLaserChargeUp;
            if (chargeUp) {
                this.worldSound.playEffect(chargeUp, at, owner);
            }
        }
        if (event.final) {
            const report: string[] = event.weapon.rules.report ?? [];
            if (report.length) {
                this.worldSound.playEffect(report[Math.floor(Math.random() * report.length)], at, owner);
            }
        }
    }
    private handleMindControlCaptureSound(event: any): void {
        const sound = this.game.rules.audioVisual.yuriMindControlSound;
        if (sound && (event.controller.owner === this.player || event.prevOwner === this.player)) {
            this.worldSound.playEffect(sound, event.target.position.worldPosition, event.target.owner);
        }
    }
    private handleMindControlReleaseSound(event: any): void {
        const sound = event.target.rules.mindClearedSound ?? this.game.rules.audioVisual.mindClearedSound;
        if (sound) {
            this.worldSound.playEffect(sound, event.target.position.worldPosition, event.target.owner);
        }
    }
    /** Retail: VocClass::PlayAt(Rules->MasterMindOverloadDeathSound) at the controller. */
    private handleMindControlOverloadSound(event: any): void {
        const sound = this.game.rules.audioVisual.masterMindOverloadDeathSound;
        if (sound) {
            this.worldSound.playEffect(sound, event.target.position.worldPosition, event.target.owner);
        }
    }
    private handleObjectDestroySound(event: any): void {
        const target = event.target;
        let sound: string | undefined;
        let position = target.position.worldPosition;
        if (!event.attackerInfo && target.deathType === DeathType.Crush && isWallObject(target) && target.isBuilding()) {
            // Placed walls have no killer. The cell's overlay supplies the sound.
            const overlay = target.art.toOverlay;
            if (overlay) sound = this.game.rules.getOverlay(overlay).crushSound;
        }
        else if (isCrushKill(event.attackerInfo)) {
            // Retail UnitClass::TryCrushCell (0x7416A0) plays the VICTIM's
            // CrushSound at the CRUSHER's location. A crush deals no damage, so
            // the DieSound the damage path would play never happens. Keyed on
            // the crush pass's killer info, not on DeathType.Crush, which the
            // Chronosphere landing also sets on a kill that keeps its DieSound.
            sound = target.rules.crushSound;
            position = (event.attackerInfo?.obj ?? target).position.worldPosition;
        }
        else if (target.isTechno() && !target.limboData?.destroyedByUnInit) {
            // A passenger removed with its transport is silent: retail takes it
            // out through RegisterDestruction + UnInit (0x707CB0, 0x737C90),
            // which plays no DieSound. TransportTrait.removePassenger marks it.
            // A passenger killed on its own inside a live transport is not marked.
            // A controller that burned itself down dies with its normal DieSound:
            // MasterMindOverloadDeathSound is an overloading cue played at the
            // first damaging tick (EventType.MindControlOverload), not a death
            // sound - CaptureManager::HandleOverload plays it, nothing at death.
            sound = target.rules.dieSound;
            if (!sound && target.isBuilding()) {
                sound = SoundKey.BuildingDieSound as any;
            }
        }
        if (sound) {
            this.worldSound.playEffect(sound, position, target.owner);
        }
    }
    private handleObjectSpawnSound(event: any): void {
        const gameObject = event.gameObject;
        if (gameObject.isTechno() && gameObject.rules.createSound) {
            this.worldSound.playEffect(gameObject.rules.createSound, gameObject, gameObject.owner);
        }
    }
    /**
     * Sidebar placement plays [AudioVisual] BuildingSlam; a morph (MCV, Slave Miner) plays the
     * deploying vehicle's own DeploySound instead - retail TechnoClass::Deploy 0x7393C0
     * (asm:1421102-1421115). No second BuildingDrop (Rules+0x7C0) play was found: nothing in
     * gamemd reads that field through RulesClass_Instance.
     */
    private handleBuildingPlaceSound(event: any): void {
        const building = event.target;
        if (event.deployedFrom) {
            const deploySound = event.deployedFrom.rules.deploySound;
            if (deploySound) {
                this.worldSound.playEffect(deploySound, building, building.owner);
            }
            return;
        }
        this.worldSound.playEffect(SoundKey.BuildingSlam, building, building.owner);
    }
    private handlePlayerDefeatedSound(event: any): void {
        const player = event.target;
        if (player === this.player && !this.player.isObserver) {
            return;
        }
        if (!player.resigned) {
            const playerName = player.isAi
                ? this.strings.get(aiUiNames.get(player.aiDifficulty) ?? 'GUI:AIDummy')
                : player.name;
            this.eva.play(player !== this.player ? 'EVA_PlayerDefeated' : 'EVA_YouHaveLost');
            this.messageList.addSystemMessage(this.strings.get('TXT_PLAYER_DEFEATED', playerName), player);
        }
    }
    /**
     * Retail sub_508F60 (asm:469653-469661, 469683-469691): only the local player hears SpySatDeactivationSound /
     * SpySatActivationSound, played by PlayVocClass 0x750920 = PlayGlobal (centre pan, no position, no shroud test).
     * The names come from [AudioVisual] through the sound registry (Rules::ReadMiscINI asm:1066854, 1066876).
     */
    private handleSpySatChangeSound(event: any): void {
        if (event.target === this.player) {
            this.sound.play(event.active ? SoundKey.SpySatActivationSound : SoundKey.SpySatDeactivationSound, ChannelType.Effect);
        }
    }
    private handleUnitPromoteSound(event: any): void {
        if (event.target.owner === this.player) {
            const isElite = event.target.veteranLevel === 'Elite';
            this.sound.play(isElite ? SoundKey.UpgradeEliteSound : SoundKey.UpgradeVeteranSound, ChannelType.Effect);
            this.eva.play('EVA_UnitPromoted');
        }
    }
    private handleCratePickupSound(event: any): void {
        const crateType = event.target?.type;
        let sound = crateSoundByType.get(crateType);
        if (!sound && crateType === PowerupType.HealBase) {
            sound = this.game.rules.crateRules.healCrateSound;
        }
        const eva = crateEvaByType.get(crateType);
        const isHostilePickup = this.player &&
            !this.player.isObserver &&
            event.player !== this.player &&
            !this.game.alliances.areAllied(event.player, this.player);
        if (isHostilePickup) {
            return;
        }
        if (sound) {
            const position = Coords.tile3dToWorld(event.tile.rx, event.tile.ry, event.tile.z);
            this.worldSound.playEffect(sound, position, event.player);
        }
        if (eva) {
            this.eva.play(eva);
        }
    }
    handleOrderPushed(unit: any, orderType: any, feedbackType: any, feedbackWeapon?: any): void {
        // A key order (deploy, stop) is pushed even with nothing selected: no unit, no voice.
        if (!unit || !canTakeOrders(unit)) {
            return;
        }
        const now = Date.now();
        if (!this.lastFeedbackTime || now - this.lastFeedbackTime >= 250) {
            let sound: string | undefined;
            // feedbackType is the numeric OrderFeedbackType enum (the old string
            // cases here never matched, silencing all order acknowledgments).
            switch (feedbackType) {
                case OrderFeedbackType.Attack:
                    sound = selectAttackVoice(unit.rules, feedbackWeapon, unit.veteranLevel === VeteranLevel.Elite);
                    break;
                case OrderFeedbackType.Move:
                    sound = unit.rules.voiceMove;
                    break;
                case OrderFeedbackType.Enter:
                    sound = unit.rules.voiceEnter || unit.rules.voiceMove;
                    break;
                case OrderFeedbackType.Capture:
                    sound = unit.rules.voiceCapture || unit.rules.voiceSpecialAttack;
                    break;
                case OrderFeedbackType.SpecialAttack:
                    sound = unit.rules.voiceSpecialAttack || unit.rules.voiceAttack;
                    break;
                case OrderFeedbackType.Harvest:
                    sound = unit.rules.voiceHarvest || unit.rules.voiceMove;
                    break;
                case OrderFeedbackType.Deploy:
                    // Retail VoiceDeploy 0x708E00 (Type+0x590): no fallback, a type without the key stays silent.
                    sound = unit.rules.voiceDeploy;
                    break;
            }
            if (sound) {
                const handle = this.sound.play(sound, ChannelType.Effect);
                if (handle && unit.rules.undeploysInto) {
                    this.orderVoices.set(unit, { handle, pending: this.orderVoices.get(unit)?.pending });
                }
                this.lastFeedbackTime = now;
            }
        }
    }
    handleSelectionChangeEvent(event: any): void {
        if (event.selection.length && event.selection[0].owner === this.player) {
            const now = Date.now();
            const canPlayFeedback = !this.lastFeedbackTime || now - this.lastFeedbackTime >= 250;
            if (canPlayFeedback) {
                this.lastFeedbackTime = now;
                event.selection.forEach((unit: any) => {
                    // An enslaved slave answers with its own line ([SLAV]
                    // VoiceSelectEnslaved) — selecting it is all the player can do.
                    // Retail VoiceSelect 0x708EB0 order: enslaved, then offline (an offline
                    // unit answers VoiceSelectDeactivated or stays silent), then VoiceSelect.
                    const sound = isEnslaved(unit) && unit.rules.voiceSelectEnslaved
                        ? unit.rules.voiceSelectEnslaved
                        : unit.robotControlTrait?.isOffline()
                            ? unit.rules.voiceSelectDeactivated
                            : unit.rules.voiceSelect;
                    if (sound) {
                        this.sound.play(sound, ChannelType.Effect);
                    }
                });
            }
        }
    }
}
