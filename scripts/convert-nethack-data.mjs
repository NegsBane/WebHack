#!/usr/bin/env node
/**
 * NetHack data converter
 *
 * Reads NetHack 3.6.x C sources (src/monst.c, src/objects.c and the headers
 * they depend on) and emits TypeScript data modules for WebHack:
 *
 *   src/data/generated/nethackConstants.ts  - enums/flags from the C headers
 *   src/data/generated/monsterData.ts        - every entry of mons[]
 *   src/data/generated/objectData.ts         - every entry of objects[]
 *
 * Usage:
 *   node scripts/convert-nethack-data.mjs <path-to-nethack-sources>
 *
 * The source directory must contain (flat or in src/ + include/):
 *   monst.c objects.c align.h permonst.h monsym.h monflag.h monattk.h objclass.h color.h prop.h skills.h
 *
 * Get them from https://github.com/NetHack/NetHack (tag NetHack-3.6.7_Released).
 *
 * How it works: the C tables are built entirely from macro calls
 * (MON(...), LVL(...), WEAPON(...), ...).  A small preprocessor strips
 * comments, honours #if/#ifdef, and translates every #define into a JS
 * function or constant.  The array bodies are then evaluated as JS array
 * literals inside an isolated vm context, preserving the order of
 * #define/#undef between entries (e.g. the PAPER -> LEATHER override).
 */

import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = process.argv[2]
if (!srcDir) {
  console.error('usage: node scripts/convert-nethack-data.mjs <nethack-source-dir>')
  process.exit(1)
}

function findSource(name) {
  for (const sub of ['', 'src', 'include']) {
    const p = path.join(srcDir, sub, name)
    if (fs.existsSync(p)) return fs.readFileSync(p, 'latin1')
  }
  throw new Error(`cannot find ${name} under ${srcDir}`)
}

/* ------------------------------------------------------------------ */
/* Lexical helpers                                                     */
/* ------------------------------------------------------------------ */

/** Remove C comments while leaving string and char literals intact. */
function stripComments(text) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const n = text[i + 1]
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2)
      // keep line structure so directives stay on their own lines
      out += text.slice(i, end + 2).replace(/[^\n]/g, ' ')
      i = end + 1
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else {
      out += c
    }
  }
  return out
}

const joinContinuations = text => text.replace(/\\\r?\n/g, ' ')

/** Make a C expression evaluable as JS. */
function cExprToJs(expr) {
  return expr
    .replace(/\b(0[xX][0-9a-fA-F]+|\d+)[uUlL]+\b/g, '$1') // 0x10L -> 0x10
    .replace(/\(\s*(?:unsigned\s+)?(?:char|short|int|long|schar|uchar|xchar|aligntyp)\s*\*?\s*\)/g, '') // casts
    .replace(/(\b\w+\b)\s*\/\s*(\d+)/g, 'Math.trunc($1 / $2)') // C integer division
}

/* ------------------------------------------------------------------ */
/* Preprocessor -> JS translator                                       */
/* ------------------------------------------------------------------ */

/**
 * Translate one C file into a JS program.
 * @param text          C source
 * @param defined       set of macro names treated as defined
 * @param handwritten   macros implemented by hand in JS (skipped here)
 * @param arrayName     if given, the initializer of `arrayName[] =` is
 *                      evaluated into __out; otherwise only defines and
 *                      enums are translated (header mode)
 */
