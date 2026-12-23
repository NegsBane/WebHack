/**
 * Inventory Management test suite for the browser demo page.
 * The same behaviour is covered under vitest by src/tests/inventory.test.ts.
 */

import { WebHackInventoryManager, Encumbrance } from '../systems/inventoryManager'
import { mksobj, ObjectKnowledge, ObjectType } from '../game/items/Items'
import { RandomNumberGenerator } from '../utils/rng'

export class InventoryTests {
  private rng = new RandomNumberGenerator()
  private results: Array<{ name: string; passed: boolean }> = []

  constructor() {
    this.rng.initialize(7)
  }

  private item(otyp: number, quan = 1) {
    const obj = mksobj({ rng: this.rng, turn: 1, ulevel: 1 }, otyp, false)
    obj.quan = quan
    return obj
  }

  private check(name: string, fn: () => boolean): void {
    let passed = false
    try {
      passed = fn()
    } catch (error) {
      console.error(`  ${name} threw:`, error)
    }
    this.results.push({ name, passed })
    console.log(`  ${passed ? '✅' : '❌'} ${name}`)
  }

  async runAllTests(): Promise<boolean> {
    this.results = []
    console.log('🎒 Inventory tests')
    this.check('letters are assigned a, b, c', () => {
      const inv = new WebHackInventoryManager()
      const a = inv.addItem(this.item(ObjectType.LONG_SWORD))
      const b = inv.addItem(this.item(ObjectType.RING_MAIL))
      return a.invlet === 'a' && b.invlet === 'b'
    })
    this.check('identical arrows stack', () => {
      const inv = new WebHackInventoryManager()
      inv.addItem(this.item(ObjectType.ARROW, 10))
      inv.addItem(this.item(ObjectType.ARROW, 5))
      return inv.size === 1 && inv.getItems()[0].quan === 15
    })
    this.check('a boulder overloads the hero', () => {
      const inv = new WebHackInventoryManager()
      inv.addItem(this.item(ObjectType.BOULDER))
      return inv.capacity({ strength: 16, constitution: 16 }) === Encumbrance.OVERLOADED
    })
    this.check('a cloak must come off before the suit goes on', () => {
      const inv = new WebHackInventoryManager()
      const suit = inv.addItem(this.item(ObjectType.RING_MAIL))
      const cloak = inv.addItem(this.item(ObjectType.ELVEN_CLOAK))
      inv.wear(cloak)
      return !inv.wear(suit).success
    })
    this.check('worn armor lowers AC', () => {
      const inv = new WebHackInventoryManager()
      inv.wear(inv.addItem(this.item(ObjectType.PLATE_MAIL)))
      return inv.armorClass() === 3
    })
    this.check('inventory display groups classes', () => {
      const inv = new WebHackInventoryManager()
      inv.addItem(this.item(ObjectType.FOOD_RATION))
      inv.addItem(this.item(ObjectType.DAGGER))
      return inv.sections(new ObjectKnowledge()).map(s => s.heading).join(',') === 'Weapons,Comestibles'
    })
    const failed = this.results.filter(r => !r.passed).length
    console.log(failed ? `❌ ${failed} inventory test(s) failed` : '✅ All inventory tests passed')
    return failed === 0
  }
}
