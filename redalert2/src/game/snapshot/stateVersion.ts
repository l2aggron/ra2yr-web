// 17: Building carries crateBonuses.
// 18: MoveInWeaponRangeTask carries the fire location of a Fighter and its next pick tick.
// 19: DeployerTrait drops deployFireCount; its delay now counts Guard checks.
// 20: a tile carries belowCliff, and the land of cells below cliffs changed.
// 21: a radiation site carries its own duration, time left and timer; cell levels are fractional.
// 22: AttackTask carries the drive onto a crushable target and the tick of its next try.
// 23: both miner forms carry the workforce, boarding count and mobile return task.
// 24: an undeploy task remembers that its order named an ore cell.
// 25: campaign attackers carry a base defence deadline and responders can hold RescueTask.
// 26: a pending tag change can name the object that a deploy replaced.
// 27: a cloak change event records whether the transition plays CloakSound.
// 28: IonBlastEvent carries the target tile of the Dominator shockwave.
// 29: houses count cloak sensors per cell and mobile sensors remember their contribution.
// 30: derive submersion from cloak state and store the parasite paralysis deadline.
// 31: replace airstrike burst counters with the absolute spend and turn-home ticks.
// 32: a move can end outside the usable area, and a recalled plane waits out its volley.
// 33: post-delivery gathering, gattling cue state and bunker wall events.
// 34: a tank driving onto a bunker carries a BunkerDriveTask.
// 35: gas emissions and lightning strikes store animation middle offsets.
// 36: players store the yard edge and paradrops launch loaded mission planes.
// 37: MoveTask drops the forceMove option.
// 38: buildings remember if they have changed owners for crew ejection.
// 39: an attack wave drops its shrinking unit count and remembers if it takes free fighters.
// 40: independent movement and attack disables, per-tick robot power and hover spin.
// 41: retail house AI drives the skirmish seats; the built-in bot state is gone.
// 42: the pack task remembers that it is a sale.
// 43: Guard pass and deferred deployment state, team member send ticks.
// 44: hull turns remember their initial facing, step and remaining ticks.
// 45: pending departures, their deadlines and ally votes.
export const STATE_VERSION = 45;
