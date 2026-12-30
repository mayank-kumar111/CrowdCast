import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ClerkProvider } from '@clerk/react'
import './styles/global.css'
import './styles/mobile-pwa.css'
import { registerOfflineWorker } from './utils/pwa.js'
import App from './App.jsx'
import ClerkApiBridge from './components/auth/ClerkApiBridge.jsx'

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

if (!clerkPublishableKey) {
  console.warn('[Clerk] VITE_CLERK_PUBLISHABLE_KEY is not configured.')
}

const app = clerkPublishableKey ? (
  <ClerkProvider publishableKey={clerkPublishableKey}>
    <ClerkApiBridge>
      <App />
    </ClerkApiBridge>
  </ClerkProvider>
) : <App />

void registerOfflineWorker({ production: import.meta.env.PROD })

createRoot(document.getElementById('root')).render(
  <StrictMode>{app}</StrictMode>,
)

