import { CloakState } from '@/game/gameobject/trait/CloakableTrait';
import { describe, expect, test } from 'bun:test';
// Weapon / trait modules sit in an import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { ArmorType } from '@/game/type/ArmorType';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
// A namespace import: selectNavalTargeting is new, and a named import of a
// missing export would fail the whole file instead of the tests that use it.
import * as WeaponTargetingModule from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { Target } from '@/game/Target';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandTargeting } from '@/game/type/LandTargeting';
import { LandType } from '@/game/type/LandType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';

// Task yr-select-weapon-retail (yr-port 5.4zg). Retail TechnoClass::SelectWeapon
// 0x6F3330 (gamemd.exe.c:625701-625827), its naval helper 0x6F3820 and the
// NavalTargeting/LandTargeting legality of TechnoClass::GetFireError 0x6FC0B0
// (c:631927-631958). The branch letters A-R are those of the task doc's table
// (kflow/tasks/ACTIVE/yr-select-weapon-retail).
//
// Real: TechnoRules, WeaponRules, WarheadRules, ProjectileRules and
// WeaponTargeting parsed from the stock rulesmd.ini excerpt below, and
// AttackTrait.selectWeaponVersus / retailWeaponSlot. Faked: the firer and
// target objects (owner, cell, traits) and the world.
//
// LandType values below are OURS (Beach 3, Water 7), not retail's (Beach 6, Water 2).

/** Stock rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini). The type sections keep only
 * the keys the chooser and the legality test read (and FV/YTNK only the Weapon<n> lines used here); the
 * weapon, warhead and projectile sections are whole, minus comments. Stock has no [Special] warhead:
 * Warhead=Special resolves to the country section, as it does in the game's own rules. */
