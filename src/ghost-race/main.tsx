import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GhostRaceApp } from './GhostRaceApp'
import '../index.css'
import './ghost-race.css'

if (!import.meta.env.DEV) {
  throw new Error('もねち算のデータ入力ページは開発サーバ専用です')
}

createRoot(document.getElementById('ghost-race-root')!).render(
  <StrictMode>
    <GhostRaceApp />
  </StrictMode>,
)
