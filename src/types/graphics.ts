// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Graphics and Color System for WebHack
 * 
 * Based on NetHack's color.h and graphics rendering.
 */

// Color definitions matching NetHack's color system
export enum Color {
    BLACK = 0,
    RED = 1,
    GREEN = 2,
    BROWN = 3,       // Yellow on some systems
    BLUE = 4,
    MAGENTA = 5,
    CYAN = 6,
    GRAY = 7,        // Light gray
    DARK_GRAY = 8,   // Bright black
    ORANGE = 9,      // Bright red
    BRIGHT_GREEN = 10,
    YELLOW = 11,     // Bright brown/yellow
    BRIGHT_BLUE = 12,
    BRIGHT_MAGENTA = 13,
    BRIGHT_CYAN = 14,
    WHITE = 15,
    
    // Special color values
    NO_COLOR = 16,   // Use default color
    TRANSPARENT = 17 // Transparent (for backgrounds)
}

// Color mapping to CSS colors
// Terminal palette tuned for readability on a black background
export const COLOR_MAP: Record<Color, string> = {
    [Color.BLACK]: '#000000',
    [Color.RED]: '#d03030',
    [Color.GREEN]: '#30b030',
    [Color.BROWN]: '#b08030',
    [Color.BLUE]: '#4a62ff',
    [Color.MAGENTA]: '#c040c0',
    [Color.CYAN]: '#30b0b0',
    [Color.GRAY]: '#c0c0c0',
    [Color.DARK_GRAY]: '#707070',
    [Color.ORANGE]: '#ff8030',
    [Color.BRIGHT_GREEN]: '#50ff50',
    [Color.YELLOW]: '#ffff50',
    [Color.BRIGHT_BLUE]: '#7090ff',
    [Color.BRIGHT_MAGENTA]: '#ff60ff',
    [Color.BRIGHT_CYAN]: '#60ffff',
    [Color.WHITE]: '#ffffff',
    [Color.NO_COLOR]: 'inherit',
    [Color.TRANSPARENT]: 'transparent'
};

// Graphics character sets
export enum GraphicsSet {
    ASCII = 'ascii',        // Pure ASCII characters
    IBM = 'ibm',           // IBM extended ASCII
    DEC = 'dec',           // DEC line drawing
    UNICODE = 'unicode'    // Unicode box drawing
}

// ASCII symbols for dungeon features
export const ASCII_SYMBOLS = {
    // Walls
    STONE: ' ',
    VWALL: '|',
    HWALL: '-',
    TLCORN: '-',
    TRCORN: '-',
    BLCORN: '-',
    BRCORN: '-',
    CROSSWALL: '+',
    TUWALL: '-',
    TDWALL: '-',
    TLWALL: '|',
    TRWALL: '|',
    
    // Floor and space
    ROOM: '.',
    CORR: '#',
    
    // Doors
    DOOR: '+',
    SDOOR: '+',  // Secret doors look like walls until discovered
    
    // Stairs
    UPSTAIR: '<',
    DNSTAIR: '>',
    
    // Liquids
    POOL: '{',
    MOAT: '{',
    WATER: '}',
    LAVA: '}',
    
    // Features
    FOUNTAIN: '{',
    THRONE: '\\',
    SINK: '#',
    GRAVE: '|',
    ALTAR: '_',
    ICE: '.',
    CLOUD: '#',
    TREE: '#',
    IRONBARS: '#'
};

// Unicode box drawing characters for better walls
export const UNICODE_SYMBOLS = {
    // Walls (box drawing)
    STONE: ' ',
    VWALL: '│',      // Vertical line
    HWALL: '─',      // Horizontal line
    TLCORN: '┌',     // Top-left corner
    TRCORN: '┐',     // Top-right corner
    BLCORN: '└',     // Bottom-left corner
    BRCORN: '┘',     // Bottom-right corner
    CROSSWALL: '┼',  // Cross
    TUWALL: '┬',     // T pointing up
    TDWALL: '┴',     // T pointing down
    TLWALL: '├',     // T pointing left
    TRWALL: '┤',     // T pointing right
    
    // Floor and space
    ROOM: '·',       // Middle dot
    CORR: '·',
    
    // Doors
    DOOR: '▢',       // Open box
    SDOOR: '▢',
    
    // Stairs
    UPSTAIR: '◁',    // Left-pointing triangle
    DNSTAIR: '▷',    // Right-pointing triangle
    
    // Liquids
    POOL: '≈',       // Almost equal (waves)
    MOAT: '≈',
    WATER: '≋',      // Triple tilde
    LAVA: '≋',
    
    // Features
    FOUNTAIN: '⌘',   // Fountain symbol
    THRONE: '♕',     // Crown
    SINK: '▣',       // Square with fill
    GRAVE: '†',      // Cross
    ALTAR: '▬',      // Thick horizontal line
    ICE: '❄',        // Snowflake
    CLOUD: '☁',      // Cloud
    TREE: '🌳',      // Tree (emoji, might not work everywhere)
    IRONBARS: '▦'    // Square with grid
};

// Rendering context interface
export interface RenderContext {
    canvas: HTMLCanvasElement;
    context: CanvasRenderingContext2D;
    width: number;
    height: number;
    tileSize: number;
    fontFamily: string;
    fontSize: number;
    graphicsSet: GraphicsSet;
}

// Tile rendering information
export interface TileInfo {
    symbol: string;
    foreground: Color;
    background: Color;
    bold: boolean;
    italic: boolean;
    underline: boolean;
}

// Graphics utilities
export class GraphicsUtils {
    /**
     * Get the appropriate symbol for a dungeon feature
     */
    static getFeatureSymbol(feature: string, graphicsSet: GraphicsSet): string {
        const symbolSet = graphicsSet === GraphicsSet.UNICODE ? UNICODE_SYMBOLS : ASCII_SYMBOLS;
        return symbolSet[feature as keyof typeof ASCII_SYMBOLS] || '?';
    }
    
    /**
     * Convert a Color enum to a CSS color string
     */
    static colorToCSS(color: Color): string {
        return COLOR_MAP[color] || COLOR_MAP[Color.WHITE];
    }
    
    /**
     * Calculate contrasting color for text
     */
    static getContrastColor(backgroundColor: Color): Color {
        // Simple contrast calculation
        const darkColors = [Color.BLACK, Color.RED, Color.BLUE, Color.MAGENTA, Color.BROWN, Color.DARK_GRAY];
        return darkColors.includes(backgroundColor) ? Color.WHITE : Color.BLACK;
    }
    
    /**
     * Create a CSS font string
     */
    static createFontString(size: number, family: string, bold: boolean = false): string {
        const weight = bold ? 'bold' : 'normal';
        return `${weight} ${size}px ${family}`;
    }
}
