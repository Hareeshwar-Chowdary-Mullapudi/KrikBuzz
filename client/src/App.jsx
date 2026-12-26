import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import Layout from './components/Layout'
import HomePage from './pages/HomePage'
import MatchPage from './pages/MatchPage'
import SimMatchPage from './pages/SimMatchPage'
import ScorecardPage from './pages/ScorecardPage'
import AdminPage from './pages/AdminPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import NotFoundPage from './pages/NotFoundPage'
import { isSimId } from './data/catalogue'

/** Simulated catalogue matches have their own page; the API knows nothing of them. */
function MatchRoute({ children }) {
  const { id } = useParams()
  return isSimId(id) ? <SimMatchPage key={id} /> : children
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="matches/:id" element={<MatchRoute><MatchPage /></MatchRoute>} />
            <Route path="matches/:id/scorecard" element={<MatchRoute><ScorecardPage /></MatchRoute>} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="signup" element={<SignupPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
