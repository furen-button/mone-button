import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../App.css'
import './battle.css'
import { BattleApp } from './BattleApp'

createRoot(document.getElementById('root')!).render(<StrictMode><BattleApp /></StrictMode>)
