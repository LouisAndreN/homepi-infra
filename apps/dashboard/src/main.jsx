import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { installOfflineCopy } from './offline/install.js'

// v1.74.0: the offline copy wraps fetch before any screen reads from the Pi
installOfflineCopy()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)
