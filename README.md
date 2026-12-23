# WebHack: NetHack for the Web

A port of NetHack 3.6.7 to the browser, written in TypeScript and React. The monster and object tables are generated from NetHack's own C source, and the game rules are ported function by function (each module names the `*.c` functions it follows).

**[Play it in your browser](https://negsbane.github.io/WebHack/)** (version 2, played with the mouse or by touch)

**[Play version 1](https://negsbane.github.io/WebHack/v1/)** (NetHack's keyboard commands; its code is at the [`v1` tag](https://github.com/NegsBane/WebHack/tree/v1))

## Status

**Playable.** You can create any of the 13 roles and start with your pet, explore the Dungeons of Doom, the Gnomish Mines (with Minetown and Mines' End) and Sokoban, consult the Oracle, cross Medusa's island, storm the Castle (play the passtune for its drawbridge), descend through Gehennom (the Valley, the demon lairs, the Wizard's Tower) and climb Vlad's Tower, shop (and meet the Keystone Kops), raid vaults and be led out by their guards, fight all 381 monsters (who carry, wield, throw, zap, breathe and engulf), find, wish for and be blasted by artifacts, name things, dip, pray, sacrifice and be crowned, polymorph and catch lycanthropy (and hide or mimic as your form), leash, ride, gallop and joust, fight with two weapons, dodge and disarm traps, dig, loot boxes, engrave Elbereth, use nearly all items and spells (tins, eggs, breaking wands, punishment, stinking clouds), sit on thrones and kick sinks, visit the Rogue level, take on your role's Quest, perform the invocation, face the Wizard of Yendor, cross the Elemental Planes (the bubbles of the Plane of Water drift) and ascend on the Astral Plane, and die with a tombstone, a high-score entry and, sometimes, a bones level for a later game. The game saves itself as you go (and from the ☰ menu), and once built it can be installed and played offline. Mouse, touch and phone screens are supported, and the ☰ menu has the options.

## Getting started

Prerequisites: Node.js 22.13+ or 24+.

```bash
git clone https://github.com/NegsBane/WebHack.git
cd WebHack
npm install
npm run dev          # http://localhost:3000
```

- `http://localhost:3000/?mode=wizard` starts debug (wizard) mode: `^W` wish, `^F` map the level, `^G` create a monster, `^I` identify everything, `^V` level teleport (a depth, or `mines 3`, `minetown`, `sokoban`, `oracle`, `bigroom`, `medusa`, `castle`, `valley`, `gehennom 5`, `sanctum`, `vlad`, `portal`, `quest 2`, `goal`, `earth`, `water`, `astral`, `rogue`, …), `^T` teleport. Wishing for `throne`, `sink`, `fountain`, `altar` and the like puts one under you.
- `http://localhost:3000/?mode=explore` starts explore (discovery) mode.
- Click or tap the map to move or travel there; on touch screens on-screen buttons appear below the map (the touch_controls option turns them on or off).
- The game checkpoints itself on every level change, every 100 turns and when the tab is closed; "Continue saved game" on the title screen resumes it (the checkpoint option turns this off).
- The production build (`npm run build`, served by `npm run preview` or any static host) registers a service worker, so after one visit the game loads and plays without a network, and can be installed as an app.
- Commands are the icons under the map; hover over one to see what it does. Right-click (or long-press) something in the Inventory tab to wield, wear, eat, quaff or drop it. The ☰ menu has the options, saving and quitting.
- The keyboard moves you: `hjklyubn`, the arrow keys and Home/PgUp/End/PgDn, with Shift to rush and a number first to repeat. It also answers the game's questions.
- The map is drawn with characters or, with the tiles option, NetHack's tiles at 16x16, 32x32 or 64x64.
- Version 1 and version 2 keep separate saved games, options and high scores.

### Scripts

```bash
npm run dev          # development server
npm run build        # type-check and production build (dist/)
npm run preview      # serve the production build
npm test             # vitest: gameplay, dungeon, features, artifacts, altars, vaults, deep levels,
                     # polymorph, riding, quest, endgame, unique monsters, items,
                     # two-weapon combat, interface, round 4 (Rogue level, bubbles, conflict,
                     # hallucination, bones, monster items, thrones, sinks, auto-save),
                     # stress, inventory and the original hand-written suites
npm run type-check   # tsc --noEmit
npm run lint         # eslint (0 errors, 0 warnings)
```

### Publishing

Every push to `main` runs [the workflow](./.github/workflows/pages.yml): lint, tests and build, then the game is published to GitHub Pages if they all pass. Version 1 is built from the `v1` tag and published under `v1/`. Pull requests run the checks only.

### Regenerating the NetHack data

`src/data/generated/` is produced from the NetHack 3.6.7 sources (except the tiles and symbol sets, see below):

```bash
# get src/monst.c, src/objects.c and include/{align,color,permonst,monsym,monflag,
# monattk,objclass,prop,skills}.h from https://github.com/NetHack/NetHack
# (tag NetHack-3.6.7_Released), then:
node scripts/convert-nethack-data.mjs <path-to-those-files>

# rumors, oracles, engravings, epitaphs (dat/) and shopkeeper names (src/shknam.c):
node scripts/convert-nethack-text.mjs <dir with engrave.txt epitaph.txt rumors.tru rumors.fal oracles.txt shknam.c>

# the quests (src/role.c, include/monsym.h, dat/quest.txt):
node scripts/convert-nethack-quest.mjs <dir with role.c monsym.h quest.txt>

# the tiles (win/share/*.txt -> src/assets/nhtiles.png) and symbol sets (dat/symbols).
# These two come from the NetHack-3.7 branch, not from 3.6.7:
node scripts/convert-nethack-tiles.mjs <NetHack 3.7 source dir>

# the 32x32 and 64x64 tiles, enlarged from nhtiles.png:
node scripts/scale-tiles.mjs
```

The special levels are the original `dat/*.des` files, copied unchanged to `src/data/des/` and interpreted at run time.

## Technology

- **TypeScript**, **React 18**, **Vite**, **Vitest** (jsdom)
- The map is drawn on an HTML canvas by `src/systems/displayManager.ts` (characters) or `src/components/game/GameDisplay.tsx` (the `tiles` option).

## Project layout

```
src/
  game/                  the game itself
    GameEngine.ts        moveloop, input modes, turn processing, save/restore, view model
    world/               levels, dungeon structure (dungeon.def), level generator (mklev.c),
                         .des interpreter (sp_lev.c, mkmap.c), mazes (mkmaze.c), drawbridges
                         (dbridge.c), special rooms (mkroom.c), traps, sounds, vision
    items/               object instances, mksobj/mkobj, appearances, naming (objnam.c),
                         artifacts (artilist.h, artifact.c)
    combat/              to-hit/damage formulas (uhitm.c, weapon.c), monster attacks (mhitu.c)
    monsters/            creation (makemon.c), AI (monmove.c), possessions (makemon.c, muse.c),
                         ranged attacks (mthrowu.c), pets (dog.c, dogmove.c, mhitm.c), the Oracle,
                         vault guards (vault.c), the town watch, leashes and riding (steed.c)
    shops/               shopkeepers (shk.c, shknam.c) and temples (priest.c)
    hero/                attributes/HP (attrib.c, exper.c), starting kits (u_init.c),
                         polymorph and lycanthropy (polyself.c, were.c)
    magic/               spellcasting (spell.c)
    actions/             item, door, zap and throw commands; traps (trap.c); tools, containers,
                         digging and engraving (apply.c, dig.c, lock.c, engrave.c); prayer, sacrifice
                         and altars (pray.c); fountains (fountain.c); #dip (potion.c); naming (do_name.c)
  systems/               inventory, ranged combat, display, status line, dungeon topology, …
  data/generated/        monsters, objects, enums and text generated from the C source and dat/
  data/des/              the original special level files
  assets/nhtiles*.png    the tile sheets (generated)
  components/game/       React UI (title, character creation, game screen and its panels, command bar)
  tests/                 vitest suites
  test/                  original hand-written suites (run by tests/legacySuites.test.ts)
scripts/                 the converters for NetHack's data, text, quests and tiles; the service worker template
public/                  favicon, icons and the web app manifest
```

## License

WebHack is a modified version of NetHack, so all of it is licensed under the [NetHack General Public License](./LICENSE.txt) (SPDX: `NGPL`). You may use, change and share it, but anything you distribute that contains it must stay under the same license, with source available. There is no warranty.

NetHack is copyright 1985–2023 by Stichting Mathematisch Centrum and M. Stephenson. [NOTICE.txt](./NOTICE.txt) lists which parts come from NetHack, the copyright notices of the files used, and the license of the libraries in the built game (React, MIT).

The source code is at <https://github.com/NegsBane/WebHack>. If you host a build, keep the license, notices and source code links on the title screen; if you changed the game, point the source code link at your version.

WebHack is not made, endorsed or supported by the NetHack DevTeam. Please don't send them bug reports about it.
