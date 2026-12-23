// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Character Creation Screen Component
 * 
 * Provides the UI for creating a new NetHack character,
 * allowing players to select role, race, alignment, and name.
 */

import React, { useState, useEffect } from 'react'
import { PlayerRole, PlayerRace, Alignment } from '@/types'
import { ROLE_DEFINITIONS, RACE_DEFINITIONS } from '@/data/roleData'
import './CharacterCreationScreen.css'

interface CharacterCreationScreenProps {
  onCharacterCreated: (role: PlayerRole, race: PlayerRace, alignment: Alignment, name: string, gender: 'male' | 'female') => void
  onRandomCharacter: (name: string) => void
  onCancel?: () => void
}

// Helper function to get role descriptions
function getRoleDescription(role: PlayerRole): string {
  const descriptions: Record<PlayerRole, string> = {
    'Archeologist': 'Studies ancient civilizations and their artifacts.',
    'Barbarian': 'A fierce warrior from the wild lands.',
    'Caveman': 'A primitive warrior with natural instincts.',
    'Healer': 'Dedicated to the art of healing and medicine.',
    'Knight': 'A noble warrior bound by chivalry and honor.',
    'Monk': 'A martial artist seeking spiritual enlightenment.',
    'Priest': 'A divine servant wielding holy power.',
    'Ranger': 'A woodland scout and protector of nature.',
    'Rogue': 'A cunning thief skilled in stealth and trickery.',
    'Samurai': 'An honorable warrior following the way of the sword.',
    'Tourist': 'A wealthy traveler seeking adventure.',
    'Valkyrie': 'A warrior maiden chosen by the gods.',
    'Wizard': 'A scholar of the arcane arts and magic.'
  }
  return descriptions[role] || ''
}

// Helper function to get race descriptions
function getRaceDescription(race: PlayerRace): string {
  const descriptions: Record<PlayerRace, string> = {
    'Human': 'Adaptable and versatile, the most common inhabitants.',
    'Elf': 'Graceful and magical, with keen senses and longevity.',
    'Dwarf': 'Hardy mountain folk, skilled in mining and crafts.',
    'Gnome': 'Small but clever, with natural magical aptitude.',
    'Orc': 'Strong and fierce, often shunned by other races.'
  }
  return descriptions[race] || ''
}

// Helper function to get alignment descriptions
function getAlignmentDescription(alignment: Alignment): string {
  const descriptions: Record<Alignment, string> = {
    'Lawful': 'You follow rules and order, believing in justice and duty.',
    'Neutral': 'You maintain balance, neither good nor evil, law nor chaos.',
    'Chaotic': 'You value freedom and change, opposing rigid structures.'
  }
  return descriptions[alignment] || ''
}