const STOCK = `
[BORIS]
Primary=AKM
Secondary=Flare
NavalTargeting=4
Armor=flak
AirstrikeTeamType=BPLN

[YAREFN]
Armor=medium
Primary=20mmRapid
ResourceGatherer=yes
ResourceDestination=yes

[SQD]
Primary=SquidGrab
Secondary=SquidPunch
NavalTargeting=3
LandTargeting=1
Organic=yes
Armor=light
Underwater=yes
Naval=yes
SpeedType=Float

[BSUB]
Primary=BoomerTorpedo
Secondary=CruiseLauncher
NavalTargeting=7
LandTargeting=2
Naval=yes
Armor=heavy
Underwater=yes
SpeedType=Float
Unnatural=yes

[LCRF]
Armor=light
Naval=yes
SpeedType=Hover

[ADOG]
Primary=GoodTeeth
Secondary=VirtualScanner
NavalTargeting=6
Armor=none

[DEST]
Primary=155mm
Secondary=ASWLauncher
NavalTargeting=1
Naval=yes
Armor=heavy
SpeedType=Float

[FV]
Primary=HoverMissile
Armor=light
TurretCount=4
WeaponCount=17
Weapon1=HoverMissile
Weapon3=CRM60

[SREF]
Armor=light
TurretCount=4
WeaponCount=1
Weapon1=Comet

[YTNK]
Primary=AGGattling
Secondary=AAGattling
Armor=light
IsGattling=yes
TurretCount=1
WeaponCount=6
Weapon1=AGGattling
Weapon2=AAGattling
Weapon3=AGGattling2
Weapon4=AAGattling2
WeaponStages=3
Stage1=200
Stage2=400
Stage3=600

[HTK]
Primary=FlakTrackGun
Secondary=FlakTrackAAGun
Armor=heavy

[FLAKT]
Primary=FlakGuyGun
Secondary=FlakGuyAAGun
Armor=none

[HYD]
Primary=FlakTrackGun
Secondary=FlakWeapon
Naval=yes
Armor=heavy
SpeedType=Float

[TELE]
Primary=MagneticBeam
Secondary=MagneShake
Armor=light

[DISK]
Primary=DiskLaser
Secondary=DiskDrain
Armor=light
SpeedType=Hover

[TESLA]
Armor=steel
Overpowerable=true
Primary=CoilBolt
Secondary=OPCoilBolt
Drainable=yes

[SHK]
Primary=ElectricBolt
Secondary=AssaultBolt
Armor=Plate

[SCHP]
Primary=BlackHawkCannon
Secondary=160mm
Armor=light
SpeedType=Hover
DeployFire=yes

[CAOS]
Primary=ChaosAttack
Secondary=VirtualScanner
NavalTargeting=6
Armor=light
DeployFire=yes

[GHOST]
Primary=MP5
Secondary=Sapper
NavalTargeting=4
Armor=flak
SpeedType=Amphibious

[E1]
Primary=M60
Secondary=Para
Armor=none
DeployFire=yes

[GAPOWR]
Armor=wood
Drainable=yes

[NAYARD]
Armor=concrete
Naval=yes

[AKM]
Damage=65
ROF=20
Range=7
Projectile=InvisibleLow
Speed=100
Warhead=BORISWH
Report=BorisAttack
AssaultAnim=UCBLOOD

[Flare]
Damage=1
ROF=60
Range=12
Warhead=AirstrikeFlare
MigAttackCursor=yes
Projectile=Invisible
IsLine=true
IsHouseColor=true

[20mmRapid]
Damage=30
ROF=20
Range=5.5
Projectile=InvisibleLow
Speed=100
Warhead=HARVWH
Report=WarMinerAttack
Anim=GUNFIRE

[SquidGrab]
Damage=15
ROF=99
Range=1.5
CellRangefinding=yes
Projectile=SQDJUMP
Speed=30
DecloakToFire=no
Warhead=ParasitePlus
LimboLaunch=yes
Report=SquidAttack
Anim=SQDG_N,SQDG_NE,SQDG_E,SQDG_SE,SQDG_S,SQDG_SW,SQDG_W,SQDG_NW

[SquidPunch]
Damage=100
ROF=32
Range=1.83
Projectile=InvisibleLow
Speed=30
Warhead=HE
Report=SquidAttackNonShip

[BoomerTorpedo]
Damage=60
ROF=120
Range=7
Projectile=Torpedo
Speed=25
Report=BoomerAttack2
Warhead=APSplash2
DecloakToFire=no
Burst=2

[CruiseLauncher]
Damage=25
ROF=50
Burst=2
Range=20
MinimumRange=8
Spawner=yes
Projectile=InvisibleHigh
Speed=15
Warhead=Special
OmniFire=yes
Report=BoomerAttack1

[GoodTeeth]
Damage=30
ROF=30
Range=1.5
CellRangefinding=yes
Projectile=ADOGJUMP
Speed=30
Warhead=ParasiteDog
LimboLaunch=yes
Report=DogAttack
FireInTransport=no

[VirtualScanner]
Damage=1
Range=5
NeverUse=yes
Projectile=InvisibleAll
Warhead=SA
Speed=100

[155mm]
Damage=60
ROF=110
Range=8
MinimumRange=0
Projectile=Ballistic
Speed=10
Warhead=ARTYHE
Report=DestroyerAttack
Anim=GUNFIRE
Lobber=no

[ASWLauncher]
Damage=1
ROF=150
Range=-2
Spawner=yes
Projectile=ASWVirt
Speed=10
Warhead=Special
OmniFire=yes

[HoverMissile]
Damage=25
ROF=50
Range=6
Burst=2
Projectile=AAHeatSeeker2
Speed=40
Warhead=HE
Report=SeawolfAttack
MinimumRange=1

[CRM60]
Damage=25
ROF=15
Range=6
Projectile=InvisibleLow
Speed=100
Warhead=SSA
Report=IFVAttackGround
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW

[Comet]
Damage=100
ROF=100
Range=10
Projectile=LargeCometP
Speed=40
Report=PrismTankAttack
Warhead=CometWH
Bright=yes
IsHouseColor=true
LaserOuterSpread= 0,0,0
LaserDuration = 15
IsLaser=true

[AGGattling]
Damage=25
ROF=16
Range=5
Projectile=Invisiblelow
Speed=100
Warhead=GattWH
Report=GattlingGunAttackLoop1
Burst = 2
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW

[AAGattling]
Damage=25
ROF=16
Range=8
Projectile=Invisible4
Speed=100
Warhead=GattWH
Report=GattlingGunAttackLoop1
Burst = 2
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW

[AGGattling2]
Damage=25
ROF=16
Range=5
Projectile=Invisiblelow
Speed=100
Warhead=SA
Report=GattlingGunAttackLoop2
Anim=GUNFIRE
Burst = 2

[AAGattling2]
Damage=30
ROF=8
Range=8
Projectile=Invisible4
Speed=100
Warhead=GattWH
Report=GattlingGunAttackLoop2
Anim=GUNFIRE
Burst = 2

[FlakTrackGun]
Damage=25
ROF=25
Range=5
Projectile=FlakTProj
Speed=50
Report=FlakTrackAttackGround
Warhead=FlakTWH
Anim=GUNFIRE

[FlakTrackAAGun]
Damage=35
ROF=25
Range=10
Projectile=FlakProj
Speed=100
Report=FlakTrackAttackAir
Warhead=FlakWH
Anim=GUNFIRE

[FlakGuyGun]
Damage=20
ROF=20
Range=5
Projectile=FlakTProj
Speed=50
Report=FlakTrackAttackGround
Warhead=FlakTWH
Anim=GUNFIRE

[FlakGuyAAGun]
Damage=20
ROF=25
Range=8
Projectile=FlakProj
Speed=100
Report=FlakTrackAttackAir
Warhead=FlakGuyWH
Anim=GUNFIRE

[FlakWeapon]
Damage=40
ROF=20
Range=12
Projectile=FlakProj
Speed=100
Report=FlakCannonAttack
Warhead=FlakWH
Anim=GUNFIRE

[MagneticBeam]
Damage=5000
ROF=20
Range=12
MinimumRange=3
Speed=100
Projectile=InvisibleHigh
Warhead=LocomotorBeam
Report=MagnetronAttack
IsMagBeam=yes

[MagneShake]
Damage=80
ROF=110
Range=10
Projectile=InvisibleHigh
Spread=2
Speed=40
Report=MagnetronMagneShake
Warhead=MagneShakeWH
IsMagBeam=yes

[DiskLaser]
Damage=90
ROF=80
Range=7
Projectile=InvisibleAll
Speed=40
Report=FloatingDiscAttack
Warhead=DiskWH
Bright=yes
LaserInnerColor=216,0,184
LaserOuterColor=80,0,88
LaserOuterSpread=0,0,0
LaserDuration=15
DiskLaser=yes
OmniFire=yes

[DiskDrain]
Damage=1
Burst=1
ROF=50
Range=1.5
CellRangefinding=yes
Projectile=InvisibleVertical
Speed=20
Warhead=AntiB
Report=KirovAttack
OmniFire=yes
FireOnce=yes
DrainWeapon=yes
FireWhileMoving=no

[CoilBolt]
Damage=200
ROF=80
Range=7
Speed=100
Warhead=Electric
Report=TeslaCoilAttack
Projectile=Invisible
IsElectricBolt=true

[OPCoilBolt]
Damage=300
ROF=80
Range=8
Speed=100
Warhead=Electric
Report=TeslaCoilSuper
Projectile=InvisibleHigh
IsElectricBolt=true
IsAlternateColor=true

[ElectricBolt]
Damage=50
ROF=60
Range=3
Speed=100
Warhead=Shock
Report=TeslaTroopAttack
Projectile=InvisibleLow
IsElectricBolt=true
AssaultAnim=UCELEC

[AssaultBolt]
Damage=10
ROF=25
Range=1.83
Speed=100
Warhead=ElectricAssault
Report=TeslaTroopRechargeCoil
Projectile=InvisibleLow
IsElectricBolt=true
IsAlternateColor=true

[BlackHawkCannon]
Damage=35
ROF=40
Range=6
Projectile=QuadShell
Speed=100
Warhead=SA
Report=BlackOpsAttack
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW
OmniFire=yes

[160mm]
Damage=90
ROF=100
Range=12
MinimumRange=0
Projectile=Ballistic
Speed=10
Warhead=SCHOPWH
Report=SeigeChopperAttackDeployed
Anim=GUNFIRE
Lobber=no

[ChaosAttack]
Damage=600
ROF=30
Range=3
Projectile=InvisibleLow
Speed=30
Warhead=PsychGasCreate
Report=ChaosDroneAttack
OmniFire=yes
AreaFire=yes

[MP5]
Damage=125
ROF=10
Range=6
Projectile=InvisibleLow
Speed=100
Warhead=HollowPoint
Report=SealAttack
AssaultAnim=UCBLOOD

[Sapper]
Damage=2500
ROF=100
Range=1.5
CellRangefinding=yes
Projectile=Invisible
Warhead=Mechanical
Report=SealPlaceBomb
SabotageCursor=yes

[M60]
Damage=15
ROF=20
Range=4
Projectile=InvisibleLow
Speed=100
Warhead=SA
Report=GIAttack
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW
OccupantAnim=UCFLASH

[Para]
Damage=25
ROF=15
Range=5
Projectile=InvisibleLow
Speed=100
Warhead=SSA
Report=GIAttackDeployed
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW
OccupantAnim=UCFLASH

[InvisibleLow]
Inviso=yes
Image=none
SubjectToCliffs=yes
SubjectToElevation=yes
SubjectToWalls=yes

[BORISWH]
Verses=200%,200%,100%,50%,50%,50%,1%,1%,1%,100%,100%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=70%

[AirstrikeFlare]
Verses=0%,0%,0%,0%,0%,0%,1%,1%,1%,0%,0%
Rocker=no
Sparky=no
Airstrike=yes

[Invisible]
Inviso=yes
Image=none

[HARVWH]
Verses=100%,80%,70%,50%,20%,20%,20%,15%,10%,400%,100%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=50%

[SQDJUMP]
Inviso=yes
Image=none
AA=no
Arm=2
ROT=8
Shadow=no
Proximity=yes
Ranged=yes
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=yes

[ParasitePlus]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
Parasite=yes
Culling=yes
Paralyzes=32767
InfDeath=1
Rocker=yes

[HE]
CellSpread=.5
PercentAtMax=.5
Wall=yes
Wood=yes
Verses=100%,100%,100%,70%,70%,35%,75%,40%,20%,80%,100%
Conventional=yes
Rocker=no
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
Deform=10%
DeformThreshhold=300
Tiberium=yes
Sparky=no
ProneDamage=70%

[Torpedo]
Arm=2
Shadow=no
Ranged=yes
Image=SUBT
ROT=12
AA=no
AG=yes
Level=yes

[APSplash2]
CellSpread=.5
PercentAtMax=.8
Wall=yes
Wood=yes
Verses=100%,100%,100%,75%,100%,100%,65%,65%,60%,25%,100%
Conventional=yes
InfDeath=3
AnimList=S_CLSN16,S_CLSN22,S_CLSN30,S_CLSN42,S_CLSN58
ProneDamage=50%

[InvisibleHigh]
Inviso=yes
Image=none
SubjectToElevation=yes

[Special]
UIName=Name:Special
Name=JP
Suffix=JP
Prefix=J
Color=Grey
Side=Mutant
SmartAI=yes
MultiplayPassive=true

[ADOGJUMP]
Image=ADOGP
AA=no
Arm=2
ROT=8
Shadow=no
Proximity=yes
Ranged=yes
FirersPalette=yes
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=yes

[ParasiteDog]
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
Parasite=yes
InfDeath=1
Rocker=yes

[InvisibleAll]
Inviso=yes
Image=none
AA=yes
AG=yes

[SA]
Verses=100%,80%,80%,50%,25%,25%,75%,50%,25%,100%,100%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=70%

[Ballistic]
Image=120MM
Arcing=true
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=no

[ARTYHE]
CellSpread=1
PercentAtMax=.25
Wall=yes
Wood=yes
Verses=100%,80%,60%,100%,60%,60%,100%,100%,60%,100%,100%
Conventional=yes
Rocker=yes
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG
Deform=15%
DeformThreshhold=120
Tiberium=yes
Bright=yes
ProneDamage=50%

[ASWVirt]
AG=no
AA=no
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no

[AAHeatSeeker2]
Arm=2
Shadow=no
Proximity=no
Ranged=yes
AA=yes
AG=yes
Image=DRAGON
ROT=60
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no

[SSA]
Verses=100%,100%,100%,60%,40%,40%,75%,50%,25%,100%,100%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=80%

[LargeCometP]
ShrapnelWeapon=CometFragment
ShrapnelCount=5
Inviso=yes
Image=none
SubjectToCliffs=yes
SubjectToElevation=no
SubjectToWalls=no

[CometWH]
Wall=no
Verses=100%,100%,100%,75%,50%,50%,200%,200%,200%,100%,100%
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070

[GattWH]
Verses=100%,80%,70%,50%,30%,10%,10%,5%,3%,200%,50%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=70%

[Invisible4]
Inviso=yes
Image=none
AA=yes
AG=no

[FlakTProj]
Image=120MM
Arcing=true
Inviso=no
AA=no
AG=yes
Shadow=no
Inaccurate=yes
FlakScatter=yes
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=yes

[FlakTWH]
CellSpread=1.0
PercentAtMax=1.0
Verses=150%,125%,100%,60%,10%,10%,30%,20%,10%,100%,100%
AnimList=HTRKPUFF
InfDeath=3
Conventional=yes

[FlakProj]
Image=none
Inviso=yes
AA=yes
AG=no
Shadow=no
Ranged=yes
Inaccurate=yes
FlakScatter=yes
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=no

[FlakWH]
CellSpread=1.0
PercentAtMax=.1
Verses=150%,80%,50%,100%,100%,20%,0%,0%,0%,100%,100%
AnimList=SMKPUFF
InfDeath=3

[FlakGuyWH]
CellSpread=1.0
PercentAtMax=.2
Verses=150%,100%,50%,80%,80%,20%,0%,0%,0%,100%,100%
AnimList=SMKPUFF
InfDeath=3

[LocomotorBeam]
Verses=0%,0%,0%,100%,100%,100%,0%,0%,0%,100%,0%
IsLocomotor=yes
Locomotor={92612C46-F71F-11d1-AC9F-006008055BB5}

[MagneShakeWH]
Verses=0%,0%,0%,0%,100%,0%,100%,100%,100%,0%,0%
Bullets=yes

[DiskWH]
Wall=no
Verses=100%,100%,100%,50%,50%,50%,100%,100%,100%,100%,100%
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
InfDeath=7
PenetratesBunker=yes

[InvisibleVertical]
Inviso=yes
Image=none
Vertical=yes

[AntiB]
Verses=0%,0%,0%,0%,0%,0%,100%,100%,100%,0%,0%
Bullets=yes

[Electric]
Verses=100%,100%,100%,85%,100%,100%,50%,50%,50%,200%,100%
InfDeath=5
Wood=yes
Wall=yes
AnimList=TSTIMPCT

[Shock]
Verses=100%,100%,100%,85%,100%,100%,50%,50%,50%,200%,100%
InfDeath=5
Wood=yes
AnimList=TSTIMPCT

[ElectricAssault]
ElectricAssault=yes
Verses=0%,0,0%,0%,0%,0%,100%,100%,100%,50%,100%
InfDeath=5

[QuadShell]
Inviso=yes
Image=none
AA=yes
AG=yes
SubjectToElevation=no
SubjectToCliffs=no
SubjectToWalls=no

[SCHOPWH]
CellSpread=1
PercentAtMax=.25
Wall=yes
Wood=yes
Verses=100%,80%,60%,80%,50%,50%,100%,100%,60%,100%,100%
Conventional=yes
Rocker=yes
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG
Deform=15%
DeformThreshhold=120
Tiberium=yes
Bright=yes
ProneDamage=50%

[PsychGasCreate]
CellSpread=3
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,100%
InfDeath=1
AnimList=CDGAS
Psychedelic=yes

[HollowPoint]
Verses=200%,100%,100%,1%,1%,1%,1%,1%,1%,1%,100%
InfDeath=1
AnimList=PIFF
ProneDamage=100%
Bullets=yes

[Mechanical]
Verses=0%,0%,0%,100%,100%,100%,0%,0%,0%,100%,100%
InfDeath=0


[ORCA]
Armor=light

[CCOMAND]
Primary=ChronoMP5
Secondary=FakeC4
Armor=none
Teleporter=yes

[ChronoMP5]
Damage=125
ROF=10
Range=6
Projectile=InvisibleLow
Speed=100
Warhead=HollowPointNoBuilding
Report=SealAttack

[FakeC4]
Damage=5000
ROF=10
Range=1.5
CellRangefinding=yes
Projectile=InvisibleLow
Speed=100
Warhead=FakeC4WH
Report=SealPlaceBomb
SabotageCursor=yes

[FakeC4WH]
CellSpread=0
Verses=0%,0%,0%,0%,0%,0%,100%,100%,100%,0%,100%

[HollowPointNoBuilding]
Verses=200%,100%,75%,1%,1%,1%,0%,0%,0%,75%,100%
InfDeath=1
AnimList=PIFF
ProneDamage=100%
Bullets=yes
`;

