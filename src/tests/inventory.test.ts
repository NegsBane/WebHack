/**
 * Inventory Management System tests (invent.c / hack.c / do_wear.c rules)
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { WebHackInventoryManager, EquipmentSlot, Encumbrance, acurrstr } from '../systems/inventoryManager'
import { mksobj, ObjectKnowledge, ObjectType, type ItemInstance } from '../game/items/Items'
import { RandomNumberGenerator } from '../utils/rng'

describe('WebHack Inventory Management System', () => {
  let inv: WebHackInventoryManager
  let rng: RandomNumberGenerator
  const make = (otyp: number, quan = 1): ItemInstance => {
    const obj = mksobj({ rng, turn: 1, ulevel: 1 }, otyp, false)
    obj.quan = quan
    return obj
  }

  beforeEach(() => {
    rng = new RandomNumberGenerator()
    rng.initialize(1234)
    inv = new WebHackInventoryManager()
  })

  it('assigns letters a, b, c ... in order', () => {
    const a = inv.addItem(make(ObjectType.LONG_SWORD))
    const b = inv.addItem(make(ObjectType.RING_MAIL))
    const c = inv.addItem(make(ObjectType.FOOD_RATION))
    expect([a.invlet, b.invlet, c.invlet]).toEqual(['a', 'b', 'c'])
    expect(inv.findByLetter('b')).toBe(b)
  })

  it('reuses the next free letter after an item leaves (lastinvnr rotation)', () => {
    const a = inv.addItem(make(ObjectType.LONG_SWORD))
    inv.addItem(make(ObjectType.RING_MAIL))
    inv.removeItem(a)
    const c = inv.addItem(make(ObjectType.DAGGER))
    // NetHack continues after the last letter handed out rather than refilling 'a'
    expect(c.invlet).toBe('c')
  })

  it('keeps gold on $', () => {
    const gold = inv.addItem(make(ObjectType.GOLD_PIECE, 50))
    expect(gold.invlet).toBe('$')
  })

  it('merges identical mergeable objects into one stack', () => {
    const first = inv.addItem(make(ObjectType.ARROW, 10))
    const second = inv.addItem(make(ObjectType.ARROW, 5))
    expect(second).toBe(first)
    expect(first.quan).toBe(15)
    expect(inv.size).toBe(1)
  })

  it('does not merge objects that differ in enchantment or curse state', () => {
    inv.addItem(make(ObjectType.ARROW, 10))
    const cursed = make(ObjectType.ARROW, 5)
    cursed.cursed = true
    inv.addItem(cursed)
    expect(inv.size).toBe(2)
  })

  it('splits and uses up stacks', () => {
    const stack = inv.addItem(make(ObjectType.FOOD_RATION, 3))
    const one = inv.splitStack(stack, 1, 999)
    expect(one.quan).toBe(1)
    expect(stack.quan).toBe(2)
    inv.useUp(stack, 2)
    expect(inv.size).toBe(0)
  })

  it('computes carrying capacity and encumbrance like weight_cap()/calc_capacity()', () => {
    // 25 * (St 16 + Co 16) + 50 = 850
    expect(inv.weightCap({ strength: 16, constitution: 16 })).toBe(850)
    expect(inv.weightCap({ strength: 18 + 100, constitution: 18 })).toBe(1000) // capped
    expect(acurrstr(68)).toBe(20) // 18/50
    inv.addItem(make(ObjectType.BOULDER)) // 6000 weight
    expect(inv.capacity({ strength: 16, constitution: 16 })).toBe(Encumbrance.OVERLOADED)
    inv.removeItem(inv.getItems()[0])
    inv.addItem(make(ObjectType.PLATE_MAIL)) // 450 weight
    expect(inv.capacity({ strength: 10, constitution: 10 })).toBe(Encumbrance.UNENCUMBERED) // cap 550
    inv.addItem(make(ObjectType.PLATE_MAIL))
    expect(inv.capacity({ strength: 10, constitution: 10 })).toBe(Encumbrance.MOD_ENCUMBER) // 350 over -> 2
  })

  it('enforces armor layering and computes AC', () => {
    const suit = inv.addItem(make(ObjectType.RING_MAIL))    // AC 3
    const cloak = inv.addItem(make(ObjectType.ELVEN_CLOAK)) // AC 1
    const helm = inv.addItem(make(ObjectType.HELMET))       // AC 1
    expect(inv.wear(cloak).success).toBe(true)
    const blocked = inv.wear(suit)
    expect(blocked.success).toBe(false)
    expect(blocked.message).toBe('You are wearing a cloak.')
    expect(inv.takeOff(cloak).success).toBe(true)
    expect(inv.wear(suit).success).toBe(true)
    expect(inv.wear(cloak).success).toBe(true)
    expect(inv.wear(helm).success).toBe(true)
    expect(inv.armorClass()).toBe(10 - 3 - 1 - 1)
    expect(inv.canTakeOff(suit).message).toBe('You are wearing a cloak over it.')
  })

  it('handles wielding, two-handers and shields', () => {
    const sword = inv.addItem(make(ObjectType.TWO_HANDED_SWORD))
    const shield = inv.addItem(make(ObjectType.SMALL_SHIELD))
    expect(inv.wield(sword).success).toBe(true)
    expect(inv.isWielded(sword)).toBe(true)
    expect(inv.wear(shield).message).toBe('You cannot wear a shield while wielding a two-handed weapon.')
    sword.cursed = true
    expect(inv.wield(null).message).toContain('welded to your hand')
  })

  it('refuses to remove cursed armor and reveals the curse', () => {
    const helm = inv.addItem(make(ObjectType.HELMET))
    helm.cursed = true
    inv.wear(helm)
    const r = inv.takeOff(helm)
    expect(r.success).toBe(false)
    expect(helm.bknown).toBe(true)
  })

  it('groups the inventory display by class in NetHack order', () => {
    const k = new ObjectKnowledge()
    inv.addItem(make(ObjectType.FOOD_RATION))
    inv.addItem(make(ObjectType.LONG_SWORD))
    inv.addItem(make(ObjectType.GOLD_PIECE, 12))
    const headings = inv.sections(k).map(s => s.heading)
    expect(headings).toEqual(['Coins', 'Weapons', 'Comestibles'])
    expect(inv.sections(k)[0].lines[0].text).toBe('12 gold pieces')
  })

  it('round-trips through serialization', () => {
    const sword = inv.addItem(make(ObjectType.LONG_SWORD))
    inv.wield(sword)
    const copy = WebHackInventoryManager.deserialize(inv.serialize())
    expect(copy.getEquipped(EquipmentSlot.WEAPON)?.otyp).toBe(ObjectType.LONG_SWORD)
  })
})
