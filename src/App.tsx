import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import { useAuthStore } from '@/stores/auth-store'
import Layout from '@/components/layout/Layout'
import Home from '@/pages/Home'
import Search from '@/pages/Search'
import ProfilePage from '@/pages/ProfilePage'
import Categories from '@/pages/Categories'
import CategoryPage from '@/pages/CategoryPage'
import Login from '@/pages/Login'
import Register from '@/pages/Register'
import ForgotPassword from '@/pages/ForgotPassword'
import ResetPassword from '@/pages/ResetPassword'
import CreateProfile from '@/pages/CreateProfile'
import Admin from '@/pages/Admin'
import Terms from '@/pages/Terms'
import Privacy from '@/pages/Privacy'
import HowItWorks from '@/pages/HowItWorks'
import OrdersDashboard from '@/pages/OrdersDashboard'
import NotFound from '@/pages/NotFound'
import Support from '@/pages/Support'
import NachoPage from '@/pages/NachoPage'
import Companies from '@/pages/Companies'
import CompanyWorkspace from '@/pages/CompanyWorkspace'
import CardConfigPage from '@/pages/CardConfigPage'
import DigitalCardPage from '@/pages/DigitalCardPage'
import { Analytics } from '@vercel/analytics/react'
import { addAppBreadcrumb } from '@/lib/sentry'
import { recordUserActivity } from '@/lib/user-activity'

function NavigationBreadcrumb() {
  const location = useLocation()

  useEffect(() => {
    addAppBreadcrumb('route_viewed')
  }, [location.pathname])

  return null
}

export default function App() {
  const initialize = useAuthStore((s) => s.initialize)
  const user = useAuthStore((s) => s.user)

  useEffect(() => {
    initialize()
  }, [initialize])

  useEffect(() => {
    if (user?.id) void recordUserActivity(user.id)
  }, [user?.id])

  return (
    <BrowserRouter>
      <NavigationBreadcrumb />
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="nacho" element={<NachoPage />} />
          <Route path="buscar" element={<Search />} />
          <Route path="empresas" element={<Companies />} />
          <Route path="empresa" element={<CompanyWorkspace />} />
          <Route path="p/:slug" element={<ProfilePage />} />
          <Route path="categorias" element={<Categories />} />
          <Route path="categorias/:slug" element={<CategoryPage />} />
          <Route path="mis-trabajos" element={<OrdersDashboard />} />
          <Route path="pedidos" element={<OrdersDashboard />} />
          <Route path="ingresar" element={<Login />} />
          <Route path="registrar" element={<Register />} />
          <Route path="recuperar-contrasena" element={<ForgotPassword />} />
          <Route path="restablecer-contrasena" element={<ResetPassword />} />
          <Route path="crear-perfil" element={<CreateProfile />} />
          <Route path="mi-tarjeta" element={<CardConfigPage />} />
          <Route path="t/:identifier" element={<DigitalCardPage />} />
          <Route path="tarjeta/:identifier" element={<DigitalCardPage />} />
          <Route path="contacto/:identifier" element={<DigitalCardPage />} />
          <Route path="soporte" element={<Support />} />
          <Route path="admin" element={<Admin />} />
          <Route path="como-funciona" element={<HowItWorks />} />
          <Route path="terminos" element={<Terms />} />
          <Route path="privacidad" element={<Privacy />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <Analytics />
    </BrowserRouter>
  )
}

