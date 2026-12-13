import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { clearChunkReloadFlag } from './components/ErrorBoundary'
import { setupUpdates } from './lib/updates'

setupUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Si la app lleva un rato funcionando bien, se permite otra recarga automática en la próxima versión
setTimeout(clearChunkReloadFlag, 10_000)