/** Synthetic types and weapons for the branches stock does not isolate. `Sec` and `Pri` hit every armor
 * at 100%; the *Zero warhead does 0% to heavy armor, *Low 1%. */
const SYNTH = `
[SYN]
Primary=Pri
Secondary=Sec
Armor=heavy

[SOLO]
Primary=Pri
Armor=heavy

[Pri]
Damage=10
Projectile=Bullet
Warhead=FullWH

[Sec]
Damage=50
Projectile=Bullet
Warhead=FullWH

[PriZero]
Damage=10
Projectile=Bullet
Warhead=ZeroHeavyWH

[SecZero]
Damage=50
Projectile=Bullet
Warhead=ZeroHeavyWH

[PriLow]
Damage=10
Projectile=Bullet
Warhead=LowHeavyWH

[FullWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%

[ZeroHeavyWH]
Verses=100%,100%,100%,100%,100%,0%,100%,100%,100%,100%,100%

[LowHeavyWH]
Verses=100%,100%,100%,100%,100%,1%,100%,100%,100%,100%,100%

[Bullet]
AG=yes

[SECONLY]
Secondary=Sec
Armor=heavy

[THREATY]
Primary=PriZero
Secondary=SecAAOnly
Armor=heavy

[THREATOK]
Primary=PriZero
Secondary=Sec
Armor=heavy

[SecAAOnly]
Damage=50
Projectile=AAOnly
Warhead=FullWH

[AAOnly]
AA=yes
AG=no

[ROBOINF]
Armor=none
Organic=no

[MEATVEH]
Armor=light
Organic=yes

[HVYBLD]
Armor=heavy

[GATSYN]
Armor=light
IsGattling=yes
TurretCount=1
WeaponCount=4
Weapon1=Pri
Weapon2=Sec
Weapon3=Pri
Weapon4=SecAA
WeaponStages=2

[GATSYNR]
Armor=light
IsGattling=yes
TurretCount=1
WeaponCount=4
Weapon1=Pri
Weapon2=SecAA
Weapon3=Pri
Weapon4=Sec
WeaponStages=2

[GATSYNE]
Armor=light
IsGattling=yes
TurretCount=1
WeaponCount=4
Weapon1=Pri
Weapon2=Sec
Weapon3=Pri
Weapon4=SecAA
EliteWeapon1=Pri
EliteWeapon2=SecAA
EliteWeapon3=Pri
EliteWeapon4=Sec
WeaponStages=2

[SecAA]
Damage=50
Projectile=AAAndAG
Warhead=FullWH

[AAAndAG]
AA=yes
AG=yes
`;

const ini = new IniFile(STOCK + SYNTH);
/** Retail ini lookups ignore case; stock [AGGattling] names its projectile `Invisiblelow`. */
function section(name: string) {
    const s = ini.getSection(name) ??
        ini.getOrderedSections().find((x: any) => x.name.toLowerCase() === name.toLowerCase());
    if (!s) {
        throw new Error(`No [${name}] in the ini excerpt`);
    }
    return s;
}

