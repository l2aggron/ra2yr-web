import { weaponShooter } from '@/game/WeaponTargeting';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';

/**
 * Retail TechnoClass::RegisterDestruction @0x702D40 decides who is scored for a
 * kill in an else-if chain: a passenger firing out of an open-topped transport
 * hands the credit to the transport, a Trainable killer keeps it, a spawned one
 * gives it to its SpawnOwner, and finally a killer that passes CanOccupyFire
 * (vtable +0x400) and is a building (WhatAmI == 6) credits
 * Occupants[FiringOccupantIndex].
 *
 * Buildings are Trainable=no by default, so an armed building scores nobody -
 * except an occupied one, where the occupant that fired takes the kill. A Tank
 * Bunker is the same case one level down: retail keeps the dug-in vehicle as
 * the live shooter (BunkerLinkedItem) so it takes the Trainable branch, while
 * here the bunker borrows the gun and the credit has to be handed back.
 */
function getKillCreditTarget(killer: any, weapon: any): any {
    return killer.garrisonTrait?.getFiringOccupant() ?? weaponShooter(killer, weapon);
}

/**
 * Score a kill for whoever retail credits, which is not always the object that
 * held the weapon.
 */
export function registerKillCredit(killer: any, victim: any, weapon: any, gameManager: any): void {
    const scoredFor = getKillCreditTarget(killer, weapon);
    scoredFor.traits.filter(NotifyTargetDestroy).forEach((trait: NotifyTargetDestroy) => {
        trait[NotifyTargetDestroy.onDestroy](scoredFor, victim, weapon, gameManager);
    });
}
