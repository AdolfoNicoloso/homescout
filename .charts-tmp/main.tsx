import '../src/index.css'
import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { ChartsDemo } from '../src/charts/demo'
createRoot(document.getElementById('root')!).render(<StrictMode><ChartsDemo /></StrictMode>)