function translate(text, { defined, handwritten, arrayName }) {
  const lines = joinContinuations(stripComments(text)).split(/\r?\n/)
  const js = []
  const cond = [] // stack of { active, taken }
  const isActive = () => cond.every(c => c.active)

  let headerText = ''
  let arrayState = arrayName ? 'before' : 'none' // before | await-brace | inside | done
  let depth = 0
  let segment = ''

  const flush = () => {
    if (segment.trim()) js.push(`__out.push(...[${segment.replace(/\b(0[xX][0-9a-fA-F]+|\d+)[uUlL]+\b/g, '$1')}\n]);`)
    segment = ''
  }

  const scanText = line => {
    if (arrayState === 'none') {
      headerText += line + '\n'
      return
    }
    let rest = line
    if (arrayState === 'before') {
      const idx = rest.indexOf(`${arrayName}[]`)
      if (idx < 0) return
      arrayState = 'await-brace'
      rest = rest.slice(idx + arrayName.length + 2)
    }
    if (arrayState === 'await-brace') {
      const b = rest.indexOf('{')
      if (b < 0) return
      arrayState = 'inside'
      depth = 1
      rest = rest.slice(b + 1)
    }
    if (arrayState !== 'inside') return
    let inStr = null
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i]
      if (inStr) {
        if (c === '\\') i++
        else if (c === inStr) inStr = null
      } else if (c === '"' || c === "'") inStr = c
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        segment += rest.slice(0, i)
        flush()
        arrayState = 'done'
        return
      }
    }
    segment += rest + '\n'
  }

  for (const raw of lines) {
    const line = raw.trim()
    const m = line.match(/^#\s*(\w+)\s*(.*)$/)
    if (!m) {
      if (isActive()) scanText(raw)
      continue
    }
    const [, directive, args] = m
    switch (directive) {
      case 'if': {
        const v = args.trim()
        const active = v === '1' || (v !== '0' && /^defined\s*\(?\s*(\w+)/.test(v) && defined.has(v.match(/^defined\s*\(?\s*(\w+)/)[1]))
        cond.push({ active, taken: active })
        continue
      }
      case 'ifdef':
      case 'ifndef': {
        const name = args.trim().split(/\s+/)[0]
        const active = directive === 'ifdef' ? defined.has(name) : !defined.has(name)
        cond.push({ active, taken: active })
        continue
      }
      case 'elif': {
        const top = cond[cond.length - 1]
        top.active = false // no #elif branches are needed by the tables
        continue
      }
      case 'else': {
        const top = cond[cond.length - 1]
        top.active = !top.taken
        top.taken = true
        continue
      }
      case 'endif':
        cond.pop()
        continue
    }
    if (!isActive()) continue
    if (directive === 'define') {
      const fm = args.match(/^(\w+)\(([^)]*)\)\s*(.*)$/)
      const om = args.match(/^(\w+)\s*(.*)$/)
      if (arrayState === 'inside') flush()
      if (fm) {
        const [, name, params, body] = fm
        defined.add(name)
        if (handwritten.has(name) || !arrayName) continue // header function macros are not data
        js.push(`${name} = (${params}) => (${cExprToJs(body)});`)
      } else if (om) {
        const [, name, body] = om
        defined.add(name)
        if (handwritten.has(name) || !body.trim()) continue
        const unquoted = body.replace(/'(\\.|[^'])'/g, '0')
        if (/[{};]/.test(unquoted) || /^"/.test(body.trim())) continue // not a value
        js.push(`try { if (!('${name}' in __saved)) __saved['${name}'] = globalThis['${name}']; ${name} = (${cExprToJs(body)}); } catch (e) {}`)
      }
    } else if (directive === 'undef') {
      const name = args.trim()
      defined.delete(name)
      if (arrayState === 'inside') flush()
      js.push(`if ('${name}' in __saved) { ${name} = __saved['${name}']; delete __saved['${name}']; }`)
    }
    // #include, #pragma etc. are irrelevant for the tables
  }

  if (!arrayName) {
    // translate enums declared in headers
    const enumRe = /enum\s*\w*\s*\{([^}]*)\}/g
    let em
    while ((em = enumRe.exec(headerText))) {
      js.push('{ let __v = -1;')
      for (const member of em[1].split(',')) {
        const mm = member.trim().match(/^(\w+)\s*(?:=\s*(.+))?$/)
        if (!mm) continue
        const [, name, value] = mm
        js.push(value !== undefined ? `__v = (${cExprToJs(value)}); ${name} = __v;` : `${name} = ++__v;`)
        if (value === undefined) continue
      }
      js.push('}')
    }
  } else if (arrayState !== 'done') {
    throw new Error(`array ${arrayName}[] not found or not terminated`)
  }
  return js.join('\n')
}