export const CharacterCreationScreen: React.FC<CharacterCreationScreenProps> = ({
  onCharacterCreated,
  onRandomCharacter,
  onCancel
}) => {
  const [selectedRole, setSelectedRole] = useState<PlayerRole | null>(null)
  const [selectedRace, setSelectedRace] = useState<PlayerRace | null>(null)
  const [selectedAlignment, setSelectedAlignment] = useState<Alignment | null>(null)
  const [selectedGender, setSelectedGender] = useState<'male' | 'female' | null>(null)
  // role.c: Valkyries are always female
  const genderLocked = selectedRole === 'Valkyrie'
  const gender = genderLocked ? 'female' : selectedGender
  const [playerName, setPlayerName] = useState('')
  const [showNameInput, setShowNameInput] = useState(false)

  // Get valid alignments for the selected role
  const getValidAlignments = (): Alignment[] => {
    if (!selectedRole) return []
    const roleData = ROLE_DEFINITIONS[selectedRole]
    // both the role and the race must allow the alignment (role.c ok_align)
    const raceAlignments = selectedRace ? RACE_DEFINITIONS[selectedRace].allowedAlignments : roleData.allowedAlignments
    return roleData.allowedAlignments.filter(a => raceAlignments.includes(a))
  }

  // Check if race is valid for the selected role
  const isRaceValidForRole = (race: PlayerRace): boolean => {
    if (!selectedRole) return true
    const roleData = ROLE_DEFINITIONS[selectedRole]
    return roleData.allowedRaces.includes(race)
  }

  // Reset dependent selections when role changes
  useEffect(() => {
    if (!selectedRole) return
    const roleData = ROLE_DEFINITIONS[selectedRole]
    // Reset race if it's not valid for the new role
    if (selectedRace && !roleData.allowedRaces.includes(selectedRace)) {
      setSelectedRace(null)
      return
    }
    // Reset alignment if the role/race combination does not allow it
    const raceAlignments = selectedRace ? RACE_DEFINITIONS[selectedRace].allowedAlignments : roleData.allowedAlignments
    if (selectedAlignment && !(roleData.allowedAlignments.includes(selectedAlignment) && raceAlignments.includes(selectedAlignment))) {
      setSelectedAlignment(null)
    }
  }, [selectedRole, selectedRace, selectedAlignment])

  const handleRoleSelect = (role: PlayerRole) => {
    setSelectedRole(role)
  }

  const handleRaceSelect = (race: PlayerRace) => {
    if (isRaceValidForRole(race)) {
      setSelectedRace(race)
    }
  }

  const handleAlignmentSelect = (alignment: Alignment) => {
    const validAlignments = getValidAlignments()
    if (validAlignments.includes(alignment)) {
      setSelectedAlignment(alignment)
    }
  }

  const canProceed = selectedRole && selectedRace && gender && selectedAlignment

  const handleProceed = () => {
    if (canProceed) {
      setShowNameInput(true)
    }
  }

  const handleCreateCharacter = () => {
    // a blank name gets a random one, as the first screen says
    if (canProceed) {
      onCharacterCreated(selectedRole!, selectedRace!, selectedAlignment!, playerName.trim(), gender!)
    }
  }

  if (showNameInput) {
    return (
      <div className="character-creation-screen">
        <div className="character-creation-container">
          <h1>Create Your Character</h1>
          
          <div className="character-summary">
            <h2>Character Summary</h2>
            <p><strong>Role:</strong> {ROLE_DEFINITIONS[selectedRole!].name}</p>
            <p><strong>Race:</strong> {RACE_DEFINITIONS[selectedRace!].name}</p>
            <p><strong>Sex:</strong> {gender === 'female' ? 'Female' : 'Male'}</p>
            <p><strong>Alignment:</strong> {selectedAlignment}</p>
          </div>

          <div className="name-input-section">
            <h2>Choose Your Name</h2>
            <input
              type="text"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Your name (blank for a random one)"
              maxLength={20}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleCreateCharacter()
                }
              }}
            />
          </div>

          <div className="action-buttons">
            <button 
              onClick={handleCreateCharacter}
              className="primary-button"
            >
              Create Character
            </button>
            <button 
              onClick={() => setShowNameInput(false)}
              className="secondary-button"
            >
              Back to Selection
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="character-creation-screen">
      <div className="character-creation-container">
        <h1>Create Your Character</h1>

        <div className="name-input-section">
          <h2>Who are you?</h2>
          <input
            type="text"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Your name (blank for a random one)"
            maxLength={20}
            aria-label="Character name"
          />
        </div>
        
        {/* Role Selection */}
        <div className="selection-section">
          <h2>Choose Your Role</h2>
          <div className="selection-grid role-grid">
            {Object.entries(ROLE_DEFINITIONS).map(([roleKey, roleData]) => (
              <div
                key={roleKey}
                className={`selection-card ${selectedRole === roleKey ? 'selected' : ''}`}
                onClick={() => handleRoleSelect(roleKey as PlayerRole)}
              >
                <h3>{roleData.name}</h3>
                <p>{getRoleDescription(roleKey as PlayerRole)}</p>
                <div className="role-stats">
                  <small>
                    Quest: {roleData.questLocation}
                  </small>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Race Selection */}
        {selectedRole && (
          <div className="selection-section">
            <h2>Choose Your Race</h2>
            <div className="selection-grid race-grid">
              {Object.entries(RACE_DEFINITIONS).map(([raceKey, raceData]) => {
                const isValid = isRaceValidForRole(raceKey as PlayerRace)
                return (
                  <div
                    key={raceKey}
                    className={`selection-card ${selectedRace === raceKey ? 'selected' : ''} ${!isValid ? 'disabled' : ''}`}
                    onClick={() => isValid && handleRaceSelect(raceKey as PlayerRace)}
                  >
                    <h3>{raceData.name}</h3>
                    <p>{getRaceDescription(raceKey as PlayerRace)}</p>
                    <div className="race-bonuses">
                      <small>
                        Alignments: {raceData.allowedAlignments.join(', ')}
                      </small>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Sex Selection (role.c: after race, before alignment) */}
        {selectedRole && selectedRace && (
          <div className="selection-section">
            <h2>Choose Your Sex</h2>
            <div className="selection-grid gender-grid">
              {(['male', 'female'] as const).map(gnd => {
                const isValid = !genderLocked || gnd === 'female'
                const rd = ROLE_DEFINITIONS[selectedRole]
                return (
                  <div
                    key={gnd}
                    className={`selection-card ${gender === gnd ? 'selected' : ''} ${!isValid ? 'disabled' : ''}`}
                    onClick={() => isValid && setSelectedGender(gnd)}
                  >
                    <h3>{gnd === 'male' ? 'Male' : 'Female'}</h3>
                    <p>{gnd === 'male' ? rd.male : rd.female}{genderLocked ? ' (always female)' : ''}</p>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Alignment Selection */}
        {selectedRole && selectedRace && gender && (
          <div className="selection-section">
            <h2>Choose Your Alignment</h2>
            <div className="selection-grid alignment-grid">
              {getValidAlignments().map((alignment) => (
                <div
                  key={alignment}
                  className={`selection-card ${selectedAlignment === alignment ? 'selected' : ''}`}
                  onClick={() => handleAlignmentSelect(alignment)}
                >
                  <h3>{alignment}</h3>
                  <p>{getAlignmentDescription(alignment)}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="action-buttons">
          <button 
            onClick={handleProceed}
            disabled={!canProceed}
            className="primary-button"
          >
            Continue
          </button>
          <button 
            onClick={() => onRandomCharacter(playerName.trim())}
            className="secondary-button"
          >
            Random Character
          </button>
          {onCancel && (
            <button 
              onClick={onCancel}
              className="cancel-button"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
