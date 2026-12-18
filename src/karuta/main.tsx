import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { KarutaApp } from './KarutaApp'
import '../index.css'
import './karuta.css'

if (!import.meta.env.DEV) {
  throw new Error('かるたの確認ページは開発サーバ専用です')
}

createRoot(document.getElementById('karuta-root')!).render(
  <StrictMode>
    <KarutaApp />
  </StrictMode>,
)
