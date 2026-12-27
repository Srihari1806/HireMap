import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Home from './pages/Home';
import Auth from './pages/Auth';
import Onboarding from './pages/Onboarding';
import DashboardLayout from './layouts/DashboardLayout';
import CommandCenter from './pages/CommandCenter';
import Applications from './pages/Applications';
import ResumeStudio from './pages/ResumeStudio';
import MarketIntelligence from './pages/MarketIntelligence';
import Radar from './pages/Radar';
import ApplicationWorkspace from './pages/ApplicationWorkspace';
import CareerGPS from './pages/CareerGPS';
import CareerAgent from './pages/CareerAgent';
import CandidateProfile from './pages/CandidateProfile';
import IngestionAdmin from './pages/IngestionAdmin';
import JobHub from './pages/JobHub';
import JobDetail from './pages/JobDetail';
import JobRoadmap from './pages/JobRoadmap';
import CollegeHub from './pages/CollegeHub';
import { CollegeDetail, CompanyPortal } from './pages/Stubs';
import Community from './pages/Community';
import Progress from './pages/Progress';
import Profile from './pages/Profile';
import Resume from './pages/Resume';
import CareerMap from './pages/CareerMap';
import AutopilotStudio from './pages/AutopilotStudio';
import AISettings from './pages/AISettings';
import { useAuth } from './lib/auth';
import Chatbot from './components/Chatbot';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
    const { user, isLoading } = useAuth();
    if (isLoading) return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-bg)' }}>
            <div style={{ width: 40, height: 40, border: '3px solid var(--color-border)', borderTopColor: 'var(--color-primary)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
    );
    return user ? <>{children}</> : <Navigate to="/auth" replace />;
}

export default function App() {
    return (
        <Router>
            <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/auth" element={<Auth />} />
                <Route path="/onboarding" element={<Onboarding />} />
                <Route path="/company" element={<CompanyPortal />} />

                <Route element={
                    <ProtectedRoute>
                        <DashboardLayout />
                    </ProtectedRoute>
                }>
                    <Route path="/dashboard" element={<CommandCenter />} />
                    <Route path="/applications" element={<Applications />} />
                    <Route path="/studio" element={<ResumeStudio />} />
                    <Route path="/market" element={<MarketIntelligence />} />
                    <Route path="/agent" element={<CareerAgent />} />
                    <Route path="/jobs" element={<Radar />} />
                    <Route path="/records" element={<JobHub />} />
                    <Route path="/jobs/:id" element={<JobDetail />} />
                    <Route path="/jobs/:id/roadmap" element={<JobRoadmap />} />
                    <Route path="/colleges" element={<CollegeHub />} />
                    <Route path="/colleges/:id" element={<CollegeDetail />} />
                    <Route path="/community" element={<Community />} />
                    <Route path="/progress" element={<Progress />} />
                    <Route path="/profile" element={<Profile />} />
                    <Route path="/gps" element={<CareerGPS />} />
                    <Route path="/prepare" element={<ApplicationWorkspace />} />
                    <Route path="/candidate" element={<CandidateProfile />} />
                    <Route path="/admin/ingestion" element={<IngestionAdmin />} />
                    <Route path="/resume" element={<Resume />} />
                    <Route path="/career-map" element={<CareerMap />} />
                    <Route path="/autopilot" element={<AutopilotStudio />} />
                    <Route path="/settings/ai" element={<AISettings />} />
                </Route>
            </Routes>
            <Chatbot />
        </Router>
    );
}
