// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Display System Types for WebHack
 * 
 * Based on NetHack's display.h and related files.
 * Handles glyphs, colors, and visual representation.
 */

import { Color } from './graphics.js';

// Glyph system - unique identifier for anything that can be displayed
export type Glyph = number;

// Display priorities (what to show when multiple things occupy same location)
export enum DisplayPriority {
    BACKGROUND = 0,    // Dungeon features (walls, floors)
    OBJECTS = 1,       // Items on the ground
    TRAPS = 2,         // Known traps
    MONSTERS = 3,      // Creatures
    PLAYER = 4,        // Player character (highest priority)
    EFFECTS = 5        // Temporary effects (explosions, beams)
}

// Glyph categories and offsets (matching NetHack's system)
export enum GlyphOffset {
    // Monsters
    MONSTER = 0,                    // Base monster glyphs
    PET = 400,                      // Pet versions of monsters
    INVISIBLE = 800,                // Invisible creature indicator
    DETECT = 801,                   // Detected but not seen
    CORPSE = 802,                   // Dead monster bodies
    RIDDEN = 1202,                  // Monsters being ridden
    
    // Objects
    OBJECT = 1602,                  // Base object glyphs
    
    // Dungeon features
    CMAP = 2002,                    // Character map features (walls, doors, etc.)
    
    // Effects
    EXPLOSION = 2100,               // Explosion animations
    ZAP = 2200,                     // Zap beam effects
    SWALLOW = 2300,                 // Being swallowed animations
    WARNING = 2400,                 // Warning glyphs for nearby monsters
    STATUE = 2500,                  // Statue representations
    
    MAX_GLYPH = 3000,
    NO_GLYPH = 3001,
    // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values -- alias of INVISIBLE
    GLYPH_INVISIBLE = 800           // Invisible marker
}

// Character mapping types (dungeon features)
export enum CMAPType {
    // Walls and corridors
    STONE = 0,          // Stone wall
    VWALL = 1,          // Vertical wall
    HWALL = 2,          // Horizontal wall  
    TLCORN = 3,         // Top-left corner
    TRCORN = 4,         // Top-right corner
    BLCORN = 5,         // Bottom-left corner
    BRCORN = 6,         // Bottom-right corner
    CROSSWALL = 7,      // Cross-shaped wall
    TUWALL = 8,         // T-shaped wall pointing up
    TDWALL = 9,         // T-shaped wall pointing down
    TLWALL = 10,        // T-shaped wall pointing left
    TRWALL = 11,        // T-shaped wall pointing right
    
    // Floor and empty space
    ROOM = 12,          // Room floor
    CORR = 13,          // Corridor
    
    // Doors
    DOOR = 14,          // Open door
    SDOOR = 15,         // Secret door (appears as wall)
    
    // Stairs
    UPSTAIR = 16,       // Stairs going up
    DNSTAIR = 17,       // Stairs going down
    
    // Liquids
    POOL = 18,          // Water
    MOAT = 19,          // Moat
    WATER = 20,         // Deep water
    LAVA = 21,          // Lava
    
    // Special features
    FOUNTAIN = 22,      // Fountain
    THRONE = 23,        // Throne
    SINK = 24,          // Kitchen sink
    GRAVE = 25,         // Grave
    ALTAR = 26,         // Religious altar
    ICE = 27,           // Ice
    CLOUD = 28,         // Cloud
    TREE = 29,          // Tree
    
    // Boundaries
    IRONBARS = 30,      // Iron bars
    
    MAXPCHARS = 31      // Maximum primary characters
}

// Display rules for determining what to show at a location
export interface DisplayRule {
    inSight: boolean;           // Is location currently visible?
    hasMonster: boolean;        // Monster present?
    hasObject: boolean;         // Object present?
    hasTrap: boolean;          // Known trap present?
    remembered: Glyph;         // What player remembers seeing here
    background: CMAPType;      // Background dungeon feature
}

// Visual representation of a glyph
export interface GlyphInfo {
    glyph: Glyph;
    symbol: string;            // ASCII character to display
    color: Color;              // Text/foreground color
    css?: string;              // a 24-bit color instead (symbol sets with true color)
    backgroundColor?: Color;   // Background color (optional)
    bold?: boolean;           // Whether to display in bold
    reverse?: boolean;        // Whether to reverse video
    blink?: boolean;          // Whether to blink (rarely used)
}

// Map cell - what's displayed at a specific location
export interface MapCell {
    glyph: Glyph;
    info: GlyphInfo;
    x: number;
    y: number;
    z: number;               // Dungeon level
    lastSeen: number;        // Turn when last seen
    explored: boolean;       // Has player been here?
    lit: boolean;           // Is currently lit?
    inSight: boolean;       // Currently visible to player?
}

// Display state for the entire map
export interface MapDisplay {
    width: number;
    height: number;
    cells: MapCell[][];      // [x][y] grid of cells
    playerX: number;
    playerY: number;
    needsRedraw: boolean;    // Full redraw needed?
    dirtyRegions: Set<string>; // Regions needing update (format: "x,y")
}

// Vision system integration
export interface VisionInfo {
    canSee: boolean;         // Can physically see location
    canSense: boolean;       // Can sense via telepathy/detection
    lightLevel: number;      // 0 = dark, 1 = lit, 2 = bright
    lastSeen: number;        // Turn number when last seen
}

// Animation system for temporary effects
export interface DisplayAnimation {
    id: string;
    type: 'explosion' | 'zap' | 'beam' | 'flash';
    startTime: number;
    duration: number;
    positions: Array<{x: number, y: number}>;
    glyphs: Glyph[];
    completed: boolean;
}

// Display configuration
export interface DisplayConfig {
    useColor: boolean;       // Enable color display
    useBold: boolean;        // Enable bold text
    showPet: boolean;        // Show pet indicators
    showInvisible: boolean;  // Show invisible creature indicators
    animationSpeed: number;  // Animation speed multiplier
    fontSize: number;        // Font size for display
    tileSize: number;        // Size of display tiles
    cellWidth?: number;      // Width of a character cell (defaults to tileSize)
    cellHeight?: number;     // Height of a character cell (defaults to tileSize)
    fontFamily?: string;     // CSS font family for glyphs
    canvas?: HTMLCanvasElement; // Canvas to draw on (defaults to #game-canvas)
}

// Event types for display system
export interface DisplayEvent {
    type: 'redraw' | 'update' | 'animation' | 'scroll';
    region?: {x: number, y: number, width: number, height: number};
    animation?: DisplayAnimation;
    data?: unknown;
}

// Display manager interface
export interface IDisplayManager {
    // Core display operations
    initialize(config: DisplayConfig): void;
    shutdown(): void;
    
    // Map display
    drawMap(display: MapDisplay): void;
    updateCell(x: number, y: number, glyph: Glyph): void;
    redrawRegion(x: number, y: number, width: number, height: number): void;
    
    // Glyph system
    glyphToInfo(glyph: Glyph): GlyphInfo;
    createGlyph(category: GlyphOffset, index: number): Glyph;
    
    // Animation system
    startAnimation(animation: DisplayAnimation): void;
    updateAnimations(currentTime: number): void;
    stopAnimation(id: string): void;
    
    // Vision integration
    updateVision(x: number, y: number, vision: VisionInfo): void;
    
    // Events
    addEventListener(type: string, handler: (event: DisplayEvent) => void): void;
    removeEventListener(type: string, handler: (event: DisplayEvent) => void): void;
}