/* ------------------------------------------------------------------ */
/* Evaluate                                                            */
/* ------------------------------------------------------------------ */

const headers = ['color.h', 'align.h', 'permonst.h', 'monsym.h', 'monflag.h', 'monattk.h', 'objclass.h', 'prop.h', 'skills.h']
const headerDefined = new Set(['TEXTCOLOR'])

const handwritten = new Set([
  'MON', 'LVL', 'SIZ', 'ATTK', 'A', 'NO_ATTK', 'C',
  'OBJ', 'OBJECT', 'BITS', 'HARDGEM', 'None', 'COLOR_FIELD'
])

const prelude = `
var __saved = {};
var __out = [];
MON = (nam, sym, lvl, gen, atk, siz, mr1, mr2, flg1, flg2, flg3, d, col) =>
  ({ nam, sym, lvl, gen, atk, siz, mr1, mr2, flg1: flg1 >>> 0, flg2: flg2 >>> 0, flg3: flg3 >>> 0, d, col });
LVL = (lvl, mov, ac, mr, aln) => ({ lvl, mov, ac, mr, aln });
SIZ = (wt, nut, snd, siz) => ({ wt, nut, snd, siz });
ATTK = (at, ad, n, d) => ({ at, ad, n, d });
A = (...attacks) => attacks;
NO_ATTK = { at: 0, ad: 0, n: 0, d: 0 };
C = color => color;
OBJ = (name, desc) => ({ name, desc });
BITS = (nmkn, mrg, uskn, ctnr, mgc, chrg, uniq, nwsh, big, tuf, dir, sub, mtrl) =>
  ({ nmkn, mrg, uskn, ctnr, mgc, chrg, uniq, nwsh, big, tuf, dir, sub, mtrl });
OBJECT = (obj, bits, prp, sym, prob, dly, wt, cost, sdam, ldam, oc1, oc2, nut, color) =>
  ({ ...obj, ...bits, prp, sym, prob, dly, wt, cost, sdam, ldam, oc1, oc2, nut, color });
HARDGEM = n => (n >= 8 ? 1 : 0);
None = null;
`

function runTable(file, arrayName, extraDefined) {
  const ctx = vm.createContext({ Math })
  const defined = new Set([...headerDefined, ...extraDefined])
  vm.runInContext(prelude, ctx)
  for (const h of headers) {
    vm.runInContext(translate(findSource(h), { defined, handwritten, arrayName: null }), ctx, { filename: h })
  }
  vm.runInContext(translate(findSource(file), { defined, handwritten, arrayName }), ctx, { filename: file })
  return ctx
}

// Windows/Unix builds differ only in MAIL; follow the Windows 3.6.7 build (no mail daemon).
const monCtx = runTable('monst.c', 'mons', [])
const objCtx = runTable('objects.c', 'objects', ['OBJECTS_PASS_2_'])
const monsters = monCtx.__out.filter(m => m.nam !== '') // drop the array terminator
const objects = objCtx.__out

/* ------------------------------------------------------------------ */
/* Constant tables                                                     */
/* ------------------------------------------------------------------ */

/** Collect constants with a prefix (in definition order) from a context. */
function constants(ctx, re, { exclude = [] } = {}) {
  return Object.keys(ctx)
    .filter(k => re.test(k) && !exclude.includes(k) && typeof ctx[k] === 'number')
    .map(k => [k, ctx[k]])
}

