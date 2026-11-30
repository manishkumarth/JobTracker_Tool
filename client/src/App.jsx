import { Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login.jsx";
import Signup from "./pages/Signup.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import AIAgent from "./pages/AIAgent.jsx";
import Applications from "./pages/Applications.jsx";
import ApplicationDetail from "./pages/ApplicationDetail.jsx";
import Companies from "./pages/Companies.jsx";
import CompanyDetail from "./pages/CompanyDetail.jsx";
import Contacts from "./pages/Contacts.jsx";
import ContactDetail from "./pages/ContactDetail.jsx";
import EmailHistory from "./pages/EmailHistory.jsx";
import EmailTemplates from "./pages/EmailTemplates.jsx";
import FollowUps from "./pages/FollowUps.jsx";
import ScheduledEmails from "./pages/ScheduledEmails.jsx";
import Interviews from "./pages/Interviews.jsx";
import CandidateProfilePage from "./pages/CandidateProfilePage.jsx";
import HRReply from "./pages/HRReply.jsx";
import AiSettings from "./pages/AiSettings.jsx";
import Admin from "./pages/Admin.jsx";
import DashboardLayout from "./layouts/DashboardLayout.jsx";
import { useAuth } from "./context/AuthContext.jsx";
import { GmailProvider } from "./context/GmailContext.jsx";
import MobileAppBanner from "./components/MobileAppBanner.jsx";

const Protected = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return <div className="h-screen flex items-center justify-center">Loading...</div>;
  return user ? children : <Navigate to="/login" replace />;
}; 

export default function App() {
  return (
    <GmailProvider>
      <MobileAppBanner />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
 
        <Route
          element={
            <Protected>
              <DashboardLayout />
            </Protected>
          }
        >
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/ai-agent" element={<AIAgent />} />
          <Route path="/applications" element={<Applications />} />
          <Route path="/applications/:id" element={<ApplicationDetail />} />
          <Route path="/companies" element={<Companies />} />
          <Route path="/companies/:id" element={<CompanyDetail />} />
          <Route path="/contacts" element={<Contacts />} />
          <Route path="/contacts/:id" element={<ContactDetail />} />
          <Route path="/emails" element={<EmailHistory />} />
          <Route path="/templates" element={<EmailTemplates />} />
          <Route path="/followups" element={<FollowUps />} />
          <Route path="/scheduled" element={<ScheduledEmails />} />
          <Route path="/interviews" element={<Interviews />} />
          <Route path="/profile" element={<CandidateProfilePage />} />
<Route path="/hr-reply" element={<HRReply />} />
          <Route path="/ai-settings" element={<AiSettings />} />
          <Route path="/admin" element={<Admin />} />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </GmailProvider>
  );
}