const RED: any = { name: 'red', country: { side: 1 } };
const BLUE: any = { name: 'blue', country: { side: 0 } };
const game: any = {
    areFriendly: (a: any, b: any) => a.owner === b.owner,
    isAlliedWithObject: (a: any, b: any) => a.owner === b.owner,
    alliances: { haveSharedIntel: () => false, areAllied: () => false },
    // Rules.getWeapon / getProjectile over the excerpt: branch E reads the type's literal Weapon(1).
    rules: {
        getWeapon: (name: string) => new WeaponRules(section(name)),
        getProjectile: (name: string) => new ProjectileRules(ObjectType.Projectile, section(name), 0, {}),
    },
};
const tileOccupation: any = { getBridgeOnTile: () => undefined };
const attackTrait: any = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);

const KIND_TYPE = {
    infantry: ObjectType.Infantry,
    vehicle: ObjectType.Vehicle,
    aircraft: ObjectType.Aircraft,
    building: ObjectType.Building,
};
type Kind = keyof typeof KIND_TYPE;

interface Opts {
    owner?: any;
    /** The cell the object stands on (our LandType). */
    landType?: LandType;
    inAir?: boolean;
    onBridge?: boolean;
    submerged?: boolean;
    /** TurretCount weapon index, 0-based (ArmedTrait.selectSpecialWeapon). */
    special?: number;
    /** Gattling stage, 0-based (ArmedTrait.selectGattlingStage). */
    stage?: number;
    draining?: boolean;
    /** Overrides on the parsed type rules. */
    rules?: Record<string, any>;
    primary?: string;
    secondary?: string | null;
}

function weapon(name: string, type: WeaponType, firer: any): any {
    const rules = new WeaponRules(section(name));
    const warhead = { rules: new WarheadRules(section(rules.warhead)) };
    const projectileRules = new ProjectileRules(ObjectType.Projectile, section(rules.projectile), 0, {});
    const targeting = new WeaponTargetingModule.WeaponTargeting(type, projectileRules as any, rules as any, warhead.rules as any, firer, { prism: { type: 'GAPRIS' } } as any);
    return { name, type, rules, warhead, projectileRules, targeting };
}

function techno(name: string, kind: Kind, o: Opts = {}): any {
    const rules: any = new TechnoRules(KIND_TYPE[kind], section(name), 0, {});
    Object.assign(rules, o.rules ?? {});
    const tile: any = { landType: o.landType ?? LandType.Clear, onBridgeLandType: undefined };
    const obj: any = {
        name,
        owner: o.owner ?? BLUE,
        rules,
        tile,
        centerTile: tile,
        tileElevation: o.inAir ? 10 : 0,
        // Our engine's zone rule (Game.ts, MoveTask): the cell's land, or Air.
        // On a raised bridge deck the zone is the deck's (Road), not the water below.
        zone: o.inAir ? ZoneType.Air : kind === 'building' || o.onBridge ? ZoneType.Ground : getZoneType(tile.landType),
        onBridge: !!o.onBridge,
        isUnit: () => kind !== 'building',
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isAircraft: () => kind === 'aircraft',
        isBuilding: () => kind === 'building',
        isTechno: () => true,
        isOverlay: () => false,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        deployerTrait: { isDeployed: () => false },
    };
    if (kind === 'vehicle' && rules.naval && rules.underwater) {
        obj.cloakableTrait = {
            isCloaked: () => false,
            getCloakState: () => o.submerged ? CloakState.Cloaking : CloakState.Uncloaked,
        };
    }
    if ((kind === 'vehicle' || kind === 'aircraft') && rules.parasiteable) {
        obj.parasiteableTrait = { isInfested: () => false };
    }
    if (kind === 'building' && rules.overpowerable) {
        obj.overpoweredTrait = { getWeapon: () => obj.primaryWeapon };
    }
    if (o.draining !== undefined) {
        obj.drainTrait = { isActive: () => o.draining };
    }
    let primary: string | undefined;
    let secondary: string | undefined;
    if (rules.isGattling) {
        const stage = o.stage ?? 0;
        primary = rules.getWeaponAtIndex(2 * stage);
        secondary = rules.getWeaponAtIndex(2 * stage + 1);
    }
    else if (rules.weaponCount) {
        primary = rules.getWeaponAtIndex(o.special ?? 0);
    }
    else {
        primary = rules.primary;
        secondary = rules.secondary;
    }
    if (o.primary !== undefined) {
        primary = o.primary;
    }
    if (o.secondary !== undefined) {
        secondary = o.secondary ?? undefined;
    }
    obj.primaryWeapon = primary ? weapon(primary, WeaponType.Primary, obj) : undefined;
    obj.secondaryWeapon = secondary ? weapon(secondary, WeaponType.Secondary, obj) : undefined;
    obj.armedTrait = {
        // ArmedTrait.getDeployFireWeapon.
        getDeployFireWeapon: () => rules.deployFire
            ? rules.deployFireWeapon === WeaponType.Primary ? obj.primaryWeapon : obj.secondaryWeapon
            : undefined,
    };
    return obj;
}

const choose = (firer: any, target: any, o: { force?: boolean; passive?: boolean } = {}): string | undefined =>
    attackTrait.selectWeaponVersus(firer, target, game, !!o.force, !!o.passive)?.rules.name;
const cell = (landType: LandType = LandType.Clear) =>
    new Target(undefined, { landType, onBridgeLandType: undefined }, tileOccupation);
const legal = (firer: any, slot: 'primaryWeapon' | 'secondaryWeapon', target: any, force = false): boolean => target instanceof Target
    ? firer[slot].targeting.canTarget(undefined, target.tile, game, force, false)
    : firer[slot].targeting.canTarget(target, target.tile, game, force, false);
const slotOf = (firer: any, target: any): number => attackTrait.retailWeaponSlot(firer, target, target.tile, game);

// Targets reused across the suite.
const htk = (o: Opts = {}) => techno('HTK', 'vehicle', o);
const gi = (o: Opts = {}) => techno('E1', 'infantry', o);
const orca = () => techno('ORCA', 'aircraft', { inAir: true });
const plant = (o: Opts = {}) => techno('GAPOWR', 'building', o);
const ship = (o: Opts = {}) => techno('DEST', 'vehicle', { landType: LandType.Water, ...o });

describe('AC-1 (branch A): a TurretCount>0 type that is not a gattling fires its current special weapon', () => {
    test('stock [FV] with the GI gunner (Weapon3) fires CRM60, with none HoverMissile', () => {
        expect(choose(techno('FV', 'vehicle', { special: 2, owner: RED }), htk())).toBe('CRM60');
        expect(choose(techno('FV', 'vehicle', { special: 0, owner: RED }), htk())).toBe('HoverMissile');
    });
    test('stock [SREF] fires Comet', () => {
        expect(choose(techno('SREF', 'vehicle', { owner: RED }), htk())).toBe('Comet');
    });
});

describe('AC-2 (branch C): no Secondary, or a NeverUse one, leaves the Primary', () => {
    test('a type with no Secondary', () => {
        expect(choose(techno('SOLO', 'vehicle', { owner: RED }), htk())).toBe('Pri');
    });
    test('stock [ADOG] (Secondary VirtualScanner, NeverUse=yes) bites with GoodTeeth', () => {
        expect(choose(techno('ADOG', 'infantry', { owner: RED }), gi())).toBe('GoodTeeth');
    });
    test('stock [CAOS] (Secondary VirtualScanner) gasses with ChaosAttack', () => {
        expect(choose(techno('CAOS', 'vehicle', { owner: RED }), gi())).toBe('ChaosAttack');
    });
});