const ctx = monCtx
const SKILL_LEVELS = ['P_ISRESTRICTED', 'P_UNSKILLED', 'P_BASIC', 'P_SKILLED', 'P_EXPERT', 'P_MASTER', 'P_GRAND_MASTER']
const groups = {
  AttackType: constants(ctx, /^AT_/),
  DamageType: constants(ctx, /^AD_/),
  MonsterSound: constants(ctx, /^MS_/),
  MonsterSize: constants(ctx, /^MZ_/),
  MonsterResistance: constants(ctx, /^MR_/, { exclude: ['MR_PLUS'] }),
  GenerationFlags: constants(ctx, /^G_/),
  MonsterFlags1: constants(ctx, /^M1_/),
  MonsterFlags2: constants(ctx, /^M2_/),
  MonsterFlags3: constants(ctx, /^M3_/),
  NetHackColor: constants(ctx, /^CLR_|^NO_COLOR$|^HI_|^DRAGON_SILVER$/),
  ObjectProperty: constants(objCtx, /^[A-Z][A-Z_]+$/).filter(([k]) => propNames().includes(k)),
  Skill: constants(objCtx, /^P_/).filter(([k]) => !SKILL_LEVELS.includes(k)),
  SkillLevel: constants(objCtx, /^P_/).filter(([k]) => SKILL_LEVELS.includes(k))
}

function propNames() {
  const text = stripComments(findSource('prop.h'))
  const m = text.match(/enum\s+prop_types\s*\{([^}]*)\}/)
  return m[1].split(',').map(s => s.trim().split(/\s|=/)[0]).filter(Boolean)
}

// symbol letters: S_ANT (class index) -> DEF_ANT ('a')
const classToSymbol = new Map()
for (const k of Object.keys(ctx)) {
  if (k.startsWith('S_') && typeof ctx[k] === 'number' && typeof ctx['DEF_' + k.slice(2)] === 'string') {
    classToSymbol.set(ctx[k], ctx['DEF_' + k.slice(2)])
  }
}

const nameOf = (group, value) => {
  const hit = groups[group].find(([, v]) => v === value)
  if (!hit) throw new Error(`no ${group} constant with value ${value}`)
  return hit[0]
}

const COLOR_NAMES = ['CLR_BLACK', 'CLR_RED', 'CLR_GREEN', 'CLR_BROWN', 'CLR_BLUE', 'CLR_MAGENTA', 'CLR_CYAN',
  'CLR_GRAY', 'NO_COLOR', 'CLR_ORANGE', 'CLR_BRIGHT_GREEN', 'CLR_YELLOW', 'CLR_BRIGHT_BLUE',
  'CLR_BRIGHT_MAGENTA', 'CLR_BRIGHT_CYAN', 'CLR_WHITE']

/* ------------------------------------------------------------------ */
/* Emit TypeScript                                                     */
/* ------------------------------------------------------------------ */

const outDir = path.join(projectRoot, 'src', 'data', 'generated')
fs.mkdirSync(outDir, { recursive: true })
const banner = `// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.
/**
 * AUTO-GENERATED by scripts/convert-nethack-data.mjs from the NetHack 3.6.7 sources.
 * Do not edit by hand - re-run the converter instead.
 */
`
const hex = v => '0x' + (v >>> 0).toString(16).padStart(8, '0')
const q = s => JSON.stringify(s)

// --- constants ---
let consts = banner + '\n/* eslint-disable */\n'
const enumGroups = ['AttackType', 'DamageType', 'MonsterSound', 'MonsterSize', 'ObjectProperty', 'Skill', 'SkillLevel']
for (const g of enumGroups) {
  consts += `\nexport enum ${g === 'Skill' ? 'NetHackSkill' : g === 'AttackType' ? 'MonsterAttackType' : g} {\n`
  const seen = new Set()
  for (const [k, v] of groups[g]) {
    consts += seen.has(v) ? `    ${k} = ${v}, // alias\n` : `    ${k} = ${v},\n`
    seen.add(v)
  }
  consts += '}\n'
}
for (const g of ['MonsterResistance', 'GenerationFlags', 'MonsterFlags1', 'MonsterFlags2', 'MonsterFlags3']) {
  consts += `\nexport const ${g} = {\n`
  for (const [k, v] of groups[g]) consts += `    ${k}: ${hex(v)},\n`
  consts += '} as const;\n'
}
consts += `\n/** NetHack color index (color.h) by name. */\nexport const NetHackColor = {\n`
for (const [k, v] of groups.NetHackColor) consts += `    ${k}: ${v},\n`
consts += '} as const;\n'
consts += `\n/** Names of the 16 terminal colors, indexed by NetHack color number. */\nexport const COLOR_NAMES = ${JSON.stringify(COLOR_NAMES)} as const;\n`
fs.writeFileSync(path.join(outDir, 'nethackConstants.ts'), consts)

