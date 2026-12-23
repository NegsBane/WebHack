// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The command bar, docked under the map between the side panels: commands
 * as icons (each replacing its old key), with a card naming and describing
 * the command on hover or focus. Commands and extended commands (formerly #)
 * are mixed into labelled groups by what the player wants to do (GROUPS).
 */

import React from 'react'
import type { CommandId, ExtCommandId } from '../../game/GameEngine'

interface CommandBarProps {
  onCommand: (id: CommandId) => void
  /** the extended commands' group */
  onExtended: (id: ExtCommandId) => void
  /** commands that are switched on (shown pressed), e.g. two-weapon combat */
  active?: Partial<Record<CommandId, boolean>>
  /** debug (wizard) mode: show the debug commands */
  wizard?: boolean
}

interface Command {
  id: CommandId
  name: string
  description: string
  icon: React.ReactNode
  /** switched on and off (the button shows whether it is on) */
  toggle?: boolean
}

/** simple line icons, drawn in the text color */
const svg = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

const COMMANDS: Command[] = [
  {
    id: 'rest',
    name: 'Rest',
    description: 'Rest one move, doing nothing. Time passes as usual: monsters move, and you heal as you would anyway.',
    // an hourglass
    icon: svg(<><path d="M6 3h12M6 21h12" /><path d="M7 3c0 5 10 5 10 9s-10 4-10 9" /><path d="M17 3c0 5-10 5-10 9s10 4 10 9" /></>)
  },
  {
    id: 'search',
    name: 'Search',
    description: 'Search the squares around you for one move: for hidden doors and passages, traps, and monsters hiding or in disguise. Finding nothing says nothing; searching often may be needed.',
    // a magnifying glass
    icon: svg(<><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5.5 5.5" /></>)
  },
  {
    id: 'look',
    name: 'Look here',
    description: 'Look at what is here on your square: objects, an engraving, stairs, an altar, a fountain or other features. Takes no time.',
    // an eye
    icon: svg(<><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>)
  },
  {
    id: 'pickup',
    name: 'Pick up',
    description: 'Pick up what is here. With one thing it is picked up at once; with several, choose from a list.',
    // an arrow lifting out of a tray
    icon: svg(<><path d="M4 14v6h16v-6" /><path d="M12 16V4" /><path d="M7.5 8.5L12 4l4.5 4.5" /></>)
  },
  {
    id: 'eat',
    name: 'Eat',
    description: 'Eat something you carry, or food lying here (it asks about food on the floor first).',
    // an apple
    icon: svg(<><path d="M12 7.5c-3.5-2-7.5.5-7 5.5.4 4 3.5 8 7 7 3.5 1 6.6-3 7-7 .5-5-3.5-7.5-7-5.5z" /><path d="M12 7.5c0-2 1-3.5 3-4.5" /></>)
  },
  {
    id: 'quaff',
    name: 'Quaff',
    description: 'Drink a potion you carry, or from a fountain or sink here (it asks first).',
    // a potion bottle
    icon: svg(<><path d="M10 3h4M10 3v4.5L7 12v7a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-7l-3-4.5V3" /><path d="M7 14.5h10" /></>)
  },
  {
    id: 'read',
    name: 'Read',
    description: 'Read a scroll, or study a spellbook to learn its spell.',
    // an open book
    icon: svg(<><path d="M3 5h6a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H3z" /><path d="M21 5h-6a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h7z" /></>)
  },
  {
    id: 'zap',
    name: 'Zap',
    description: 'Zap a wand you carry. Most wands then ask for a direction.',
    // a wand with a spark
    icon: svg(<><path d="M4 20L14 10" /><path d="M17 3v4M15 5h4M20 9.5l-1.2 1.2M20.5 13.5h-2" /></>)
  },
  {
    id: 'cast',
    name: 'Cast',
    description: 'Cast a spell you know (see the Spells tab). It uses power (Pw); some spells ask for a direction.',
    // a lightning bolt
    icon: svg(<path d="M13 2L5 14h6l-1 8 8-12h-6z" />)
  },
  {
    id: 'throw',
    name: 'Throw',
    description: 'Throw something you carry in a direction.',
    // an arc with an arrowhead
    icon: svg(<><path d="M4 18c4-8 9.5-10.5 16-10.5" /><path d="M16.5 4.5L20 7.5l-3 3.5" /></>)
  },
  {
    id: 'fire',
    name: 'Fire',
    description: 'Fire what is in your quiver in a direction, using your wielded launcher (a bow for arrows) if it needs one.',
    // a bow and arrow
    icon: svg(<><path d="M6 3c5 3 5 15 0 18" /><path d="M6 3v18" /><path d="M3 12h18M18 9l3 3-3 3" /></>)
  },
  {
    id: 'quiver',
    name: 'Ready quiver',
    description: 'Choose what to put in your quiver, ready for firing.',
    // arrows in a quiver
    icon: svg(<><path d="M8 21l2-12h4l2 12z" /><path d="M10 9L8 3M12 9V3M14 9l2-6" /></>)
  },
  {
    id: 'door',
    name: 'Open / close door',
    description: 'Open or close a door next to you (asks for a direction): an open door is closed, a closed one is opened. A locked door stays shut; kick it or unlock it.',
    // a door ajar
    icon: svg(<><path d="M4 21h16" /><path d="M6 21V3h8v18" /><path d="M14 3l5 2v15l-5 1" /><path d="M16.5 12h.01" /></>)
  },
  {
    id: 'fight',
    name: 'Fight',
    description: 'Attack in a direction, even where you cannot see anything (asks for a direction).',
    // a sword
    icon: svg(<><path d="M20 4L9 15M20 4h-4M20 4v4" /><path d="M6.5 12.5l5 5M8 16l-4 4" /></>)
  },
  {
    id: 'idtrap',
    name: 'Identify trap',
    description: 'Tell what kind of trap is next to you (asks for a direction).',
    // a trap with a question mark
    icon: svg(<><path d="M3 21h18" /><path d="M5 21l2-4 2 4 2-4 2 4 2-4 2 4 2-4" /><path d="M9.5 5.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5v1M12 13v.01" /></>)
  },
  {
    id: 'stairs',
    name: 'Go up / down',
    description: 'Take the stairs or ladder you are standing on, up or down as they go. Also goes down into a hole, trap door or pit you know is here, or comes down from levitation you control.',
    // stairs with arrows up and down
    icon: svg(<><path d="M3 20h5v-4h5v-4h5V8h3" /><path d="M6 10V3M3.8 5.2L6 3l2.2 2.2" /><path d="M18 14v7M15.8 18.8L18 21l2.2-2.2" /></>)
  },
  {
    id: 'pay',
    name: 'Pay',
    description: 'Pay a shopkeeper for the things you have picked up, or for damage you owe. Be in the shop or next to the shopkeeper.',
    // a coin
    icon: svg(<><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.6-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.9-2.8 2.1 0 2.9 5.8 1.5 5.8 4.3 0 1.2-1.2 2.1-2.9 2.1-1.3 0-2.4-.6-2.9-1.5M12 6.3v1.5M12 16.3v1.5" /></>)
  },
  {
    id: 'twoweapon',
    name: 'Two-weapon combat',
    description: 'Turn fighting with both your wielded and your alternate weapon on or off. Needs a role that can, two one-handed weapons and no shield. Ready an alternate weapon from the inventory menu.',
    toggle: true,
    // two crossed swords
    icon: svg(<><path d="M4 4l11 11M4 4h3.5M4 4v3.5" /><path d="M20 4L9 15M20 4h-3.5M20 4v3.5" /><path d="M13 17l4 4M17 17l-4 4M11 17l-4 4M7 17l4 4" /></>)
  }
]

interface ExtCommand {
  id: ExtCommandId
  name: string
  description: string
  icon: React.ReactNode
  /** only in debug (wizard) mode */
  wizard?: boolean
}

/** the extended commands (formerly typed after #), in their own group */
const EXTENDED: ExtCommand[] = [
  { id: 'pray', name: 'Pray', description: 'Pray to your god for help. Safest when you are in trouble, your god is not angry with you, and it has been a while since you last prayed.',
    icon: svg(<><circle cx="12" cy="12" r="3.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>) },
  { id: 'offer', name: 'Offer', description: 'Sacrifice a fresh corpse to the god of the altar you are standing on.',
    icon: svg(<><path d="M3 20h18M5.5 20v-6h13v6M4 14h16" /><path d="M12 11.5c-2-1.5-1.5-3.5 0-6 .6 2 2.5 2.8 1.6 5-.3.7-.9 1-1.6 1z" /></>) },
  { id: 'enhance', name: 'Enhance skills', description: 'Advance a weapon or spell skill you have practised enough, when you have skill slots to spend.',
    icon: svg(<><path d="M12 20V6M7 11l5-5 5 5" /><path d="M5 20h14" /></>) },
  { id: 'conduct', name: 'Conduct', description: 'List the voluntary challenges (conducts) you have kept so far, such as never killing or never wishing.',
    icon: svg(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1" /><path d="M8 10l1.5 1.5L12 9M8 15l1.5 1.5L12 14M14 10h2M14 15h2" /></>) },
  { id: 'chat', name: 'Chat', description: 'Talk to someone next to you (asks for a direction). Priests, shopkeepers and others may have something to say.',
    icon: svg(<path d="M4 5h16v10H10l-4 4v-4H4z" />) },
  { id: 'kick', name: 'Kick', description: 'Kick something next to you: a door, a box, an object or a monster (asks for a direction). When riding, kicks your steed.',
    icon: svg(<path d="M8 3v9l-4 4v3h11l5-3v-3l-6-1V3z" />) },
  { id: 'sit', name: 'Sit', description: 'Sit down on whatever is here. Sitting on a throne can have magical effects.',
    icon: svg(<><path d="M7 3v10h10M7 13v8M17 13v8M7 17h10" /></>) },
  { id: 'jump', name: 'Jump', description: 'Jump to a spot a short way off. Knights can (like a chess knight), and anyone with jumping boots or the jumping spell.',
    icon: svg(<><path d="M3 19c3-10 15-10 18 0" /><path d="M17.5 17.5L21 19l.5-3.8" /></>) },
  { id: 'loot', name: 'Loot', description: 'Open a box or chest on the floor where you stand, to take things out or put things in.',
    icon: svg(<><path d="M3 11h18v9H3z" /><path d="M3 11l2-6h14l2 6" /><path d="M10 11v3h4v-3" /></>) },
  { id: 'force', name: 'Force a lock', description: 'Force open a locked box or chest here with your wielded weapon. A blade pries (and may break); a blunt weapon bashes.',
    icon: svg(<><rect x="5" y="11" width="14" height="10" rx="1.5" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /><path d="M12 14l-1 2.5 2 1-1 2" /></>) },
  { id: 'untrap', name: 'Untrap', description: 'Try to disarm a trap next to you, or one on a box here.',
    icon: svg(<><path d="M3 19h18" /><path d="M5 19l2-6 2 6 2-6 2 6 2-6 2 6 2-6" /><path d="M4 4l16 16" /></>) },
  { id: 'tip', name: 'Tip', description: 'Tip a container over, emptying what is inside onto the floor.',
    icon: svg(<><path d="M4 9l9-5 4 7-9 5z" /><path d="M15 15.5v1M17.5 18v1M14 20v1" /></>) },
  { id: 'apply', name: 'Apply', description: 'Use or apply a tool or other item you are carrying. To open a box on the floor, use Loot.',
    icon: svg(<><path d="M14 4l6 6-3 3-6-6z" /><path d="M12.5 8.5L4 17l3 3 8.5-8.5" /></>) },
  { id: 'engrave', name: 'Engrave', description: 'Write on the floor with your fingers, a weapon, a wand or another item. Try Elbereth to scare monsters.',
    icon: svg(<><path d="M15 4l5 5L9 20H4v-5z" /><path d="M13 6l5 5" /></>) },
  { id: 'dip', name: 'Dip', description: 'Dip an item into a potion, or into a fountain or pool here.',
    icon: svg(<><path d="M10 3h4M10.5 3v5L6 17a3 3 0 0 0 2.7 4h6.6a3 3 0 0 0 2.7-4l-4.5-9V3" /><path d="M8 15h8" /></>) },
  { id: 'rub', name: 'Rub', description: 'Rub a lamp (something may come out!), or rub a gem on a touchstone.',
    icon: svg(<><path d="M3 14c2 0 3-2 6-2h6l3-3h3" /><path d="M5 14c0 3 3 5 7 5s7-2 7-5" /><path d="M12 12V9M10 9h4" /></>) },
  { id: 'wipe', name: 'Wipe face', description: 'Wipe your face clean of cream pie or venom.',
    icon: svg(<><path d="M4 6h12l4 4v8H8l-4-4z" /><path d="M8 10h8M8 14h6" /></>) },
  { id: 'invoke', name: 'Invoke', description: 'Invoke the special power of an artifact you are carrying.',
    icon: svg(<path d="M12 3l2 6.5L20.5 12 14 14.5 12 21l-2-6.5L3.5 12 10 9.5z" />) },
  { id: 'turn', name: 'Turn undead', description: 'Knights and Priests can call on their god to make undead flee, or destroy them.',
    icon: svg(<><path d="M12 11c-3-2-3-7 0-7s3 5 0 7z" /><path d="M12 11v10M7 13h10" /></>) },
  { id: 'monster', name: 'Monster ability', description: 'Use a special ability of the monster you are polymorphed into: breath, spitting, a gaze, spinning webs and so on.',
    icon: svg(<path d="M6 4c2.5 5 2.5 11 0 16M12 4c2.5 5 2.5 11 0 16M18 4c2.5 5 2.5 11 0 16" />) },
  { id: 'ride', name: 'Ride', description: 'Mount a saddled steed next to you, or dismount.',
    icon: svg(<><path d="M7 20v-7a5 5 0 0 1 10 0v7" /><path d="M5 20h4M15 20h4M8.5 13h.01M15.5 13h.01M8 16.5h.01M16 16.5h.01" /></>) },
  { id: 'teleport', name: 'Teleport', description: 'Teleport at will, if you have teleportitis and enough experience.',
    icon: svg(<><circle cx="12" cy="12" r="8.5" strokeDasharray="3 3" /><path d="M12 8.5v7M8.5 12h7" /></>) },
  { id: 'name', name: 'Name', description: 'Name a monster, an object, or a type of object (also what #call did).',
    icon: svg(<><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.5" /></>) },
  { id: 'adjust', name: 'Adjust letters', description: 'Move an inventory item to another letter, swapping with whatever is there.',
    icon: svg(<><path d="M4 8h14M14 4l4 4-4 4" /><path d="M20 16H6M10 12l-4 4 4 4" /></>) },
  // terrain is on the map's own toolbar (MapTools); version and quit are in the title bar's menu
  { id: 'polyself', name: 'Polymorph self', description: 'Debug mode: polymorph yourself.', wizard: true,
    icon: svg(<><path d="M4 5c5 2 11 2 16 0v6c0 5-4 9-8 9s-8-4-8-9z" /><path d="M8 10h2M14 10h2M9 15c2 1.5 4 1.5 6 0" /></>) }
]

/** a command button with its hover card */
export const CommandButton: React.FC<{ id: string; name: string; description: string; icon: React.ReactNode; on?: boolean; toggle?: boolean; small?: boolean; onClick: () => void }> =
  ({ id, name, description, icon, on, toggle, small, onClick }) => (
    <button className={`command-btn${small ? ' small' : ''}${on ? ' on' : ''}`} aria-label={name} aria-describedby={`cmd-help-${id}`}
      aria-pressed={toggle ? !!on : undefined}
      onMouseDown={e => e.preventDefault()} onClick={onClick}>
      {icon}
      <span className="command-help" id={`cmd-help-${id}`} role="tooltip">
        <strong>{name}{toggle && <span className="command-state">{on ? ' (on)' : ' (off)'}</span>}</strong>
        <span>{description}</span>
      </span>
    </button>
  )

/** a button in a group: one of the commands, or one of the extended commands */
type Slot = { cmd: CommandId } | { ext: ExtCommandId }

/** the buttons, grouped by what the player wants to do */
const GROUPS: Array<{ label: string; slots: Slot[] }> = [
  { label: 'Basics', slots: [{ cmd: 'rest' }, { cmd: 'search' }, { cmd: 'look' }, { cmd: 'pickup' }, { cmd: 'stairs' }, { cmd: 'door' }] },
  { label: 'Fight', slots: [{ cmd: 'fight' }, { cmd: 'throw' }, { cmd: 'fire' }, { cmd: 'quiver' }, { cmd: 'twoweapon' }, { ext: 'kick' }, { ext: 'monster' }] },
  { label: 'Items', slots: [{ cmd: 'eat' }, { cmd: 'quaff' }, { cmd: 'read' }, { cmd: 'zap' }, { ext: 'apply' }, { ext: 'dip' }, { ext: 'rub' },
    { ext: 'invoke' }, { ext: 'wipe' }, { ext: 'name' }, { ext: 'adjust' }] },
  { label: 'Magic & gods', slots: [{ cmd: 'cast' }, { ext: 'pray' }, { ext: 'offer' }, { ext: 'turn' }] },
  { label: 'Traps & containers', slots: [{ cmd: 'idtrap' }, { ext: 'untrap' }, { ext: 'loot' }, { ext: 'force' }, { ext: 'tip' }] },
  { label: 'Around you', slots: [{ ext: 'chat' }, { cmd: 'pay' }, { ext: 'sit' }, { ext: 'engrave' }, { ext: 'jump' }, { ext: 'ride' }, { ext: 'teleport' }] },
  { label: 'Character', slots: [{ ext: 'enhance' }, { ext: 'conduct' }, { ext: 'polyself' }] }
]

const COMMAND_BY_ID = new Map(COMMANDS.map(c => [c.id, c]))
const EXTENDED_BY_ID = new Map(EXTENDED.map(c => [c.id, c]))

export const CommandBar: React.FC<CommandBarProps> = ({ onCommand, onExtended, active, wizard }) => (
  <div className="command-bar" role="toolbar" aria-label="Commands">
    {GROUPS.map(group => (
      <div key={group.label} className="command-group" role="group" aria-label={group.label}>
        <span className="command-group-label" aria-hidden="true">{group.label}</span>
        <div className="command-group-buttons">
          {group.slots.map(slot => {
            if ('cmd' in slot) {
              const c = COMMAND_BY_ID.get(slot.cmd)
              return c && (
                <CommandButton key={c.id} id={c.id} name={c.name} description={c.description} icon={c.icon} small
                  toggle={c.toggle} on={!!active?.[c.id]} onClick={() => onCommand(c.id)} />
              )
            }
            const c = EXTENDED_BY_ID.get(slot.ext)
            return c && (!c.wizard || wizard) && (
              <CommandButton key={c.id} id={`ext-${c.id}`} name={c.name} description={c.description} icon={c.icon} small
                onClick={() => onExtended(c.id)} />
            )
          })}
        </div>
      </div>
    ))}
  </div>
)

export default CommandBar
