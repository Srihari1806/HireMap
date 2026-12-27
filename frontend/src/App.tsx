import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Home from './pages/Home';
import Auth from './pages/Auth';
import DashboardLayout from './layouts/DashboardLayout';
import Settings from './pages/Settings';
import CandidateProfile from './pages/CandidateProfile';
import AISettings from './pages/AISettings';
import { useAuth } from './lib/auth';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
    const { user, isLoading } = useAuth();
    if (isLoading) return <div style={{ minHeight: '100vh', background: 'var(--color-bg)' }} />;
    return user ? <>{children}</> : <Navigate to="/auth" replace />;
}

// A landing page, sign-in, and a setup area. The daily work happens in Telegram and in your MCP-compatible AI assistant.
export default function App() {
    return (
        <Router>
            <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/auth" element={<Auth />} />
                <Route element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
                    <Route path="/settings" element={<Settings />} />
                    <Route path="/settings/profile" element={<CandidateProfile />} />
                    <Route path="/settings/ai" element={<AISettings />} />
                </Route>
                <Route path="*" element={<Navigate to="/settings" replace />} />
            </Routes>
        </Router>
    );
}
