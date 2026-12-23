// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The real world's influence - hacklib.c phase_of_the_moon(), friday_13th(),
 * night() and midnight(), read from the browser's clock.
 */

export const NEW_MOON = 0
export const FULL_MOON = 4

/** hacklib.c phase_of_the_moon(): 0-7, 0 new, 4 full */
export function phaseOfTheMoon(now = new Date()): number {
  const start = new Date(now.getFullYear(), 0, 1)
  const diy = Math.floor((now.getTime() - start.getTime()) / 86400000)
  const goldn = ((now.getFullYear() - 1900) % 19) + 1
  let epact = (11 * goldn + 18) % 30
  if ((epact === 25 && goldn > 11) || epact === 24) epact++
  return Math.floor((((diy + epact) * 6 + 11) % 177) / 22) & 7
}

/** hacklib.c friday_13th() */
export const friday13th = (now = new Date()) => now.getDay() === 5 && now.getDate() === 13

/** hacklib.c night() */
export function night(now = new Date()): boolean {
  const hour = now.getHours()
  return hour < 6 || hour > 21
}

/** hacklib.c midnight() */
export const midnight = (now = new Date()) => now.getHours() === 0
