// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Hallucinatory names - a port of NetHack 3.6.7 do_name.c rndmonnam(),
 * bogusmon() (dat/bogusmon.txt), hcolor(), rndcolor() and hliquid().
 */

import type { GameEngine } from './GameEngine'
import { MONSTER_LIST } from '../data/monsters'
import { MonsterFlags2, GenerationFlags } from '../data/generated/nethackConstants'
import { ROLE_DEFINITIONS } from '../data/roleData'
import { alignGname } from './actions/Pray'

/**
 * dat/bogusmon.txt. A leading code marks a personal name:
 * '-' and '=' no article, '+' female; '_' and '|' are ordinary names.
 */
export const BOGUSMONS = [
  // misc.
  'jumbo shrimp', 'giant pigmy', 'gnu', 'killer penguin', 'giant cockroach', 'giant slug', 'maggot', 'pterodactyl',
  'tyrannosaurus rex', 'basilisk', 'beholder', 'nightmare', 'efreeti', 'marid', 'rot grub', 'bookworm', 'master lichen',
  'shadow', 'hologram', 'jester', 'attorney', 'sleazoid', 'killer tomato', 'amazon', 'robot', 'battlemech',
  'rhinovirus', 'harpy', 'lion-dog', 'rat-ant', 'Y2K bug',
  // Quendor (Zork, &c.)
  'grue', 'Christmas-tree monster', 'luck sucker', 'paskald', 'brogmoid', 'dornbeast',
  // Moria
  'Ancient Multi-Hued Dragon', '-Evil Iggy',
  // Rogue
  'emu', 'kestrel', 'xeroc', 'venus flytrap',
  // Wizardry
  'creeping coins',
  // Greek legend
  'hydra', 'siren',
  // Monty Python
  'killer bunny',
  // The Princess Bride
  'rodent of unusual size',
  // "Only you can prevent forest fires!"
  '-Smokey Bear',
  // Discworld
  'Luggage',
  // Lord of the Rings
  'Ent',
  // Xanth
  'tangle tree', 'nickelpede', 'wiggle',
  // Lewis Carroll
  'white rabbit', 'snark',
  // Dr. Dolittle
  'pushmi-pullyu',
  // The Smurfs
  'smurf',
  // Star Trek
  'tribble', 'Klingon', 'Borg',
  // Star Wars
  'Ewok',
  // Tonari no Totoro
  'Totoro',
  // Nausicaa
  'ohmu',
  // Sailor Moon
  'youma',
  // Pokemon (Meowth)
  'nyaasu',
  // monster movies
  '-Godzilla', '-King Kong',
  // old L of SH
  'earthquake beast',
  // Robotech
  'Invid',
  // The Terminator
  'Terminator',
  // Bubblegum Crisis
  'boomer',
  // Dr. Who ("Exterminate!")
  'Dalek',
  // HGttG
  'microscopic space fleet', 'Ravenous Bugblatter Beast of Traal',
  // TMNT
  'teenage mutant ninja turtle',
  // Usagi Yojimbo
  'samurai rabbit',
  // Cerebus
  'aardvark',
  // Little Shop of Horrors
  '=Audrey II',
  // 50's rock 'n' roll
  'witch doctor', 'one-eyed one-horned flying purple people eater',
  // saccharine kiddy TV
  '=Barney the dinosaur',
  // Angband
  '=Morgoth',
  // Babylon 5
  'Vorlon',
  // King Arthur
  'questing beast',
  // Movie
  'Predator',
  // common pest
  'mother-in-law',
  // Battlestar Galactica
  'cylon'
]

const BOGON_CODES = '-_+|='
/** do_name.c BOGUSMONSIZE */
const BOGUSMONSIZE = 100

/** a random line of bogusmon.txt, split into its code and name */
function bogusmon(g: GameEngine): { name: string; code: string } {
  const line = BOGUSMONS[g.rng.rn2(BOGUSMONS.length)]
  return BOGON_CODES.includes(line[0]) ? { name: line.slice(1), code: line[0] } : { name: line, code: '' }
}

/** do_name.c rndmonnam(): a random monster name for hallucination, real or bogus */
export function rndmonnamCode(g: GameEngine): { name: string; code: string } {
  const special = MONSTER_LIST.length
  for (;;) {
    const i = g.rng.rn2(special + BOGUSMONSIZE)
    if (i >= special) return bogusmon(g)
    const m = MONSTER_LIST[i]
    if (m.flags2 & MonsterFlags2.M2_PNAME) continue
    if (m.generationFlags & GenerationFlags.G_NOGEN) continue
    return { name: m.name, code: '' }
  }
}