// --- monsters ---
let mon = banner + `
import type { MonsterClassData } from '../../types/monsters';
import { MonsterAttackType as AT, DamageType as AD, MonsterSound as MS, MonsterSize as MZ } from './nethackConstants';
import { MonsterColors } from '../../types/monsters';

const atk = (attackType: AT, damageType: AD, diceNumber: number, diceSides: number) =>
    ({ attackType, damageType, diceNumber, diceSides });

/** All ${monsters.length} monsters of NetHack's mons[] array, in original order (index = monster number). */
export const MONSTER_LIST: MonsterClassData[] = [
`
const G_FREQ = ctx.G_FREQ
for (const m of monsters) {
  const attacks = m.atk
    .filter(a => a.at || a.ad || a.n || a.d)
    .map(a => `atk(AT.${nameOf('AttackType', a.at)}, AD.${nameOf('DamageType', a.ad)}, ${a.n}, ${a.d})`)
  const symbol = classToSymbol.get(m.sym)
  if (symbol === undefined) throw new Error(`unknown monster class ${m.sym} for ${m.nam}`)
  mon += `    { name: ${q(m.nam)}, symbol: ${q(symbol)}, level: ${m.lvl.lvl}, moveSpeed: ${m.lvl.mov}, armorClass: ${m.lvl.ac}, ` +
    `magicResistance: ${m.lvl.mr}, alignment: ${m.lvl.aln}, generationFlags: ${hex(m.gen)}, frequency: ${m.gen & G_FREQ},\n` +
    `      attacks: [${attacks.join(', ')}],\n` +
    `      corpseWeight: ${m.siz.wt}, nutrition: ${m.siz.nut}, sound: MS.${nameOf('MonsterSound', m.siz.snd)}, size: MZ.${nameOf('MonsterSize', m.siz.siz)}, ` +
    `resistances: ${hex(m.mr1)}, resistancesConveyed: ${hex(m.mr2)},\n` +
    `      flags1: ${hex(m.flg1)}, flags2: ${hex(m.flg2)}, flags3: ${hex(m.flg3)}, difficulty: ${m.d}, color: MonsterColors.${colorKey(m.col)}, colorIndex: ${m.col} },\n`
}
mon += '];\n'
fs.writeFileSync(path.join(outDir, 'monsterData.ts'), mon)

function colorKey(c) {
  const name = COLOR_NAMES[c]
  return name === 'NO_COLOR' ? 'CLR_GRAY' : name
}

// --- objects ---
const prefix = { RING_CLASS: 'RIN_', POTION_CLASS: 'POT_', SCROLL_CLASS: 'SCR_', SPBOOK_CLASS: 'SPE_', WAND_CLASS: 'WAN_' }
const classNames = Object.keys(objCtx).filter(k => /_CLASS$/.test(k) && typeof objCtx[k] === 'number')
const className = v => classNames.find(k => objCtx[k] === v)
const usedIds = new Set()
const enumName = (o, i) => {
  const cls = className(o.sym)
  let base = (prefix[cls] || '') + (o.name || o.desc || `OBJECT_${i}`)
  base = base.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')
  if (/^\d/.test(base)) base = '_' + base
  let id = base
  for (let n = 2; usedIds.has(id); n++) id = `${base}_${n}`
  usedIds.add(id)
  return id
}

