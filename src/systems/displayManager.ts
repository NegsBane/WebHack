// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Display Manager for WebHack
 * 
 * Converts NetHack's display.c functionality to web-based rendering.
 * Handles glyphs, map display, and visual effects.
 */

import { 
    IDisplayManager, 
    DisplayConfig, 
    MapDisplay, 
    MapCell, 
    Glyph, 
    GlyphInfo, 
    GlyphOffset,
    CMAPType,
    DisplayAnimation,
    VisionInfo,
    DisplayEvent
} from '../types/display';
import { 
    Color, 
    GraphicsSet, 
    GraphicsUtils, 
    RenderContext,
    ASCII_SYMBOLS,
    UNICODE_SYMBOLS 
} from '../types/graphics';

export class DisplayManager implements IDisplayManager {
    private config: DisplayConfig;
    private canvas: HTMLCanvasElement | null = null;
    private context: CanvasRenderingContext2D | null = null;
    private renderContext: RenderContext | null = null;
    private currentDisplay: MapDisplay | null = null;
    private animations: Map<string, DisplayAnimation> = new Map();
    private eventListeners: Map<string, Array<(event: DisplayEvent) => void>> = new Map();
    
    // Glyph to symbol mappings
    private glyphCache: Map<Glyph, GlyphInfo> = new Map();
    
    constructor() {
        this.config = {
            useColor: true,
            useBold: true,
            showPet: true,
            showInvisible: true,
            animationSpeed: 1.0,
            fontSize: 16,
            tileSize: 16
        };
    }
    
    initialize(config: DisplayConfig): void {
        this.config = { ...this.config, ...config };
        this.setupCanvas();
        this.initializeGlyphCache();
        console.log('Display Manager initialized');
    }
    
    shutdown(): void {
        this.animations.clear();
        this.eventListeners.clear();
        this.glyphCache.clear();
        this.canvas = null;
        this.context = null;
        this.renderContext = null;
        console.log('Display Manager shut down');
    }
    
    private setupCanvas(): void {
        // Find or create canvas element
        this.canvas = this.config.canvas ?? document.querySelector('#game-canvas') as HTMLCanvasElement;
        if (!this.canvas) {
            this.canvas = document.createElement('canvas');
            this.canvas.id = 'game-canvas';
            document.body.appendChild(this.canvas);
        }
        
        this.context = this.canvas.getContext('2d');
        if (!this.context) {
            throw new Error('Failed to get 2D rendering context');
        }
        
        // Set up rendering context
        this.renderContext = {
            canvas: this.canvas,
            context: this.context,
            width: this.canvas.width,
            height: this.canvas.height,
            tileSize: this.config.tileSize,
            fontFamily: this.config.fontFamily ?? 'monospace',
            fontSize: this.config.fontSize,
            graphicsSet: GraphicsSet.UNICODE
        };
        
        // Configure canvas for crisp pixel rendering
        this.context.imageSmoothingEnabled = false;
        this.context.textBaseline = 'middle';
        this.context.textAlign = 'center';
    }
    
    private initializeGlyphCache(): void {
        // Initialize basic glyph mappings
        // We'll expand this as we add more content
        
        // Player glyph
        this.glyphCache.set(0, {
            glyph: 0,
            symbol: '@',
            color: Color.WHITE,
            bold: true
        });
        
        // Basic dungeon features
        this.initializeDungeonGlyphs();
        
        console.log(`Initialized ${this.glyphCache.size} glyphs`);
    }
    
    private initializeDungeonGlyphs(): void {
        const features = [
            { type: CMAPType.STONE, symbol: ' ', color: Color.GRAY },
            { type: CMAPType.VWALL, symbol: '│', color: Color.GRAY },
            { type: CMAPType.HWALL, symbol: '─', color: Color.GRAY },
            { type: CMAPType.TLCORN, symbol: '┌', color: Color.GRAY },
            { type: CMAPType.TRCORN, symbol: '┐', color: Color.GRAY },
            { type: CMAPType.BLCORN, symbol: '└', color: Color.GRAY },
            { type: CMAPType.BRCORN, symbol: '┘', color: Color.GRAY },
            { type: CMAPType.ROOM, symbol: '.', color: Color.GRAY },
            { type: CMAPType.CORR, symbol: '#', color: Color.GRAY },
            { type: CMAPType.DOOR, symbol: '+', color: Color.BROWN },
            { type: CMAPType.UPSTAIR, symbol: '<', color: Color.WHITE },
            { type: CMAPType.DNSTAIR, symbol: '>', color: Color.WHITE },
            { type: CMAPType.FOUNTAIN, symbol: '{', color: Color.BLUE },
            { type: CMAPType.ALTAR, symbol: '_', color: Color.GRAY }
        ];
        
        features.forEach(feature => {
            const glyph = GlyphOffset.CMAP + feature.type;
            this.glyphCache.set(glyph, {
                glyph,
                symbol: feature.symbol,
                color: feature.color
            });
        });
    }
    
