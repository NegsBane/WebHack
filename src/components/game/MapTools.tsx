// SPDX-License-Identifier: NGPL

/**
 * The map's own tools, floating at the top left of the map area: What is
 * that? (formerly ;) and Terrain (formerly #terrain), each with a hover card.
 */

import React from 'react'
import { CommandButton } from './CommandBar'

interface MapToolsProps {
  onWhatIs: () => void
  onTerrain: () => void
}

const svg = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

export const MapTools: React.FC<MapToolsProps> = ({ onWhatIs, onTerrain }) => (
  <div className="map-tools" role="toolbar" aria-label="Map tools">
    <CommandButton id="map-whatis" name="What is that?" small onClick={onWhatIs}
      description="Pick a spot on the map (click it, or move the cursor and press .) to be told what is there."
      // a crosshair
      icon={svg(<><circle cx="12" cy="12" r="6.5" /><path d="M12 2.5v4.5M12 17v4.5M2.5 12H7M17 12h4.5" /><circle cx="12" cy="12" r="1" /></>)} />
    <CommandButton id="map-terrain" name="Terrain" small onClick={onTerrain}
      description="Show the level with monsters and objects hidden, to see the map underneath."
      // mountains
      icon={svg(<path d="M2 20l7-11 4 6 3-4 6 9z" />)} />
  </div>
)

export default MapTools