describe('AC-3, AC-4 (branch E): a gattling takes its stage pair, air weapon only against the air', () => {
    test('AC-3: stock [YTNK] stage 1 against an airborne aircraft fires AAGattling2', () => {
        expect(choose(techno('YTNK', 'vehicle', { stage: 1, owner: RED }), orca())).toBe('AAGattling2');
        expect(choose(techno('YTNK', 'vehicle', { stage: 0, owner: RED }), orca())).toBe('AAGattling');
    });
    test('AC-4: stock [YTNK] stage 1 against ground targets fires AGGattling2', () => {
        const ytnk = () => techno('YTNK', 'vehicle', { stage: 1, owner: RED });
        expect(choose(ytnk(), htk())).toBe('AGGattling2');
        expect(choose(ytnk(), gi())).toBe('AGGattling2');
        expect(choose(ytnk(), plant())).toBe('AGGattling2');
    });
    test('AC-4: a ship on water too (retailWeaponSlot: E returns before O)', () => {
        expect(slotOf(techno('YTNK', 'vehicle', { stage: 1, owner: RED }), ship())).toBe(0);
    });
    test('AC-4: E decides before O - a NavalTargeting=1 gattling keeps its ground weapon against a Boomer on water', () => {
        // Without E first, O asks 0x6F3820: NavalTargeting=1 answers 1 for an Underwater target.
        const ytnk = techno('YTNK', 'vehicle', { stage: 1, owner: RED, rules: { navalTargeting: 1 } });
        const boomer = techno('BSUB', 'vehicle', { landType: LandType.Water });
        expect(WeaponTargetingModule.selectNavalTargeting(ytnk, boomer)).toBe(1);
        expect(slotOf(ytnk, boomer)).toBe(0);
    });
});

describe('Branch E reads the type\'s literal Weapon(1), not the stage\'s Secondary', () => {
    // Retail c:625817: v4 is GetWeapon(1), with no stage shift; the elite table when the unit is elite.
    test('stage 2 Secondary is AA, Weapon(1) is not: the air target gets the stage\'s ground weapon', () => {
        const f = techno('GATSYN', 'vehicle', { stage: 1, owner: RED });
        expect(f.secondaryWeapon.rules.name).toBe('SecAA');
        expect(slotOf(f, orca())).toBe(0);
    });
    test('Weapon(1) is AA, the stage 2 Secondary is not: the air target gets the stage\'s Secondary', () => {
        const f = techno('GATSYNR', 'vehicle', { stage: 1, owner: RED });
        expect(f.secondaryWeapon.rules.name).toBe('Sec');
        expect(slotOf(f, orca())).toBe(1);
    });
    test('an elite unit reads EliteWeapon2', () => {
        const f = techno('GATSYNE', 'vehicle', { stage: 1, owner: RED });
        expect(slotOf(f, orca())).toBe(0);
        f.veteranLevel = VeteranLevel.Elite;
        expect(slotOf(f, orca())).toBe(1);
    });
});

describe('AC-5..AC-7 (branch F): an Airstrike Secondary designates only a CanC4 building', () => {
    const boris = () => techno('BORIS', 'infantry', { owner: RED });
    test('AC-5: stock [BORIS] against a hostile [GAPOWR] and [NAYARD] calls the airstrike', () => {
        expect(choose(boris(), plant())).toBe('Flare');
        expect(choose(boris(), techno('NAYARD', 'building', { landType: LandType.Water }))).toBe('Flare');
    });
    test('AC-6: stock [BORIS] against a hostile deployed Slave Miner [YAREFN] shoots AKM', () => {
        expect(choose(boris(), techno('YAREFN', 'building'))).toBe('AKM');
    });
    test('AC-6: the exception needs both ResourceGatherer and ResourceDestination (retailWeaponSlot)', () => {
        // Slot only: AirstrikeFlare does 0% to medium armor, so the Flare itself is then refused by the armor test.
        expect(slotOf(boris(), techno('YAREFN', 'building'))).toBe(0);
        expect(slotOf(boris(), techno('YAREFN', 'building', { rules: { resourceGatherer: false } }))).toBe(1);
        expect(slotOf(boris(), techno('YAREFN', 'building', { rules: { resourceDestination: false } }))).toBe(1);
    });
    test('AC-5: a CanC4=no building is not designated (retailWeaponSlot)', () => {
        expect(slotOf(boris(), plant({ rules: { canC4: false } }))).toBe(0);
    });
    test('AC-7: stock [BORIS] against a vehicle and an infantryman shoots AKM', () => {
        expect(choose(boris(), htk())).toBe('AKM');
        expect(choose(boris(), gi())).toBe('AKM');
    });
});

describe('AC-8 (branch G): an IsLocomotor Primary hands a building to the Secondary', () => {
    test('stock [TELE] against a building fires MagneShake', () => {
        expect(choose(techno('TELE', 'vehicle', { owner: RED }), plant())).toBe('MagneShake');
    });
    test('retailWeaponSlot: slot 1 before the Verses test (LocomotorBeam does 0% to wood)', () => {
        expect(slotOf(techno('TELE', 'vehicle', { owner: RED }), plant())).toBe(1);
    });
    test('retailWeaponSlot: slot 1 where N alone would answer 0 (MagneShakeWH 0%, LocomotorBeam 100% to heavy)', () => {
        expect(slotOf(techno('TELE', 'vehicle', { owner: RED }), techno('HVYBLD', 'building'))).toBe(1);
    });
});

describe('AC-9, AC-10 (branch N): the Verses test', () => {
    test('AC-9: a Secondary with 0% against the armor leaves the Primary', () => {
        expect(choose(techno('SYN', 'vehicle', { owner: RED, secondary: 'SecZero' }), htk())).toBe('Pri');
    });
    test('AC-9: N decides before P - a LandTargeting=2 firer whose Secondary does 0% fires the Primary at a land techno', () => {
        const f = techno('SYN', 'vehicle', { owner: RED, secondary: 'SecZero', rules: { landTargeting: LandTargeting.LandSecondary } });
        expect(slotOf(f, htk())).toBe(0);
        expect(choose(f, htk())).toBe('Pri');
    });
    test('AC-10: a Primary with 0% and a Secondary that hits takes the Secondary', () => {
        expect(choose(techno('SYN', 'vehicle', { owner: RED, primary: 'PriZero' }), htk())).toBe('Sec');
    });
});

describe('AC-11..AC-13 (branches M, P): LandTargeting=2 fires the Secondary at land', () => {
    const land2 = () => techno('SYN', 'vehicle', { owner: RED, rules: { landTargeting: LandTargeting.LandSecondary } });
    test('AC-11: a force-fired land cell takes the Secondary; Beach is land here', () => {
        expect(choose(land2(), cell(LandType.Clear), { force: true })).toBe('Sec');
        expect(choose(land2(), cell(LandType.Beach), { force: true })).toBe('Sec');
    });
    test('AC-11: a water cell is not land (branch M needs LandType != Water)', () => {
        expect(choose(land2(), cell(LandType.Water), { force: true })).toBe('Pri');
    });
    test('AC-12: a techno on land, not in the air, takes the Secondary', () => {
        expect(choose(land2(), htk())).toBe('Sec');
        expect(choose(land2(), gi())).toBe('Sec');
    });
    test('AC-13: stock [BSUB] force-fired at a land cell launches CruiseLauncher', () => {
        expect(choose(techno('BSUB', 'vehicle', { owner: RED, landType: LandType.Water }), cell(LandType.Clear), { force: true })).toBe('CruiseLauncher');
    });
});

// Retail 0x6F3820 per NavalTargeting value, over the six water targets below in order:
// a submerged [BSUB], a surfaced [BSUB], [SQD], [LCRF] (hover), [DEST] (ship), [NAYARD] (building).
const NAVAL_TABLE: Record<number, number[]> = {
    0: [-1, 0, 0, 0, 0, 0],
    1: [1, 1, 1, 0, 0, 0],
    2: [0, 0, 0, -1, -1, -1],
    3: [1, 1, 1, 0, 0, 0],
    4: [1, 1, 0, 0, 1, 1],
    5: [0, 0, 0, 0, 0, 0],
    6: [-1, -1, -1, -1, -1, -1],
    7: [0, 0, 0, 0, 0, 0],
};
const waterTargets = () => [
    techno('BSUB', 'vehicle', { landType: LandType.Water, submerged: true }),
    techno('BSUB', 'vehicle', { landType: LandType.Water }),
    techno('SQD', 'vehicle', { landType: LandType.Water }),
    techno('LCRF', 'vehicle', { landType: LandType.Water }),
    ship(),
    techno('NAYARD', 'building', { landType: LandType.Water }),
];
const navalFirer = (v: number) => techno('SYN', 'vehicle', { owner: RED, rules: { navalTargeting: v } });

