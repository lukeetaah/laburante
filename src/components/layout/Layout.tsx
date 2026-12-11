import { Outlet } from 'react-router-dom'
import Header from './Header'
import Footer from './Footer'
import AuthNotifier from './AuthNotifier'
import FeatureAndProfileBanner from './FeatureAndProfileBanner'
import WelcomeModal from './WelcomeModal'
import IntentPromptModal from '@/components/profile/IntentPromptModal'
import LegalGateModal from './LegalGateModal'
import ScrollToTop from './ScrollToTop'
import HelpRibbon from './HelpRibbon'
import NachoAssistant from './NachoAssistant'

export default function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <ScrollToTop />
      <Header />
      <AuthNotifier />
      <FeatureAndProfileBanner />
      <HelpRibbon />
      <NachoAssistant />
      <WelcomeModal />
      <IntentPromptModal />
      <LegalGateModal />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  )
}
