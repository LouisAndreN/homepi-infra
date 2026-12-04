import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { installOfflineCopy } from './offline/install.js'
import { installDemo } from './demo/install.js'

// v1.74.0: the offline copy wraps fetch before any screen reads from the Pi
installOfflineCopy()
// v1.78.0: in demo mode every data request is answered with sample data, outermost (never the Pi, never the copy)
installDemo()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)