describe('AC-14 (branch O): a target on Water or Beach goes to selectNavalTargeting', () => {
    for (const v of [0, 1, 2, 3, 4, 5, 6, 7]) {
        test(`NavalTargeting=${v}: selectNavalTargeting matches 0x6F3820, the chooser reads -1 as the Primary`, () => {
            const answers = waterTargets().map((t) => WeaponTargetingModule.selectNavalTargeting(navalFirer(v), t));
            expect(answers).toEqual(NAVAL_TABLE[v]);
            const slots = waterTargets().map((t) => slotOf(navalFirer(v), t));
            expect(slots).toEqual(NAVAL_TABLE[v].map((a) => Math.max(0, a)));
        });
    }
    test('Beach counts as water, a bridge and plain land do not (NavalTargeting=4 against a [HTK])', () => {
        expect(slotOf(navalFirer(4), htk({ landType: LandType.Water }))).toBe(1);
        expect(slotOf(navalFirer(4), htk({ landType: LandType.Beach }))).toBe(1);
        expect(slotOf(navalFirer(4), htk({ landType: LandType.Water, onBridge: true }))).toBe(0);
        expect(slotOf(navalFirer(4), htk({ landType: LandType.Clear }))).toBe(0);
    });
});

describe('AC-15: stock [SQD] punches a stock [BSUB]', () => {
    test('SquidPunch against a Boomer on water (Unnatural=yes), SquidGrab against a Destroyer', () => {
        const squid = () => techno('SQD', 'vehicle', { owner: RED, landType: LandType.Water });
        expect(choose(squid(), techno('BSUB', 'vehicle', { landType: LandType.Water }))).toBe('SquidPunch');
        expect(choose(squid(), ship())).toBe('SquidGrab');
    });
});

describe('AC-16: NavalTargeting=7 is parsed', () => {
    test('stock [BSUB] reads 7', () => {
        expect(new TechnoRules(ObjectType.Vehicle, section('BSUB'), 0, {}).navalTargeting as number).toBe(7);
    });
});

describe('AC-17, AC-18: GetFireError refuses only what 0x6F3820 answers -1 for', () => {
    test('AC-17: NavalTargeting=6 refuses a hover unit and a building on Beach, both slots', () => {
        const f = navalFirer(6);
        for (const t of [techno('LCRF', 'vehicle', { landType: LandType.Beach }), techno('NAYARD', 'building', { landType: LandType.Beach })]) {
            expect(legal(f, 'primaryWeapon', t)).toBe(false);
            expect(legal(f, 'secondaryWeapon', t)).toBe(false);
        }
    });
    test('AC-17: stock [ADOG] cannot bite a hover unit on Beach', () => {
        expect(legal(techno('ADOG', 'infantry', { owner: RED }), 'primaryWeapon', techno('LCRF', 'vehicle', { landType: LandType.Beach }))).toBe(false);
    });
    test('AC-17: NavalTargeting=2 refuses a surface ship, NavalTargeting=0 a submerged one', () => {
        expect(legal(navalFirer(2), 'primaryWeapon', ship())).toBe(false);
        expect(legal(navalFirer(0), 'primaryWeapon', techno('BSUB', 'vehicle', { landType: LandType.Water, submerged: true }))).toBe(false);
    });
    test('AC-17: off a bridge only - a unit on a bridge over water is a land target', () => {
        expect(legal(navalFirer(6), 'primaryWeapon', htk({ landType: LandType.Water, onBridge: true }))).toBe(true);
    });
    for (const v of [1, 3, 4, 5, 7]) {
        test(`AC-18: NavalTargeting=${v} accepts a ship on water with both slots`, () => {
            expect(legal(navalFirer(v), 'primaryWeapon', ship())).toBe(true);
            expect(legal(navalFirer(v), 'secondaryWeapon', ship())).toBe(true);
        });
    }
});

describe('AC-19, AC-20: LandTargeting legality', () => {
    const landFirer = (v: LandTargeting) => techno('SYN', 'vehicle', { owner: RED, rules: { landTargeting: v } });
    test('AC-19: LandTargeting=1 refuses a techno on land and a land cell, both slots', () => {
        const f = landFirer(LandTargeting.LandNotOk);
        for (const slot of ['primaryWeapon', 'secondaryWeapon'] as const) {
            expect(legal(f, slot, htk())).toBe(false);
            expect(legal(f, slot, cell(LandType.Clear), true)).toBe(false);
        }
    });
    test('AC-19: LandTargeting=1 still takes a Water or Beach cell (GetFireError skips the land test there)', () => {
        const f = landFirer(LandTargeting.LandNotOk);
        expect(legal(f, 'primaryWeapon', cell(LandType.Water), true)).toBe(true);
        expect(legal(f, 'primaryWeapon', cell(LandType.Beach), true)).toBe(true);
    });
    test('AC-19: a tree (TerrainClass, neither techno nor cell) skips the land test; a wall is its cell', () => {
        // Retail c:631951: WhatAmI != 11 (not a cell) goes to LABEL_139 without the LandTargeting test.
        const f = landFirer(LandTargeting.LandNotOk);
        const tile: any = { landType: LandType.Clear, onBridgeLandType: undefined };
        const obj = (overlay: boolean): any => ({
            tile,
            isTechno: () => false, isUnit: () => false, isInfantry: () => false, isVehicle: () => false,
            isAircraft: () => false, isBuilding: () => false, isOverlay: () => overlay, isTerrain: () => !overlay,
        });
        expect(legal(f, 'primaryWeapon', obj(false), true)).toBe(true);
        expect(legal(f, 'primaryWeapon', obj(true), true)).toBe(false);
    });
    test('AC-19: stock [SQD] cannot attack an infantryman on land', () => {
        const squid = techno('SQD', 'vehicle', { owner: RED, landType: LandType.Water });
        expect(legal(squid, 'primaryWeapon', gi())).toBe(false);
        expect(legal(squid, 'secondaryWeapon', gi())).toBe(false);
    });
    for (const v of [LandTargeting.LandOk, LandTargeting.LandSecondary]) {
        test(`AC-20: LandTargeting=${v} accepts land targets with both slots`, () => {
            const f = landFirer(v);
            for (const slot of ['primaryWeapon', 'secondaryWeapon'] as const) {
                expect(legal(f, slot, htk())).toBe(true);
                expect(legal(f, slot, cell(LandType.Clear), true)).toBe(true);
            }
        });
    }
});

describe('AC-21 (branch Q): an AA Secondary takes an airborne target', () => {
    test('stock [HTK] and [FLAKT] shoot their AA guns at an aircraft in the air', () => {
        expect(choose(techno('HTK', 'vehicle', { owner: RED }), orca())).toBe('FlakTrackAAGun');
        expect(choose(techno('FLAKT', 'infantry', { owner: RED }), orca())).toBe('FlakGuyAAGun');
    });
});

describe('AC-22 (branch R): nothing matched, the Primary', () => {
    test('stock [E1] against a tank fires M60', () => {
        expect(choose(techno('E1', 'infantry', { owner: RED }), htk())).toBe('M60');
    });
    test('retailWeaponSlot answers 0 when both slots hit a ground target', () => {
        expect(slotOf(techno('SYN', 'vehicle', { owner: RED }), htk())).toBe(0);
    });
});

describe('AC-23: no fallback to the other slot', () => {
    test('a passive scan whose chosen Primary does 1% gets no weapon, not the Secondary', () => {
        // Branch N: the Secondary hits, the Primary is 1% (not 0%), so R picks the Primary;
        // the passive legality (EvaluateTarget's floor) then refuses it.
        const f = techno('SYN', 'vehicle', { owner: RED, primary: 'PriLow' });
        expect(choose(f, htk(), { passive: true })).toBeUndefined();
        expect(slotOf(f, htk())).toBe(0);
    });
    test('a NavalTargeting=6 firer gets no weapon against a ship, both slots refused', () => {
        expect(choose(navalFirer(6), ship())).toBeUndefined();
    });
});