export function rndmonnam(g: GameEngine): string {
  return rndmonnamCode(g).name
}

/** do_name.c bogon_is_pname(): a bogus name that takes no article */
export const bogonIsPname = (code: string) => !!code && '-+='.includes(code)

/** "the jumbo shrimp", but "Godzilla" */
export function theRndmonnam(g: GameEngine): string {
  const { name, code } = rndmonnamCode(g)
  return bogonIsPname(code) ? name : `the ${name}`
}

/** do_name.c hcolors[] */
export const HCOLORS = [
  'ultraviolet', 'infrared', 'bluish-orange', 'reddish-green', 'dark white',
  'light black', 'sky blue-pink', 'salty', 'sweet', 'sour', 'bitter',
  'striped', 'spiral', 'swirly', 'plaid', 'checkered', 'argyle', 'paisley',
  'blotchy', 'guernsey-spotted', 'polka-dotted', 'square', 'round',
  'triangular', 'cabernet', 'sangria', 'fuchsia', 'wisteria', 'lemon-lime',
  'strawberry-banana', 'peppermint', 'romantic', 'incandescent',
  'octarine' // Discworld: the Colour of Magic
]

/** do_name.c hcolor(): the color, or a silly one while hallucinating */
export function hcolor(g: GameEngine, pref?: string): string {
  return g.hallucinating() || !pref ? HCOLORS[g.rng.rn2(HCOLORS.length)] : pref
}

/** objects.c c_obj_colors[] */
const C_OBJ_COLORS = ['black', 'red', 'green', 'brown', 'blue', 'magenta', 'cyan', 'gray', 'transparent', 'orange', 'bright green', 'yellow', 'bright blue', 'bright magenta', 'bright cyan', 'white']
/** color.h NO_COLOR */
const NO_COLOR = 8

/** do_name.c rndcolor(): a random real color unless hallucinating */
export function rndcolor(g: GameEngine): string {
  const k = g.rng.rn2(C_OBJ_COLORS.length)
  return g.hallucinating() ? hcolor(g) : k === NO_COLOR ? 'colorless' : C_OBJ_COLORS[k]
}

/** do_name.c hliquids[] */
const HLIQUIDS = [
  'yoghurt', 'oobleck', 'clotted blood', 'diluted water', 'purified water',
  'instant coffee', 'tea', 'herbal infusion', 'liquid rainbow',
  'creamy foam', 'mulled wine', 'bouillon', 'nectar', 'grog', 'flubber',
  'ketchup', 'slow light', 'oil', 'vinaigrette', 'liquid crystal', 'honey',
  'caramel sauce', 'ink', 'aqueous humour', 'milk substitute',
  'fruit juice', 'glowing lava', 'gastric acid', 'mineral water',
  'cough syrup', 'quicksilver', 'sweet vitriol', 'grey goo', 'pink slime'
]

/** do_name.c hliquid(): the liquid, or a silly one while hallucinating */
export function hliquid(g: GameEngine, pref?: string): string {
  return g.hallucinating() || !pref ? HLIQUIDS[g.rng.rn2(HLIQUIDS.length)] : pref
}

/** pray.c hallu_gods[] */
const HALLU_GODS = [
  'the Flying Spaghetti Monster', 'Eris', 'the Martians', 'Xom', 'AnDoR dRaKoN', 'the Central Bank of Yendor',
  'Tooth Fairy', 'Om', 'Yawgmoth', 'Morgoth', 'Cthulhu', 'the Ori', 'destiny', 'your Friend the Computer'
]

/** pray.c halu_gname(): the god of an alignment, or a random one while hallucinating */
export function haluGname(g: GameEngine, align: number): string {
  if (!g.hallucinating()) return alignGname(g, align)
  const roles = Object.values(ROLE_DEFINITIONS).filter(r => r.godNames.lawful)
  const role = roles[g.rng.rn2(roles.length)]
  const r = g.rng.rn2(9)
  const gnam = r < 2 ? role.godNames.lawful : r < 4 ? role.godNames.neutral : r < 6 ? role.godNames.chaotic : r < 8 ? HALLU_GODS[g.rng.rn2(HALLU_GODS.length)] : 'Moloch'
  return gnam.replace(/^_/, '')
}