    drawMap(display: MapDisplay): void {
        if (!this.context || !this.renderContext) {
            console.warn('Display not initialized');
            return;
        }
        
        this.currentDisplay = display;
        
        // Clear canvas
        this.context.fillStyle = GraphicsUtils.colorToCSS(Color.BLACK);
        this.context.fillRect(0, 0, this.renderContext.width, this.renderContext.height);
        
        // Draw all visible cells
        for (let x = 0; x < display.width; x++) {
            for (let y = 0; y < display.height; y++) {
                const cell = display.cells[x][y];
                if (cell) {
                    this.drawCell(cell);
                }
            }
        }
        
        // Draw animations
        this.drawAnimations();
        
        display.needsRedraw = false;
        
        this.emitEvent({
            type: 'redraw',
            region: { x: 0, y: 0, width: display.width, height: display.height }
        });
    }
    
    updateCell(x: number, y: number, glyph: Glyph): void {
        if (!this.currentDisplay || !this.currentDisplay.cells[x] || !this.currentDisplay.cells[x][y]) {
            return;
        }
        
        const cell = this.currentDisplay.cells[x][y];
        cell.glyph = glyph;
        cell.info = this.glyphToInfo(glyph);
        
        this.drawCell(cell);
        
        this.emitEvent({
            type: 'update',
            region: { x, y, width: 1, height: 1 }
        });
    }
    
    redrawRegion(x: number, y: number, width: number, height: number): void {
        if (!this.currentDisplay) return;
        
        for (let dx = 0; dx < width; dx++) {
            for (let dy = 0; dy < height; dy++) {
                const cellX = x + dx;
                const cellY = y + dy;
                
                if (cellX >= 0 && cellX < this.currentDisplay.width &&
                    cellY >= 0 && cellY < this.currentDisplay.height) {
                    const cell = this.currentDisplay.cells[cellX][cellY];
                    if (cell) {
                        this.drawCell(cell);
                    }
                }
            }
        }
        
        this.emitEvent({
            type: 'redraw',
            region: { x, y, width, height }
        });
    }
    
    private drawCell(cell: MapCell): void {
        if (!this.context || !this.renderContext) return;
        
        const cw = this.config.cellWidth ?? this.renderContext.tileSize;
        const ch = this.config.cellHeight ?? this.renderContext.tileSize;
        const pixelX = cell.x * cw;
        const pixelY = cell.y * ch;
        
        // Draw background (always clear the cell so redraws do not smear)
        this.context.fillStyle = cell.info.backgroundColor !== undefined
            ? GraphicsUtils.colorToCSS(cell.info.backgroundColor)
            : GraphicsUtils.colorToCSS(Color.BLACK);
        this.context.fillRect(pixelX, pixelY, cw, ch);
        
        // Draw symbol
        if (cell.info.symbol) {
            this.context.fillStyle = cell.info.css ?? GraphicsUtils.colorToCSS(cell.info.color);
            this.context.font = GraphicsUtils.createFontString(
                this.renderContext.fontSize,
                this.renderContext.fontFamily,
                cell.info.bold || false
            );
            
            // Center the character in the cell
            const textX = pixelX + cw / 2;
            const textY = pixelY + ch / 2 + 1;
            
            this.context.fillText(cell.info.symbol, textX, textY);
        }
        
        // Handle special effects
        if (!cell.inSight && cell.explored) {
            // Draw explored but not visible areas darker
            this.context.fillStyle = 'rgba(0, 0, 0, 0.45)';
            this.context.fillRect(pixelX, pixelY, cw, ch);
        }
    }
    
    glyphToInfo(glyph: Glyph): GlyphInfo {
        // Check cache first
        const cached = this.glyphCache.get(glyph);
        if (cached) {
            return cached;
        }
        
        // Generate glyph info based on glyph number
        const info = this.generateGlyphInfo(glyph);
        this.glyphCache.set(glyph, info);
        return info;
    }
    
    private generateGlyphInfo(glyph: Glyph): GlyphInfo {
        // Default fallback
        let info: GlyphInfo = {
            glyph,
            symbol: '?',
            color: Color.MAGENTA,
            bold: false
        };
        
        // Determine glyph category and generate appropriate info
        if (glyph >= GlyphOffset.CMAP && glyph < GlyphOffset.EXPLOSION) {
            // Dungeon feature
            const cmapIndex = glyph - GlyphOffset.CMAP;
            info = this.generateDungeonGlyph(cmapIndex);
        } else if (glyph >= GlyphOffset.MONSTER && glyph < GlyphOffset.PET) {
            // Monster
            const monsterIndex = glyph - GlyphOffset.MONSTER;
            info = this.generateMonsterGlyph(monsterIndex);
        } else if (glyph >= GlyphOffset.OBJECT && glyph < GlyphOffset.CMAP) {
            // Object
            const objectIndex = glyph - GlyphOffset.OBJECT;
            info = this.generateObjectGlyph(objectIndex);
        }
        
        info.glyph = glyph;
        return info;
    }
    