describe('AC-24: the attack task re-asks the chooser on every valid-target pass', () => {
    test('a different answer switches the held weapon and goes back to CheckRange', () => {
        const held: any = { rules: { limboLaunch: false }, warhead: { rules: { temporal: false } }, targeting: { canTarget: () => true } };
        const chosen: any = { rules: { limboLaunch: false }, warhead: { rules: { temporal: false } }, targeting: { canTarget: () => true } };
        const victim = htk();
        const obj: any = {
            isInfantry: () => false, isVehicle: () => true, isUnit: () => true,
            attackTrait: {
                attackState: AttackState.PrepareToFire,
                setCurrentTarget: () => undefined,
                isDisabled: () => false,
                selectWeaponVersus: () => chosen,
            },
        };
        let passes = 0;
        const world: any = {
            map: { tileOccupation, tiles: {} },
            currentTick: 1,
            // The second pass is the recursion after the switch: the fake world ends the tick there.
            isValidTarget: () => {
                if (passes++ > 0) {
                    throw new Error('second pass');
                }
                return true;
            },
        };
        const task = new AttackTask(world, new Target(victim, victim.tile, tileOccupation), held, {});
        task.onTargetChange(obj);
        expect(() => task.onTick(obj)).toThrow('second pass');
        expect(task.getWeapon()).toBe(chosen);
        expect(obj.attackTrait.attackState).toBe(AttackState.CheckRange);
    });
});

describe('Attack pass: the re-ask runs no disguise gate', () => {
    test('a non-force attack keeps its weapon and target when the target turns into a tree mid-attack', () => {
        // Before 5.4zg the pass tested only the held weapon's canTarget; 0x6F3330 and GetFireError
        // read no disguise. A stock [MGTK] Mirage that disguises must not end the ordered attack.
        const firer = techno('SYN', 'vehicle', { owner: RED });
        const trait = Object.create(attackTrait);
        trait.attackState = AttackState.PrepareToFire;
        trait.setCurrentTarget = () => undefined;
        trait.isDisabled = () => false;
        firer.attackTrait = trait;
        const victim = htk();
        victim.disguiseTrait = { hasTerrainDisguise: () => true };
        const held = firer.primaryWeapon;
        let armed = false;
        const world: any = {
            ...game,
            map: { tileOccupation, tiles: {} },
            isValidTarget: () => true,
            // Read only where the pass still holds a valid target (the teleport check): the sentinel ends the tick there.
            get currentTick() {
                if (armed) {
                    throw new Error('target kept');
                }
                return 1;
            },
        };
        const task = new AttackTask(world, new Target(victim, victim.tile, tileOccupation), held, {});
        task.onTargetChange(firer);
        armed = true;
        expect(() => task.onTick(firer)).toThrow('target kept');
        expect(task.getWeapon()).toBe(held);
    });
});

describe('AC-25: master\'s weapon for the stock regression pairs', () => {
    const red = (name: string, kind: Kind, o: Opts = {}) => techno(name, kind, { owner: RED, ...o });
    test('[FV], [SREF]', () => {
        expect(choose(red('FV', 'vehicle'), htk())).toBe('HoverMissile');
        expect(choose(red('SREF', 'vehicle'), htk())).toBe('Comet');
    });
    test('[YTNK]', () => {
        expect(choose(red('YTNK', 'vehicle'), htk())).toBe('AGGattling');
        expect(choose(red('YTNK', 'vehicle'), orca())).toBe('AAGattling');
    });
    test('[HTK], [FLAKT]', () => {
        expect(choose(red('HTK', 'vehicle'), htk())).toBe('FlakTrackGun');
        expect(choose(red('HTK', 'vehicle'), orca())).toBe('FlakTrackAAGun');
        expect(choose(red('FLAKT', 'infantry'), gi())).toBe('FlakGuyGun');
        expect(choose(red('FLAKT', 'infantry'), orca())).toBe('FlakGuyAAGun');
    });
    test('[HYD]', () => {
        expect(choose(red('HYD', 'vehicle', { landType: LandType.Water }), ship())).toBe('FlakTrackGun');
        expect(choose(red('HYD', 'vehicle', { landType: LandType.Water }), orca())).toBe('FlakWeapon');
    });
    test('[TELE]', () => {
        expect(choose(red('TELE', 'vehicle'), htk())).toBe('MagneticBeam');
        expect(choose(red('TELE', 'vehicle'), techno('FV', 'vehicle'))).toBe('MagneticBeam');
    });
    test('[DISK]', () => {
        expect(choose(red('DISK', 'vehicle', { draining: false }), plant())).toBe('DiskDrain');
        expect(choose(red('DISK', 'vehicle', { draining: true }), plant())).toBe('DiskLaser');
        expect(choose(red('DISK', 'vehicle', { draining: false }), htk())).toBe('DiskLaser');
        expect(choose(red('DISK', 'vehicle', { draining: false }), plant({ owner: RED }), { force: true })).toBe('DiskLaser');
    });
    test('[TESLA]', () => {
        expect(choose(red('TESLA', 'building'), gi())).toBe('CoilBolt');
    });
    test('[SHK] against its own coil', () => {
        const coil = techno('TESLA', 'building', { owner: RED });
        expect(choose(red('SHK', 'infantry'), coil, { passive: true })).toBe('AssaultBolt');
        expect(choose(red('SHK', 'infantry'), coil, { force: true })).toBe('AssaultBolt');
        expect(choose(red('SHK', 'infantry'), gi())).toBe('ElectricBolt');
        expect(choose(red('SHK', 'infantry'), techno('TESLA', 'building'))).toBe('ElectricBolt');
    });
    describe('[SHK] against an allied or enemy coil (yr-allied-overpower-charge)', () => {
        const ALLY: any = { name: 'ally', country: { side: 1 } };
        // RED and ALLY are friends; BLUE is the enemy.
        const friendly = (a: any, b: any) => a.owner === b.owner || [a.owner, b.owner].every((o: any) => o === RED || o === ALLY);
        const alliedGame: any = { ...game, areFriendly: friendly, isAlliedWithObject: friendly };
        const chooseAllied = (firer: any, target: any, o: { force?: boolean; passive?: boolean } = {}) =>
            attackTrait.selectWeaponVersus(firer, target, alliedGame, !!o.force, !!o.passive)?.rules.name;
        const canTarget = (target: any, force: boolean, passive: boolean) =>
            red('SHK', 'infantry').secondaryWeapon.targeting.canTarget(target, target.tile, alliedGame, force, passive);
        const allyCoil = () => techno('TESLA', 'building', { owner: ALLY });

        test('AC-1 a force order at an allied coil chooses the Secondary', () => {
            expect(chooseAllied(red('SHK', 'infantry'), allyCoil(), { force: true })).toBe('AssaultBolt');
        });
        test('AC-2 the legality gate accepts a forced allied coil', () => {
            expect(canTarget(allyCoil(), true, false)).toBe(true);
        });
        test('AC-3 the legality gate refuses an allied coil in a passive scan', () => {
            expect(canTarget(allyCoil(), false, true)).toBe(false);
        });
        test('AC-4 the legality gate accepts the own coil in a passive scan', () => {
            expect(canTarget(techno('TESLA', 'building', { owner: RED }), false, true)).toBe(true);
        });
        test('AC-5 the legality gate refuses an enemy coil, forced or passive', () => {
            const enemy = techno('TESLA', 'building', { owner: BLUE });
            expect(canTarget(enemy, true, false)).toBe(false);
            expect(canTarget(enemy, false, true)).toBe(false);
            expect(chooseAllied(red('SHK', 'infantry'), enemy, { force: true })).toBe('ElectricBolt');
        });
    });
    test('[SCHP], [CAOS]', () => {
        expect(choose(red('SCHP', 'vehicle'), htk())).toBe('BlackHawkCannon');
        expect(choose(red('CAOS', 'vehicle'), htk())).toBe('ChaosAttack');
    });
    test('[DEST], [GHOST] against a ship', () => {
        expect(choose(red('DEST', 'vehicle', { landType: LandType.Water }), ship())).toBe('155mm');
        expect(choose(red('GHOST', 'infantry'), ship())).toBe('Sapper');
        expect(choose(red('GHOST', 'infantry'), gi())).toBe('MP5');
    });
});

