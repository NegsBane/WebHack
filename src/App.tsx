import { useEffect, useState } from 'react'
import { GameEngine, type GameView } from '@/game/GameEngine'
import { CharacterCreationScreen } from '@/components/game/CharacterCreationScreen'
import { GameScreen } from '@/components/game/GameScreen'
import type { PlayerRole, PlayerRace, Alignment } from '@/types'
import licenseUrl from '../LICENSE.txt?url'
import noticeUrl from '../NOTICE.txt?url'
import { version } from '../package.json'
import './App.css'

type Screen = 'title' | 'create'

function App() {
  // one engine for the lifetime of the page (StrictMode-safe lazy init)
  const [engine] = useState(() => new GameEngine())
  const [view, setView] = useState<GameView>(() => engine.getView())
  const [screen, setScreen] = useState<Screen>('title')
  const [restoreFailed, setRestoreFailed] = useState(false)

  useEffect(() => engine.subscribe(setView), [engine])

  // checkpoint: save when the tab is hidden or closed, so the game can carry on later
  useEffect(() => {
    const save = () => engine.checkpoint(true)
    const onHide = () => { if (document.visibilityState === 'hidden') save() }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [engine])

  const startGame = (opts: { name: string; role?: PlayerRole; race?: PlayerRace; alignment?: Alignment; gender?: 'male' | 'female' }) => {
    setScreen('title')
    // ?mode=wizard or ?mode=explore selects debug or discovery mode (nethack -D / -X)
    const param = new URLSearchParams(window.location.search).get('mode')
    const mode = param === 'wizard' || param === 'explore' ? param : 'normal'
    engine.newGame({ ...opts, mode })
    // the legacy option: the story of the Amulet
    engine.showIntro()
  }

  if (view.phase === 'playing') {
    return <GameScreen engine={engine} view={view} />
  }

  if (view.phase === 'gameover' && view.gameOver) {
    const go = view.gameOver
    return (
      <div className="app title-screen">
        <pre className="tombstone">{go.title}</pre>
        <pre className="game-over-text">{go.lines.join('\n')}</pre>
        <HighScores scores={go.highScores} />
        <div className="title-buttons">
          <button className="primary-button" onClick={() => { engine.returnToTitle(); setScreen('create') }}>Play again</button>
          <button className="secondary-button" onClick={() => engine.returnToTitle()}>Title screen</button>
        </div>
      </div>
    )
  }

  if (screen === 'create') {
    return (
      <CharacterCreationScreen
        onCharacterCreated={(role, race, alignment, name, gender) => startGame({ name, role, race, alignment, gender })}
        onRandomCharacter={name => startGame({ name })}
        onCancel={() => setScreen('title')}
      />
    )
  }

  return (
    <div className="app title-screen">
      <pre className="logo">{LOGO}</pre>
      <p className="tagline">A web port of NetHack 3.6.7, built from the original game data.</p>
      <div className="title-buttons">
        <button className="primary-button" onClick={() => setScreen('create')} autoFocus>New game</button>
        {view.hasSavedGame && (
          <button className="secondary-button" onClick={async () => setRestoreFailed(!(await engine.restoreSavedGame()))}>
            Continue saved game
          </button>
        )}
      </div>
      {restoreFailed && <p className="error-text">The saved game could not be restored.</p>}
      <HighScores scores={engine.getHighScores()} />
      <p className="version-line">
        Version {version} · <a href="https://negsbane.github.io/WebHack/v1/">Play version 1</a>, the keyboard version
      </p>
      <footer className="app-footer">
        WebHack is a modified version of NetHack, which is copyright 1985–2023 by Stichting Mathematisch Centrum
        and M. Stephenson. You may share it freely under the{' '}
        <a href={licenseUrl} target="_blank" rel="noreferrer">NetHack General Public License</a>. There is no
        warranty. <a href={noticeUrl} target="_blank" rel="noreferrer">Notices and credits</a>
        {' · '}
        <a href="https://github.com/NegsBane/WebHack" target="_blank" rel="noreferrer">Source code</a>
      </footer>
    </div>
  )
}

function HighScores({ scores }: { scores: ReturnType<GameEngine['getHighScores']> }) {
  if (!scores.length) return null
  return (
    <table className="high-scores">
      <caption>Top scores</caption>
      <thead>
        <tr><th>No</th><th>Points</th><th>Name</th><th>Fate</th></tr>
      </thead>
      <tbody>
        {scores.slice(0, 10).map((s, i) => (
          <tr key={`${s.date}-${i}`}>
            <td>{i + 1}</td>
            <td>{s.score}</td>
            <td>{s.name}-{s.role.slice(0, 3)}-{s.race.slice(0, 3)}</td>
            <td>{s.death} on dungeon level {s.depth}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const LOGO = String.raw`
 _       __     __    __  __           __
| |     / /__  / /_  / / / /___ ______/ /__
| | /| / / _ \/ __ \/ /_/ / __ ' / ___/ //_/
| |/ |/ /  __/ /_/ / __  / /_/ / /__/ ,<
|__/|__/\___/_.___/_/ /_/\__,_/\___/_/|_|
`

export default App