    private generateDungeonGlyph(cmapIndex: number): GlyphInfo {
        const symbolSet = this.renderContext?.graphicsSet === GraphicsSet.UNICODE ? UNICODE_SYMBOLS : ASCII_SYMBOLS;
        
        switch (cmapIndex) {
            case CMAPType.VWALL: return { glyph: 0, symbol: symbolSet.VWALL, color: Color.GRAY };
            case CMAPType.HWALL: return { glyph: 0, symbol: symbolSet.HWALL, color: Color.GRAY };
            case CMAPType.ROOM: return { glyph: 0, symbol: symbolSet.ROOM, color: Color.GRAY };
            case CMAPType.CORR: return { glyph: 0, symbol: symbolSet.CORR, color: Color.GRAY };
            case CMAPType.DOOR: return { glyph: 0, symbol: symbolSet.DOOR, color: Color.BROWN };
            case CMAPType.UPSTAIR: return { glyph: 0, symbol: symbolSet.UPSTAIR, color: Color.WHITE };
            case CMAPType.DNSTAIR: return { glyph: 0, symbol: symbolSet.DNSTAIR, color: Color.WHITE };
            default: return { glyph: 0, symbol: symbolSet.STONE, color: Color.GRAY };
        }
    }
    
    private generateMonsterGlyph(_monsterIndex: number): GlyphInfo {
        // Placeholder - will be filled in when we integrate with monster system
        return {
            glyph: 0,
            symbol: 'M',
            color: Color.RED,
            bold: true
        };
    }
    
    private generateObjectGlyph(_objectIndex: number): GlyphInfo {
        // Placeholder - will be filled in when we integrate with object system
        return {
            glyph: 0,
            symbol: ')',
            color: Color.CYAN
        };
    }
    
    createGlyph(category: GlyphOffset, index: number): Glyph {
        return category + index;
    }
    
    startAnimation(animation: DisplayAnimation): void {
        this.animations.set(animation.id, animation);
        
        this.emitEvent({
            type: 'animation',
            animation
        });
    }
    
    updateAnimations(currentTime: number): void {
        const completedAnimations: string[] = [];
        
        this.animations.forEach((animation, id) => {
            const elapsed = currentTime - animation.startTime;
            const progress = elapsed / animation.duration;
            
            if (progress >= 1.0) {
                animation.completed = true;
                completedAnimations.push(id);
            } else {
                // Update animation frame
                this.updateAnimationFrame(animation, progress);
            }
        });
        
        // Clean up completed animations
        completedAnimations.forEach(id => {
            this.animations.delete(id);
        });
    }
    
    private updateAnimationFrame(animation: DisplayAnimation, progress: number): void {
        // Simple animation rendering - will be expanded
        if (animation.type === 'flash') {
            animation.positions.forEach(pos => {
                this.flashTile(pos.x, pos.y, progress);
            });
        }
    }
    
    private flashTile(x: number, y: number, intensity: number): void {
        if (!this.context || !this.renderContext) return;
        
        const pixelX = x * this.renderContext.tileSize;
        const pixelY = y * this.renderContext.tileSize;
        
        const alpha = Math.sin(intensity * Math.PI); // Fade in and out
        this.context.fillStyle = `rgba(255, 255, 255, ${alpha * 0.5})`;
        this.context.fillRect(pixelX, pixelY, this.renderContext.tileSize, this.renderContext.tileSize);
    }
    
    private drawAnimations(): void {
        this.animations.forEach(animation => {
            if (!animation.completed) {
                const elapsed = Date.now() - animation.startTime;
                const progress = elapsed / animation.duration;
                this.updateAnimationFrame(animation, progress);
            }
        });
    }
    
    stopAnimation(id: string): void {
        this.animations.delete(id);
    }
    
    updateVision(x: number, y: number, vision: VisionInfo): void {
        if (!this.currentDisplay || !this.currentDisplay.cells[x] || !this.currentDisplay.cells[x][y]) {
            return;
        }
        
        const cell = this.currentDisplay.cells[x][y];
        cell.inSight = vision.canSee;
        cell.lit = vision.lightLevel > 0;
        cell.lastSeen = vision.lastSeen;
        
        // Redraw the cell
        this.drawCell(cell);
    }
    
    addEventListener(type: string, handler: (event: DisplayEvent) => void): void {
        if (!this.eventListeners.has(type)) {
            this.eventListeners.set(type, []);
        }
        this.eventListeners.get(type)!.push(handler);
    }
    
    removeEventListener(type: string, handler: (event: DisplayEvent) => void): void {
        const handlers = this.eventListeners.get(type);
        if (handlers) {
            const index = handlers.indexOf(handler);
            if (index > -1) {
                handlers.splice(index, 1);
            }
        }
    }
    
    private emitEvent(event: DisplayEvent): void {
        const handlers = this.eventListeners.get(event.type);
        if (handlers) {
            handlers.forEach(handler => handler(event));
        }
    }
}

// Singleton instance
export const displayManager = new DisplayManager();