describe('Branch C: no Primary means no weapon for the ordinary pair', () => {
    // Retail c:625720-725: a missing Weapon(0) answers slot 0, and slot 0 holds nothing.
    test('a type with only Secondary= gets no weapon against a ground target', () => {
        const f = techno('SECONLY', 'vehicle', { owner: RED });
        expect(f.primaryWeapon).toBeUndefined();
        expect(f.secondaryWeapon?.rules.name).toBe('Sec');
        expect(choose(f, htk())).toBeUndefined();
        expect(attackTrait.getAvailableWeapons(f)).toEqual([]);
    });
});

describe('Threat: the candidate is scored by the weapon of its chosen slot, legal or not', () => {
    // Retail ThreatCoefficients 0x70CD10 reads Weapon(SelectWeapon(shooter)) and never asks
    // GetFireError. Only TargetEffectiveness is weighted here, so the score is 1e5 + Verses.
    const threatGame: any = {
        ...game,
        rules: {
            general: {
                threat: {
                    dumb: { targetEffectiveness: 1, targetSpecialThreat: 0, myEffectiveness: 0, targetStrength: 0, targetDistance: 0 },
                    enemyHouseThreatBonus: 0,
                },
            },
        },
    };
    const candidateOf = (name: string) => {
        const c = techno(name, 'vehicle', { owner: RED });
        c.attackTrait = attackTrait;
        c.healthTrait = { getHitPoints: () => 100, maxHitPoints: 100 };
        return c;
    };
    const shooter = () => {
        const s = techno('SOLO', 'vehicle');
        s.owner = { ...BLUE, hasThreatNode: false, enemyHouse: undefined };
        return s;
    };
    test('a Secondary chosen by branch N but refused by legality still scores the candidate', () => {
        const target = shooter();
        const candidate = candidateOf('THREATY');
        // The setup: branch N picks the Secondary (the Primary does 0% to heavy), and the
        // AG=no Secondary cannot fire at the ground shooter.
        expect(slotOf(candidate, target)).toBe(1);
        expect(legal(candidate, 'secondaryWeapon', target)).toBe(false);
        expect(attackTrait.computeThreat(candidate, target, target.primaryWeapon, 0, threatGame, true)).toBe(100001);
    });
    test('the same pair with a legal Secondary scores the same', () => {
        const target = shooter();
        expect(attackTrait.computeThreat(candidateOf('THREATOK'), target, target.primaryWeapon, 0, threatGame, true)).toBe(100001);
    });
});

describe('Organic: the InfantryTypeClass default, overridden by the ini key', () => {
    // Retail InfantryTypeClass ctor sets Organic=1 (gamemd.exe.asm:517274), the Unit,
    // Aircraft and Building ctors set 0, and Organic= overrides (asm 1357578-1357586).
    test('an infantry type with Organic=no parses false', () => {
        expect(new TechnoRules(ObjectType.Infantry, section('ROBOINF'), 0, {}).organic).toBe(false);
    });
    test('a vehicle with Organic=yes parses true', () => {
        expect(new TechnoRules(ObjectType.Vehicle, section('MEATVEH'), 0, {}).organic).toBe(true);
    });
    test('a plain infantry type parses true', () => {
        expect(new TechnoRules(ObjectType.Infantry, section('E1'), 0, {}).organic).toBe(true);
    });
    test('a plain vehicle type parses false', () => {
        expect(new TechnoRules(ObjectType.Vehicle, section('HTK'), 0, {}).organic).toBe(false);
    });
});

describe('yr-chrono-commando-attack-heavy-armor: a 1% Verses weapon fires on an order, never on a passive scan', () => {
    // rulesmd.ini:26381-26384: "A 1% means no retaliate, no passive aquire"; 0% also forbids
    // force fire. checkArmor's threshold is 0 on an order and the float 0.02 on a passive
    // scan (SPEC-WSEL-31), and the double 1% clears the first and not the second.
    test('AC-1: stock [CCOMAND] ordered at a heavy [HTK] chooses ChronoMP5 (branch N: FakeC4WH does 0% to heavy)', () => {
        const commando = techno('CCOMAND', 'infantry', { owner: RED });
        expect(slotOf(commando, htk())).toBe(0);
        expect(choose(commando, htk())).toBe('ChronoMP5');
    });
    test('AC-2: the same pair on a passive scan gets no weapon', () => {
        expect(choose(techno('CCOMAND', 'infantry', { owner: RED }), htk(), { passive: true })).toBeUndefined();
    });
    test('AC-1 control: stock [GHOST] (MP5, HollowPoint 1% to heavy) ordered at [HTK] chooses MP5', () => {
        expect(choose(techno('GHOST', 'infantry', { owner: RED }), htk())).toBe('MP5');
    });
    for (const [verses, passive, order] of [[0, false, false], [0.01, false, true], [0.015, false, true], [0.02, true, true]] as const) {
        test(`SPEC-WSEL-31: Verses ${verses} on a passive scan ${passive}, on an order ${order}`, () => {
            const warhead = { name: 'W', verses: new Map([[ArmorType.Heavy, verses]]) };
            const trait = Object.create(AttackTrait.prototype);
            expect(trait.checkArmor(warhead, ArmorType.Heavy, true)).toBe(passive);
            expect(trait.checkArmor(warhead, ArmorType.Heavy, false)).toBe(order);
        });
    }
});

describe('yr-land-targeting-secondary-passive: LandTargeting=2 acquires no land target on its own (SPEC-WSEL-29)', () => {
    // Retail TechnoClass::EvaluateTarget 0x6F7CA0 (gamemd.exe.c:628907-628912): LandTargeting == 2, the
    // candidate IsOnFloor (vt+0x50) and its cell's LandType is not Water -> refused.
    const scan = (firer: any, target: any) => {
        const trait: any = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);
        trait.scanTechnosAround = () => [target];
        trait.rangeHelper = { isInWeaponRange: () => true, isInRange: () => true, distance3: () => 256 };
        trait.losHelper = { hasLineOfSight: () => true };
        trait.tileOccupation = tileOccupation;
        trait.autoTargetScore = () => 1;
        trait.canPassiveAcquire = () => true;
        const world = { ...game, isValidTarget: () => true, rules: { ...game.rules, elevationModel: { bonusCap: 0 } } };
        return trait.scanForTarget(firer, firer.primaryWeapon, world, 20, undefined, true).weapon?.rules.name;
    };
    const boomer = (rules = {}) => techno('BSUB', 'vehicle', { owner: RED, landType: LandType.Water, rules });
    test('AC-1: a Boomer passes over a tank, an infantryman and a building on land', () => {
        expect(scan(boomer(), htk())).toBeUndefined();
        expect(scan(boomer(), gi())).toBeUndefined();
        expect(scan(boomer(), techno('HVYBLD', 'building'))).toBeUndefined();
    });
    test('AC-1: Beach is land', () => {
        expect(scan(boomer(), htk({ landType: LandType.Beach }))).toBeUndefined();
    });
    test('AC-1: a tank in a Tank Bunker brings its own LandTargeting', () => {
        const bunker = boomer({ landTargeting: LandTargeting.LandOk });
        bunker.tankBunkerTrait = { getUnit: () => boomer() };
        expect(scan(bunker, htk())).toBeUndefined();
    });
    test('AC-2: it still acquires a ship, and a tank on a bridge over water', () => {
        expect(scan(boomer(), ship())).toBe('BoomerTorpedo');
        expect(scan(boomer(), htk({ landType: LandType.Water, onBridge: true }))).toBe('CruiseLauncher');
    });
    test('AC-2: LandTargeting=0 acquires the land tank', () => {
        expect(scan(boomer({ landTargeting: LandTargeting.LandOk, navalTargeting: 0 }), htk())).toBe('BoomerTorpedo');
    });
    test('AC-3: an order still launches at land', () => {
        expect(choose(boomer(), htk())).toBe('CruiseLauncher');
    });
});