let obj = banner + `
import type { ObjectDefinition } from '../../types/objects';
import { OBJECT_SYMBOLS } from '../../types/objects';

const SYM = OBJECT_SYMBOLS;

/** All named entries of NetHack's objects[] array; id = index in objects[]. */
export const OBJECT_LIST: ObjectDefinition[] = [
`
let ids = '\n/** Object type numbers (NetHack onames.h style). */\nexport enum ObjectType {\n'
let extras = '\n/** Unnamed objects[] rows: extra appearances that take part in the per-game shuffle. */\n' +
  'export const EXTRA_DESCRIPTIONS: Array<{ id: number; objectClass: number; description: string; color: number }> = [\n'
objects.forEach((o, i) => {
  if (o.name === null) {
    // the fencepost has no description; the others are extra shuffled appearances
    if (o.desc) extras += `    { id: ${i}, objectClass: ${o.sym}, description: ${q(o.desc)}, color: ${o.color} },\n`
    return
  }
  const cls = className(o.sym)
  const fields = [
    `id: ${i}`, `name: ${q(o.name)}`
  ]
  if (o.desc) fields.push(`description: ${q(o.desc)}`)
  fields.push(`objectClass: ${o.sym}`, `symbol: SYM[${o.sym} as keyof typeof SYM]`)
  const b = v => (v ? 'true' : 'false')
  fields.push(`nameKnown: ${b(o.nmkn)}`, `mergeable: ${b(o.mrg)}`, `usesKnown: ${b(o.uskn)}`, `magic: ${b(o.mgc)}`,
    `charged: ${b(o.chrg)}`, `unique: ${b(o.uniq)}`, `nowish: ${b(o.nwsh)}`, `big: ${b(o.big)}`, `tough: ${b(o.tuf)}`)
  const isWeaponish = cls === 'WEAPON_CLASS' || (cls === 'TOOL_CLASS' && o.sub !== 0) || cls === 'GEM_CLASS'
  const isZappable = cls === 'WAND_CLASS' || cls === 'SPBOOK_CLASS'
  fields.push(`direction: ${isZappable && o.dir ? o.dir : 1}`)
  fields.push(`material: ${o.mtrl}`, `weight: ${o.wt}`, `cost: ${o.cost}`, `color: ${o.color}`,
    `probability: ${o.prob}`, `delay: ${o.dly}`)
  if (isWeaponish) {
    fields.push(`smallDamage: ${o.sdam}`, `largeDamage: ${o.ldam}`, `hitBonus: ${o.oc1}`)
    if (cls !== 'GEM_CLASS') fields.push(`attackType: ${o.dir}`)
  }
  if (cls === 'ARMOR_CLASS') fields.push(`armorClass: ${o.oc1}`, `armorType: ${o.sub}`, `magicCancellation: ${o.oc2}`)
  if (cls === 'SPBOOK_CLASS') fields.push(`spellLevel: ${o.oc2}`)
  if (o.prp) fields.push(`intrinsicProperty: ${o.prp}`)
  if (o.sub) fields.push(`skill: ${o.sub}`)
  if (cls === 'FOOD_CLASS' || o.nut) fields.push(`nutrition: ${o.nut}`)
  obj += `    { ${fields.join(', ')} },\n`
  ids += `    ${enumName(o, i)} = ${i},\n`
})
obj += '];\n' + extras + '];\n' + ids + '}\n'
fs.writeFileSync(path.join(outDir, 'objectData.ts'), obj)

const namedObjects = objects.filter(o => o.name !== null).length
console.log(`monsters: ${monsters.length}`)
console.log(`objects:  ${namedObjects} named (${objects.length} entries incl. placeholders)`)
for (const [g, list] of Object.entries(groups)) console.log(`  ${g}: ${list.length}`)
