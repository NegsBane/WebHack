// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Naming things and handling artifacts in the hero's hands.
 *
 *   do_name.c   docallcmd() (#name, #call, C), do_mname(), do_oname(),
 *               docall(), oname()
 *   artifact.c  touch_artifact() for the hero, discover_artifact()
 */

import type { GameEngine } from '../GameEngine'
import { breakConduct } from '../Conduct'
import { ObjectClass } from '../../types/objects'
import { objDef, xname, type ItemInstance } from '../items/Items'
import * as Arti from '../items/Artifacts'
import { heroArtiTarget } from '../combat/Melee'
import { wipeoutText } from '../world/MakeLevel'
import { monsterManager } from '../../systems/monsterManager'

/** artifact.c discover_artifact() */
export function discoverArtifact(g: GameEngine, m: number): void {
  const d = g.w.artifacts.discovered
  if (m && !d.includes(m)) d.push(m)
}

/** do_name.c oname(): name an object; the right name for its type makes it that artifact */
export function oname(g: GameEngine, obj: ItemInstance, name: string): ItemInstance {
  const m = Arti.artifactByName(name, obj.otyp)
  if (m > 0 && !obj.oartifact) {
    const a = Arti.ARTIFACTS[m]
    if (!g.w.artifacts.exist[m]) {
      Arti.christen(obj, m)
      obj.quan = 1
      return obj
    }
    obj.oname = a.name
    return obj
  }
  obj.oname = name || undefined
  return obj
}

/**
 * artifact.c touch_artifact() for the hero: may blast, may refuse to be held.
 * Returns false if the hero can't hold it.
 */
export function heroTouchArtifact(g: GameEngine, obj: ItemInstance): boolean {
  if (!obj.oartifact) return true
  const p = g.w.hero.player
  const r = Arti.touchArtifact(obj, {
    role: p.role, race: p.race, align: g.heroAlign(), alignRecord: g.w.hero.alignRecord, isHero: true,
    target: heroArtiTarget(g)
  }, n => g.rng.rn2(n))
  const nm = xname(obj, g.w.knowledge)
  const the = /^[A-Z]/.test(nm) ? nm : `the ${nm}`
  if (r.blast) {
    g.pline(`You are blasted by ${the}'s power!`)
    const dmg = g.rng.dice(g.hasIntrinsic('magic_resistance') ? 2 : 4, r.selfWilled ? 10 : 4)
    g.losehp(dmg, `touching ${Arti.ARTIFACTS[obj.oartifact].name}`, 'killed by')
  }
  if (!r.canHold) {
    const T = the[0].toUpperCase() + the.slice(1)
    g.pline(g.w.hero.inv.getItems().includes(obj) ? `${T} is beyond your control!` : `${T} evades your grasp!`)
    return false
  }
  return true
}

/** do_name.c docallcmd(): the C / #name / #call menu */
export function docallcmd(g: GameEngine): void {
  const entries = [
    { letter: 'm', text: 'a monster', value: 'm' },
    { letter: 'i', text: 'a particular object in inventory', value: 'i' },
    { letter: 'o', text: 'the type of an object in inventory', value: 'o' },
    { letter: 'f', text: 'the type of an object upon the floor', value: 'f' },
    { letter: 'd', text: 'the type of an object on discoveries list', value: 'd' },
    { letter: 'a', text: 'record an annotation for the current level', value: 'a' }
  ]
  g.menu('What do you want to name?', entries, 'one', chosen => {
    switch (chosen[0]?.value) {
      case 'm': return doMname(g)
      case 'i': return g.getobj('name', () => true, obj => { if (obj) doOname(g, obj) })
      case 'o': return g.getobj('call', o => callable(o), obj => { if (obj) docall(g, obj) })
      case 'f': {
        const here = g.level.objectsAt(g.heroPos.x, g.heroPos.y).filter(callable)
        if (!here.length) return g.pline('There is nothing here to name.')
        return docall(g, here[here.length - 1])
      }
      case 'd': return callDiscovered(g)
      case 'a': return annotateLevel(g)
    }
  })
}

/** objects whose type can be called something (objtyp_is_callable) */
function callable(o: ItemInstance): boolean {
  const d = objDef(o.otyp)
  if (!d.description || d.nameKnown) return false
  switch (d.objectClass) {
    case ObjectClass.AMULET_CLASS:
    case ObjectClass.SCROLL_CLASS:
    case ObjectClass.POTION_CLASS:
    case ObjectClass.WAND_CLASS:
    case ObjectClass.RING_CLASS:
    case ObjectClass.SPBOOK_CLASS:
    case ObjectClass.GEM_CLASS:
    case ObjectClass.ARMOR_CLASS:
    case ObjectClass.TOOL_CLASS:
    case ObjectClass.WEAPON_CLASS:
    case ObjectClass.VENOM_CLASS:
      return true
  }
  return false
}

/** do_name.c do_mname(): christen a monster (one next to you) */
function doMname(g: GameEngine): void {
  g.getdir('What do you want to name? (in what direction)', (dx, dy) => {
    const x = g.heroPos.x + dx
    const y = g.heroPos.y + dy
    if (!dx && !dy) {
      g.pline('This creature is called you.')
      return
    }
    const mon = monsterManager.getMonsterAt(x, y, g.z)
    if (!mon || !g.canSeeMonster(mon)) {
      g.pline("I see no monster there.")
      return
    }
    const what = g.monName(mon)
    g.getlin(`What do you want to name ${what}?`, text => {
      if (text === null) return
      const name = text.trim()
      if (mon.isshk) {
        g.pline(`${g.monName(mon, true)} doesn't like being called names!`)
        return
      }
      if (mon.ispriest || (mon.monsterClass.flags2 & 0x00080000 /* M2_PNAME */) || mon.monsterClass.name === 'Medusa') {
        g.pline(`${g.monName(mon, true)} doesn't like being called names!`)
        return
      }
      mon.name = name || undefined
    })
  })
}

/** do_name.c do_oname(): name an individual object */
export function doOname(g: GameEngine, obj: ItemInstance): void {
  g.getlin(`What do you want to name ${obj.quan > 1 ? 'these' : 'this'} ${xname(obj, g.w.knowledge)}?`, text => {
    if (text === null) return
    let name = text.trim()
    if (!name) return
    breakConduct(g, 'literate')
    // relax restrictions over capitalization for artifacts
    const m = Arti.artifactByName(name, obj.otyp)
    if (m > 0) name = Arti.ARTIFACTS[m].name
    if (obj.oartifact) {
      g.pline('The artifact seems to resist the attempt.')
      return
    }
    if (Arti.restrictName(obj, name) || (m > 0 && g.w.artifacts.exist[m])) {
      name = wipeoutText(g, name, g.rng.rn2(2) + 1)
      g.pline('While engraving, your hand slips.')
      g.pline(`You engrave: "${name}".`)
    }
    oname(g, obj, name)
    if (obj.oartifact) discoverArtifact(g, obj.oartifact)
  })
}

/** do_name.c docall(): name an object type */
export function docall(g: GameEngine, obj: ItemInstance): void {
  const k = g.w.knowledge
  const d = objDef(obj.otyp)
  const plain = { ...obj, oname: undefined, quan: 1 }
  const saved = k.called.get(obj.otyp)
  k.called.delete(obj.otyp)
  const dn = xname(plain, k, true)
  if (saved !== undefined) k.called.set(obj.otyp, saved)
  g.getlin(`Call ${/^[aeiou]/i.test(dn) ? 'an' : 'a'} ${dn}:`, text => {
    if (text === null) return
    const name = text.trim()
    if (!name || name === ' ') k.called.delete(d.id)
    else {
      breakConduct(g, 'literate')
      k.called.set(d.id, name)
    }
  })
}

function callDiscovered(g: GameEngine): void {
  const k = g.w.knowledge
  const types: number[] = []
  for (const otyp of [...k.called.keys()]) types.push(otyp)
  if (!types.length) {
    g.pline("You haven't named any object types yet.")
    return
  }
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  g.menu('Rename which object type?', types.map((t, i) => ({ letter: letters[i], text: `${k.appearance(t)} (called ${k.calledName(t)})`, value: t })), 'one', chosen => {
    const t = chosen[0]?.value as number | undefined
    if (t === undefined) return
    docall(g, { oid: 0, otyp: t, quan: 1, spe: 0, blessed: false, cursed: false, known: false, bknown: false, age: 0 })
  })
}

/** do_name.c donamelevel(): an annotation shown in the overview */
function annotateLevel(g: GameEngine): void {
  const L = g.level
  g.getlin(L.flags.annotation ? `Replace previous annotation "${L.flags.annotation}"?` : 'What do you want to call this dungeon level?', text => {
    if (text === null) return
    L.flags.annotation = text.trim() || undefined
  })
}
