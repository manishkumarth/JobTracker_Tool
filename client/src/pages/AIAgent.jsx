import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  getAgentDashboard,
  controlAgent,
  runAgentCycle,
  listAgentJobs,
  approveAgentJob,
  bulkApproveAgentJobs,
  updateAgentJobStatus,
  getResumeRecommendations,
  selectResumeForJob,
  getAgentSettings,
  saveAgentSettings,
  getAgentActivity,
} from "../api/agent.js";
import { formatInTimezone } from "../utils/datetime.js";
import StatusBadge from "../components/StatusBadge.jsx";

const AGENT_JOB_STATUSES = [
  "DISCOVERED",
  "MATCHED",
  "READY_FOR_REVIEW",
  "AWAITING_APPROVAL",
  "IN_PROGRESS",
  "SUBMITTED",
  "BLOCKED_RESUME_REQUIRED",
  "BLOCKED_VERIFICATION",
  "MANUAL_ACTION_REQUIRED",
  "FAILED",
  "DUPLICATE",
  "SKIPPED",
];

const STATUS_COLORS = {
  DISCOVERED: "badge-info",
  MATCHED: "badge-success",
  READY_FOR_REVIEW: "badge-warning",
  AWAITING_APPROVAL: "badge-warning",
  IN_PROGRESS: "badge-info",
  SUBMITTED: "badge-success",
  BLOCKED_RESUME_REQUIRED: "badge-danger",
  BLOCKED_VERIFICATION: "badge-danger",
  MANUAL_ACTION_REQUIRED: "badge-warning",
  FAILED: "badge-danger",
  DUPLICATE: "badge-muted",
  SKIPPED: "badge-muted",
};

const STATUS_LABELS = {
  DISCOVERED: "Discovered",
  MATCHED: "Matched",
  READY_FOR_REVIEW: "Ready for Review",
  AWAITING_APPROVAL: "Awaiting Approval",
  IN_PROGRESS: "In Progress",
  SUBMITTED: "Submitted",
  BLOCKED_RESUME_REQUIRED: "Blocked: Resume Required",
  BLOCKED_VERIFICATION: "Blocked: Verification",
  MANUAL_ACTION_REQUIRED: "Manual Action Required",
  FAILED: "Failed",
  DUPLICATE: "Duplicate",
  SKIPPED: "Skipped",
};

const LOCAL_AGENT_DOWNLOAD_URL = "/downloads/JobTrackr-Agent-Setup.exe";

const PORTAL_ICONS = {
  naukri: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
    </svg>
  ),
  linkedin: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
    </svg>
  ),
  indeed: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z" />
    </svg>
  ),
  company: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 13.65A8.38 8.38 0 0 1 16.38 20M21 13.65A8.38 8.38 0 0 0 10.7 5.45M21 13.65V10a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2H7" />
    </svg>
  ),
};

export default function AIAgent() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("overview");
  const [dashboard, setDashboard] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsPagination, setJobsPagination] = useState({ page: 1, limit: 20, total: 0, pages: 0 });
  const [jobFilters, setJobFilters] = useState({ status: "", portal: "", minScore: "", maxScore: "" });
  const [selectedJob, setSelectedJob] = useState(null);
  const [resumeRecommendations, setResumeRecommendations] = useState([]);
  const [settings, setSettings] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [activity, setActivity] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [controlLoading, setControlLoading] = useState(false);

  // Load dashboard data
  const loadDashboard = useCallback(async () => {
    try {
      const data = await getAgentDashboard();
      setDashboard(data);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load dashboard");
    }
  }, []);

  // Load jobs
  const loadJobs = useCallback(async () => {
    setJobsLoading(true);
    try {
      const data = await listAgentJobs({ ...jobFilters, page: jobsPagination.page, limit: jobsPagination.limit });
      setJobs(data.jobs);
      setJobsPagination(data.pagination);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load jobs");
    } finally {
      setJobsLoading(false);
    }
  }, [jobFilters, jobsPagination.page, jobsPagination.limit]);

  // Load settings
  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const data = await getAgentSettings();
      setSettings(data);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load settings");
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  // Load activity
  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const data = await getAgentActivity({ limit: 50 });
      setActivity(data.activities);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load activity");
    } finally {
      setActivityLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    loadJobs();
    loadSettings();
    loadActivity();
  }, [loadDashboard, loadJobs, loadSettings, loadActivity]);

  // Refresh dashboard periodically when agent is running
  useEffect(() => {
    if (dashboard?.session?.status === "running") {
      const interval = setInterval(() => {
        loadDashboard();
        loadJobs();
        loadActivity();
      }, 10000);
      return () => clearInterval(interval);
    }
  }, [dashboard?.session?.status, loadDashboard, loadJobs, loadActivity]);

  const handleControl = async (action) => {
    setControlLoading(true);
    try {
      await controlAgent(action);
      toast.success(`Agent ${action}ed`);
      loadDashboard();
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${action} agent`);
    } finally {
      setControlLoading(false);
    }
  };

  const handleRunCycle = async () => {
    try {
      const result = await runAgentCycle();
      if (result.success) {
        toast.success("Cycle completed");
        loadDashboard();
        loadJobs();
      } else {
        toast.error(result.error || "Cycle failed");
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to run cycle");
    }
  };

  const handleApproveJob = async (jobId, approved, rejectionReason) => {
    try {
      await approveAgentJob(jobId, approved, rejectionReason);
      toast.success(approved ? "Job approved" : "Job rejected");
      loadJobs();
      loadDashboard();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to update job");
    }
  };

  const handleBulkApprove = async () => {
    const selectedIds = jobs.filter((j) => j.selected).map((j) => j._id);
    if (selectedIds.length === 0) return toast.error("No jobs selected");

    try {
      const result = await bulkApproveAgentJobs(selectedIds);
      toast.success(`${result.approved} jobs approved`);
      loadJobs();
      loadDashboard();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to approve jobs");
    }
  };

  const handleViewJob = async (job) => {
    setSelectedJob(job);
    try {
      const data = await getResumeRecommendations(job._id);
      setResumeRecommendations(data.recommendations);
    } catch (err) {
      toast.error("Failed to load resume recommendations");
    }
  };

  const handleSelectResume = async (resumeId) => {
    if (!selectedJob) return;
    try {
      await selectResumeForJob(selectedJob._id, resumeId);
      toast.success("Resume selected");
      setSelectedJob(null);
      loadJobs();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to select resume");
    }
  };

  const handleSaveSettings = async () => {
    try {
      await saveAgentSettings(settings);
      toast.success("Settings saved");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save settings");
    }
  };

  const getStatusBadge = (status) => (
    <StatusBadge status={status} customClass={STATUS_COLORS[status] || "badge-info"} />
  );

  const getPortalIcon = (portal) => PORTAL_ICONS[portal] || PORTAL_ICONS.company;

  if (!dashboard) {
    return (
      <div className="space-y-6">
        <div className="skeleton h-12 rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="skeleton h-28 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const session = dashboard.session;
  const jobStats = dashboard.jobStats || {};
  const profile = dashboard.profile || {};

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">AI Agent</h1>
          <p className="page-subtitle">
            Automated job discovery, matching, and application assistance
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Agent Status Indicator */}
          {session && (
            <span
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium ${
                session.status === "running"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : session.status === "paused"
                  ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                  : session.status === "ready"
                  ? "bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300"
                  : "bg-gray-50 text-gray-700 dark:bg-gray-900 dark:text-gray-300"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  session.status === "running"
                    ? "bg-emerald-500 animate-pulse"
                    : session.status === "paused"
                    ? "bg-amber-500"
                    : "bg-gray-400"
                }`}
              />
              {session.status.charAt(0).toUpperCase() + session.status.slice(1)}
            </span>
          )}

          {/* Control Buttons */}
          {session && session.status !== "stopped" && session.status !== "disconnected" && (
            <>
              {session.status === "running" ? (
                <button
                  onClick={() => handleControl("pause")}
                  disabled={controlLoading}
                  className="btn btn-secondary btn-sm"
                >
                  Pause
                </button>
              ) : (
                <button
                  onClick={() => handleControl("resume")}
                  disabled={controlLoading}
                  className="btn btn-primary btn-sm"
                >
                  Resume
                </button>
              )}
              <button
                onClick={() => handleControl("stop")}
                disabled={controlLoading}
                className="btn btn-ghost btn-sm text-danger hover:bg-danger-light"
              >
                Stop
              </button>
            </>
          )}

          {!session && (
            <button
              onClick={() => handleControl("start")}
              disabled={controlLoading}
              className="btn btn-primary btn-sm"
            >
              Start Agent
            </button>
          )}

          <button
            onClick={handleRunCycle}
            disabled={controlLoading || !session || session.status !== "running"}
            className="btn btn-secondary btn-sm"
          >
            Run Cycle
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="card rounded-2xl overflow-hidden">
        <div className="border-b border-color">
          <nav className="flex gap-1 p-1" role="tablist">
            {[
              { id: "overview", label: "Overview", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="2" width="7" height="8" rx="1.5" />
                  <rect x="11" y="2" width="7" height="5" rx="1.5" />
                  <rect x="2" y="12" width="7" height="6" rx="1.5" />
                  <rect x="11" y="9" width="7" height="9" rx="1.5" />
                </svg>
              )},
              { id: "discovery", label: "Job Discovery", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <circle cx="10" cy="10" r="7" />
                  <path d="M10 6v4l2 2" />
                </svg>
              )},
              { id: "matching", label: "Job Matching", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M8 12l4-4 4 4M8 8l4 4 4-4" />
                </svg>
              )},
              { id: "queue", label: "Application Queue", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="2" width="14" height="16" rx="2" />
                  <path d="M7 2v4h6V2" />
                  <path d="M7 10h6M7 13h4" />
                </svg>
              )},
              { id: "resumes", label: "Resume Selection", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M6 2H4a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2V4a2 2 0 00-2-2h-2" />
                  <path d="M6 2v4h8V2M6 10h8M6 14h5" />
                </svg>
              )},
              { id: "portals", label: "Portal Restrictions", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="3" y="3" width="14" height="14" rx="2" />
                  <path d="M9 3v14M15 3v14" />
                </svg>
              )},
              { id: "monitoring", label: "Live Monitoring", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <path d="M8 21h8M12 17v4" />
                </svg>
              )},
              { id: "logs", label: "Activity Logs", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <path d="M14 2v6h6" />
                  <path d="M16 13H8" />
                  <path d="M16 17H8" />
                  <path d="M10 9H8" />
                </svg>
              )},
              { id: "settings", label: "Settings", icon: (
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                </svg>
              )},
            ].map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-all duration-200 ${
                  activeTab === tab.id
                    ? "bg-accent-light text-accent"
                    : "text-secondary hover:bg-tertiary hover:text-primary"
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="p-6">
          {/* Overview Tab */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              {/* Laptop agent installer */}
              <div className="rounded-2xl border border-color bg-tertiary/30 p-5">
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-brand-100 dark:bg-brand-900/40 flex items-center justify-center shrink-0">
                      <svg className="w-6 h-6 text-brand-600 dark:text-brand-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="4" width="18" height="12" rx="2" />
                        <path d="M2 20h20M12 16v4M8 20h8" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-primary">Install the AI Agent app on your laptop</h3>
                        <span className="badge badge-info text-[10px]">Windows installer (.exe)</span>
                      </div>
                      <p className="text-sm text-muted mt-1 leading-relaxed">
                        Download and install JobTrackr Agent like any other desktop app. It runs in the background on your computer, opens Chrome when needed, and is controlled from this page with live progress.
                      </p>
                    </div>
                  </div>
                  <a
                    href={LOCAL_AGENT_DOWNLOAD_URL}
                    download="JobTrackr-Agent-Setup.exe"
                    className="btn btn-primary btn-sm whitespace-nowrap shrink-0 self-start"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
                    </svg>
                    Download installer (.exe)
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-5">
                  {[
                    {
                      title: "Download the installer",
                      text: "Save JobTrackr-Agent-Setup.exe and run it. It installs the app for your Windows user — no ZIP files or separate tools.",
                    },
                    {
                      title: "Open JobTrackr Agent",
                      text: "Launch the app from the Start Menu or desktop shortcut. Everything the agent needs is already bundled inside.",
                    },
                    {
                      title: "Sign in once",
                      text: "Enter your JobTrackr email and password in the app. They are stored only on your computer, never on the website.",
                    },
                    {
                      title: "Click Start Agent",
                      text: "Start from the app or this page, then log in to LinkedIn in the Chrome window that opens. Watch live progress here.",
                    },
                  ].map((step, index) => (
                    <div key={step.title} className="rounded-xl bg-white/70 dark:bg-tertiary/40 border border-color p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="w-5 h-5 rounded-full bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-400 flex items-center justify-center text-[11px] font-bold shrink-0">
                          {index + 1}
                        </span>
                        <p className="text-sm font-semibold text-primary">{step.title}</p>
                      </div>
                      <p className="text-xs text-muted leading-relaxed">{step.text}</p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-1 mt-4 text-xs text-muted">
                  <p>Requires Google Chrome. The installer includes the desktop app and its runtime, installs without admin rights, and installs a Start Menu + desktop shortcut. Your JobTrackr password and browser cookies never leave your laptop.</p>
                  <p><strong className="text-secondary">Not an Android APK:</strong> job applications need a desktop Chrome session with your LinkedIn login, so the agent is a Windows desktop application rather than a phone app.</p>
                </div>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: "Jobs Discovered", value: jobStats.DISCOVERED || 0, color: "stat-gradient-1" },
                  { label: "Matched", value: jobStats.MATCHED || 0, color: "stat-gradient-2" },
                  { label: "Ready for Review", value: (jobStats.READY_FOR_REVIEW || 0) + (jobStats.AWAITING_APPROVAL || 0), color: "stat-gradient-3" },
                  { label: "Submitted", value: jobStats.SUBMITTED || 0, color: "stat-gradient-4" },
                ].map((stat) => (
                  <div key={stat.label} className={`${stat.color} rounded-2xl p-5 relative overflow-hidden`}>
                    <p className="text-3xl font-bold text-primary">{stat.value}</p>
                    <p className="text-sm text-muted mt-1">{stat.label}</p>
                  </div>
                ))}
              </div>

              {/* Session Info */}
              {session && (
                <div className="card rounded-xl p-4">
                  <h3 className="font-semibold text-primary mb-3">Agent Session</h3>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                    <div>
                      <p className="text-muted">Agent ID</p>
                      <p className="font-mono text-primary">{session.agentId?.slice(0, 12)}...</p>
                    </div>
                    <div>
                      <p className="text-muted">Connected</p>
                      <p>{formatInTimezone(session.connectedAt)}</p>
                    </div>
                    <div>
                      <p className="text-muted">Last Heartbeat</p>
                      <p>{formatInTimezone(session.lastHeartbeat)}</p>
                    </div>
                    <div>
                      <p className="text-muted">Capabilities</p>
                      <p className="truncate">
                        {session.capabilities?.portals?.join(", ") || "None"}
                      </p>
                    </div>
                  </div>
                  {session.currentJob && (
                    <div className="mt-4 p-3 rounded-xl bg-tertiary/50">
                      <p className="font-medium text-primary mb-1">Current Task: {session.currentJob.step}</p>
                      <div className="w-full bg-tertiary rounded-full h-2">
                        <div
                          className="bg-brand-500 h-2 rounded-full transition-all duration-300"
                          style={{ width: `${session.currentJob.progress || 0}%` }}
                        />
                      </div>
                      <p className="text-xs text-muted mt-1">{session.currentJob.portal} · {session.currentJob.url?.slice(0, 80)}...</p>
                    </div>
                  )}
                </div>
              )}

              {/* Quick Stats */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="card rounded-xl p-4">
                  <h3 className="font-semibold text-primary mb-3">Candidate Profile</h3>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between"><span className="text-muted">Name:</span> <span>{profile.name || "—"}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Title:</span> <span>{profile.professionalTitle || "—"}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Experience:</span> <span>{profile.experience || "—"}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Location:</span> <span>{profile.location || "—"}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Skills:</span> <span>{profile.skillsCount || 0}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Resumes:</span> <span>{profile.resumesCount || 0}</span></div>
                  </div>
                </div>

                <div className="card rounded-xl p-4">
                  <h3 className="font-semibold text-primary mb-3">Session Stats</h3>
                  <div className="space-y-2 text-sm">
                    {session && (
                      <>
                        <div className="flex justify-between"><span className="text-muted">Jobs Discovered:</span> <span>{session.stats?.jobsDiscovered || 0}</span></div>
                        <div className="flex justify-between"><span className="text-muted">Jobs Matched:</span> <span>{session.stats?.jobsMatched || 0}</span></div>
                        <div className="flex justify-between"><span className="text-muted">Applications Submitted:</span> <span>{session.stats?.applicationsSubmitted || 0}</span></div>
                        <div className="flex justify-between"><span className="text-muted">Applications Blocked:</span> <span>{session.stats?.applicationsBlocked || 0}</span></div>
                        <div className="flex justify-between"><span className="text-muted">Errors:</span> <span>{session.stats?.errors || 0}</span></div>
                      </>
                    )}
                  </div>
                </div>

                <div className="card rounded-xl p-4">
                  <h3 className="font-semibold text-primary mb-3">Pending Approvals</h3>
                  {dashboard.pendingApprovals?.length > 0 ? (
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {dashboard.pendingApprovals.slice(0, 5).map((job) => (
                        <div key={job._id} className="flex items-center justify-between p-2 rounded-lg hover:bg-tertiary">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-primary truncate">{job.title}</p>
                            <p className="text-xs text-muted truncate">{job.company} · {job.portal}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {getStatusBadge(job.status)}
                            <button
                              onClick={() => handleApproveJob(job._id, true)}
                              className="btn btn-primary btn-xs"
                            >
                              Approve
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted">No pending approvals</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Job Discovery Tab */}
          {activeTab === "discovery" && (
            <div className="space-y-4">
              <div className="card rounded-xl p-4">
                <h3 className="font-semibold text-primary mb-3">Discovery Settings</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="text-xs text-muted block mb-1">Portals</label>
                    <div className="flex flex-wrap gap-1">
                      {["naukri", "linkedin", "indeed", "company"].map((p) => (
                        <label key={p} className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings?.discovery?.portals?.includes(p)}
                            onChange={(e) => setSettings((s) => ({
                              ...s,
                              discovery: { ...s.discovery, portals: e.target.checked
                                ? [...(s.discovery?.portals || []), p]
                                : (s.discovery?.portals || []).filter((x) => x !== p)
                              }
                            }))}
                            className="checkbox"
                          />
                          <span className="text-sm capitalize">{p}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-muted block mb-1">Min Match Score</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      className="input w-full text-sm"
                      value={settings?.discovery?.minMatchScore || 60}
                      onChange={(e) => setSettings((s) => ({
                        ...s,
                        discovery: { ...s.discovery, minMatchScore: Number(e.target.value) }
                      }))}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted block mb-1">Max Jobs/Run</label>
                    <input
                      type="number"
                      min="1"
                      max="100"
                      className="input w-full text-sm"
                      value={settings?.discovery?.maxJobsPerRun || 50}
                      onChange={(e) => setSettings((s) => ({
                        ...s,
                        discovery: { ...s.discovery, maxJobsPerRun: Number(e.target.value) }
                      }))}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted block mb-1">Schedule</label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings?.discovery?.schedule?.enabled}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          discovery: { ...s.discovery, schedule: { ...s.discovery.schedule, enabled: e.target.checked } }
                        }))}
                        className="checkbox"
                      />
                      <span className="text-sm">Enabled</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="card rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold text-primary">Search Keywords</h3>
                  <button
                    onClick={handleSaveSettings}
                    disabled={settingsLoading}
                    className="btn btn-primary btn-sm"
                  >
                    {settingsLoading ? "Saving..." : "Save All Settings"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {settings?.discovery?.keywords?.map((k, i) => (
                    <span key={i} className="badge badge-info text-xs px-2 py-1 flex items-center gap-1">
                      {k}
                      <button onClick={() => setSettings((s) => ({
                        ...s,
                        discovery: { ...s.discovery, keywords: s.discovery.keywords.filter((_, idx) => idx !== i) }
                      }))} className="hover:text-danger">×</button>
                    </span>
                  ))}
                  <input
                    type="text"
                    placeholder="Add keyword and press Enter..."
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target.value.trim()) {
                        const newKeyword = e.target.value.trim();
                        setSettings((s) => ({
                          ...s,
                          discovery: { ...s.discovery, keywords: [...(s.discovery?.keywords || []), newKeyword] }
                        }));
                        e.target.value = "";
                      }
                    }}
                    className="input text-sm flex-1 min-w-[150px]"
                  />
                </div>
                <p className="text-[11px] text-muted mt-2">
                  Press Enter to add each keyword. Click <strong>Save Settings</strong> in the Settings tab to persist.
                </p>
              </div>
            </div>
          )}

          {/* Job Matching Tab */}
          {activeTab === "matching" && (
            <div className="space-y-4">
              <div className="card rounded-xl p-4">
                <h3 className="font-semibold text-primary mb-3">Matching Weights</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    { key: "weightSkills", label: "Skills %", value: settings?.matching?.weightSkills || 50 },
                    { key: "weightExperience", label: "Experience %", value: settings?.matching?.weightExperience || 25 },
                    { key: "weightLocation", label: "Location %", value: settings?.matching?.weightLocation || 15 },
                    { key: "weightSalary", label: "Salary %", value: settings?.matching?.weightSalary || 10 },
                  ].map((w) => (
                    <div key={w.key}>
                      <label className="text-xs text-muted block mb-1">{w.label}</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        className="input w-full text-sm"
                        value={w.value}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          matching: { ...s.matching, [w.key]: Number(e.target.value) }
                        }))}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted mt-2">Total should equal 100%</p>
              </div>

              <div className="card rounded-xl p-4">
                <h3 className="font-semibold text-primary mb-3">Auto-Match Threshold</h3>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings?.matching?.autoMatch}
                      onChange={(e) => setSettings((s) => ({
                        ...s,
                        matching: { ...s.matching, autoMatch: e.target.checked }
                      }))}
                      className="checkbox"
                    />
                    <span className="text-sm">Auto-match discovered jobs</span>
                  </label>
                  <div className="flex-1">
                    <label className="text-xs text-muted block mb-1">Min Score for Auto-Match</label>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      className="w-full"
                      value={settings?.matching?.minScoreForAutoMatch || 70}
                      onChange={(e) => setSettings((s) => ({
                        ...s,
                        matching: { ...s.matching, minScoreForAutoMatch: Number(e.target.value) }
                      }))}
                    />
                    <span className="text-sm text-muted">{settings?.matching?.minScoreForAutoMatch || 70}%</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Application Queue Tab */}
          {activeTab === "queue" && (
            <div className="space-y-4">
              {/* Filters */}
              <div className="card rounded-xl p-4">
                <div className="flex flex-wrap gap-4">
                  <select
                    className="input text-sm w-40"
                    value={jobFilters.status}
                    onChange={(e) => setJobFilters((f) => ({ ...f, status: e.target.value, page: 1 }))}
                  >
                    <option value="">All Statuses</option>
                    {AGENT_JOB_STATUSES.map((s) => (
                      <option key={s} value={s}>{STATUS_LABELS[s]}</option>
                    ))}
                  </select>
                  <select
                    className="input text-sm w-40"
                    value={jobFilters.portal}
                    onChange={(e) => setJobFilters((f) => ({ ...f, portal: e.target.value, page: 1 }))}
                  >
                    <option value="">All Portals</option>
                    <option value="naukri">Naukri</option>
                    <option value="linkedin">LinkedIn</option>
                    <option value="indeed">Indeed</option>
                    <option value="company">Company</option>
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      placeholder="Min Score"
                      className="input text-sm w-24"
                      value={jobFilters.minScore}
                      onChange={(e) => setJobFilters((f) => ({ ...f, minScore: e.target.value }))}
                    />
                    <input
                      type="number"
                      placeholder="Max Score"
                      className="input text-sm w-24"
                      value={jobFilters.maxScore}
                      onChange={(e) => setJobFilters((f) => ({ ...f, maxScore: e.target.value }))}
                    />
                  </div>
                  <button
                    onClick={loadJobs}
                    disabled={jobsLoading}
                    className="btn btn-secondary btn-sm"
                  >
                    {jobsLoading ? "Loading..." : "Filter"}
                  </button>
                  {jobs.length > 0 && (
                    <button
                      onClick={handleBulkApprove}
                      className="btn btn-primary btn-sm"
                    >
                      Approve Selected ({jobs.filter((j) => j.selected).length})
                    </button>
                  )}
                </div>
              </div>

              {/* Jobs Table */}
              <div className="card rounded-xl overflow-hidden">
                {jobsLoading ? (
                  <div className="p-4 space-y-3">
                    {[...Array(5)].map((_, i) => (
                      <div key={i} className="skeleton h-16 w-full rounded-xl" />
                    ))}
                  </div>
                ) : jobs.length === 0 ? (
                  <div className="p-8 text-center text-muted">No jobs found</div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b border-color text-left text-xs text-muted uppercase tracking-wider">
                            <th className="p-3 w-10"><input type="checkbox" onChange={(e) => jobs.forEach(j => j.selected = e.target.checked)} /></th>
                            <th className="p-3">Job</th>
                            <th className="p-3 hidden md:table-cell">Portal</th>
                            <th className="p-3 hidden lg:table-cell">Match</th>
                            <th className="p-3 hidden lg:table-cell">Status</th>
                            <th className="p-3 hidden xl:table-cell">Apply Via</th>
                            <th className="p-3 hidden lg:table-cell">Resume</th>
                            <th className="p-3">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {jobs.map((job) => (
                            <tr key={job._id} className="border-b border-color/50 hover:bg-tertiary/50">
                              <td className="p-3">
                                <input
                                  type="checkbox"
                                  checked={job.selected}
                                  onChange={(e) => setJobs((prev) => prev.map(j => j._id === job._id ? { ...j, selected: e.target.checked } : j))}
                                />
                              </td>
                              <td className="p-3">
                                <div>
                                  <p className="font-medium text-primary truncate max-w-xs">{job.title}</p>
                                  <p className="text-xs text-muted truncate max-w-xs">{job.company}</p>
                                </div>
                              </td>
                              <td className="p-3 hidden md:table-cell">
                                <span className="flex items-center gap-1 text-sm">
                                  {getPortalIcon(job.portal)}
                                  <span className="capitalize">{job.portal}</span>
                                </span>
                              </td>
                              <td className="p-3 hidden lg:table-cell">
                                {job.matchScore !== null ? (
                                  <span className={`font-medium ${job.matchScore >= 70 ? "text-emerald-600" : job.matchScore >= 50 ? "text-amber-600" : "text-danger"}`}>
                                    {job.matchScore}%
                                  </span>
                                ) : (
                                  <span className="text-muted">—</span>
                                )}
                              </td>
                              <td className="p-3 hidden lg:table-cell">
                                {getStatusBadge(job.status)}
                              </td>
                              <td className="p-3 hidden xl:table-cell">
                                {job.applyMethod === "easy_apply" ? (
                                  <span className="badge badge-success text-[10px] whitespace-nowrap">Easy Apply</span>
                                ) : job.applyMethod === "external" ? (
                                  <span className="badge badge-info text-[10px] whitespace-nowrap" title={job.externalApplyUrl || "Opens the company website"}>
                                    Company site
                                  </span>
                                ) : (
                                  <span className="text-muted text-xs">—</span>
                                )}
                              </td>
                              <td className="p-3 hidden lg:table-cell">
                                {job.selectedResumeId ? (
                                  <span
                                    className="text-xs text-brand-600 dark:text-brand-400 break-words"
                                    title={job.selectedResumeName || "Selected resume"}
                                  >
                                    {job.selectedResumeName || "Selected"}
                                  </span>
                                ) : (
                                  <span className="text-muted text-xs">—</span>
                                )}
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => handleViewJob(job)}
                                    className="btn btn-ghost btn-xs px-2 py-1"
                                  >
                                    View
                                  </button>
                                  {job.status === "AWAITING_APPROVAL" && (
                                    <>
                                      <button
                                        onClick={() => handleApproveJob(job._id, true)}
                                        className="btn btn-primary btn-xs px-2 py-1"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        onClick={() => handleApproveJob(job._id, false, "Not a good fit")}
                                        className="btn btn-ghost btn-xs px-2 py-1 text-danger"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination */}
                    {jobsPagination.pages > 1 && (
                      <div className="flex items-center justify-between p-4 border-t border-color">
                        <p className="text-sm text-muted">
                          Page {jobsPagination.page} of {jobsPagination.pages} ({jobsPagination.total} total)
                        </p>
                        <div className="flex gap-2">
                          <button
                            onClick={() => setJobsPagination((p) => ({ ...p, page: p.page - 1 }))}
                            disabled={jobsPagination.page === 1}
                            className="btn btn-secondary btn-sm"
                          >
                            Prev
                          </button>
                          <button
                            onClick={() => setJobsPagination((p) => ({ ...p, page: p.page + 1 }))}
                            disabled={jobsPagination.page === jobsPagination.pages}
                            className="btn btn-secondary btn-sm"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Resume Selection Tab */}
          {activeTab === "resumes" && (
            <div className="space-y-4">
              {selectedJob && resumeRecommendations.length > 0 ? (
                <div className="card rounded-xl p-4">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="font-semibold text-primary">{selectedJob.title}</h3>
                      <p className="text-sm text-muted">{selectedJob.company} · {selectedJob.portal}</p>
                    </div>
                    <button onClick={() => setSelectedJob(null)} className="btn btn-ghost btn-sm">Close</button>
                  </div>
                  <p className="text-sm text-muted mb-4">Select the most relevant resume for this job:</p>
                  <div className="space-y-2">
                    {resumeRecommendations.map((rec) => (
                      <button
                        key={rec.resumeId}
                        onClick={() => handleSelectResume(rec.resumeId)}
                        className={`w-full text-left p-4 rounded-xl border transition ${
                          rec.isTopMatch
                            ? "border-brand-500 bg-brand-50 dark:bg-brand-900/30"
                            : "border-color hover:border-brand-300"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold ${
                              rec.isTopMatch ? "bg-brand-500 text-white" : "bg-tertiary text-secondary"
                            }`}>
                              {rec.isTopMatch ? "★" : rec.recommendation?.charAt(0).toUpperCase()}
                            </span>
                            <div>
                              <p className="font-medium text-primary">{rec.fileName}</p>
                              <p className="text-xs text-muted">{rec.experience} · Score: {rec.score}%</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`badge ${rec.recommendation === "strongly_recommend" ? "badge-success" : rec.recommendation === "recommend" ? "badge-info" : rec.recommendation === "consider" ? "badge-warning" : "badge-danger"}`}>
                              {rec.recommendation?.replace("_", " ") || "—"}
                            </span>
                            <button className="btn btn-primary btn-sm">Select</button>
                          </div>
                        </div>
                        {rec.reasoning && (
                          <p className="text-xs text-muted mt-2 ml-11">{rec.reasoning}</p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="card rounded-xl p-8 text-center">
                  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted mx-auto mb-4 opacity-50">
                    <path d="M6 2H4a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2V4a2 2 0 00-2-2h-2" />
                    <path d="M6 2v4h8V2M6 10h8M6 14h5" />
                  </svg>
                  <p className="text-muted">Select a job from the Application Queue to view resume recommendations</p>
                </div>
              )}
            </div>
          )}

          {/* Portal Restrictions Tab */}
          {activeTab === "portals" && (
            <div className="space-y-4">
              {["naukri", "linkedin", "indeed", "company"].map((portal) => (
                <div key={portal} className="card rounded-xl p-4">
                  <div className="flex items-center gap-3 mb-3">
                    {getPortalIcon(portal)}
                    <h3 className="font-semibold text-primary capitalize">{portal}</h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      { key: "resumeUploadSupported", label: "Resume Upload", type: "boolean" },
                      { key: "existingProfileResumeRequired", label: "Profile Resume Required", type: "boolean" },
                      { key: "externalRedirect", label: "External Redirect", type: "boolean" },
                      { key: "captchaRequired", label: "CAPTCHA", type: "boolean" },
                      { key: "otpRequired", label: "OTP", type: "boolean" },
                      { key: "loginRequired", label: "Login Required", type: "boolean" },
                      { key: "manualVerificationRequired", label: "Manual Verification", type: "boolean" },
                    ].map((field) => (
                      <div key={field.key}>
                        <label className="text-xs text-muted block mb-1">{field.label}</label>
                        <select
                          className="input w-full text-sm"
                          value={settings?.portalRestrictions?.[portal]?.[field.key] !== undefined
                            ? String(settings.portalRestrictions[portal][field.key])
                            : ""}
                          onChange={(e) => setSettings((s) => ({
                            ...s,
                            portalRestrictions: {
                              ...s.portalRestrictions,
                              [portal]: {
                                ...s.portalRestrictions?.[portal],
                                [field.key]: e.target.value === "" ? null : e.target.value === "true",
                              },
                            },
                          }))}
                        >
                          <option value="">Auto-detect</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      </div>
                    ))}
                    <div className="lg:col-span-4">
                      <label className="text-xs text-muted block mb-1">Supported File Types</label>
                      <input
                        type="text"
                        className="input w-full text-sm"
                        placeholder="pdf, doc, docx"
                        value={settings?.portalRestrictions?.[portal]?.supportedFileTypes?.join(", ") || ""}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          portalRestrictions: {
                            ...s.portalRestrictions,
                            [portal]: {
                              ...s.portalRestrictions?.[portal],
                              supportedFileTypes: e.target.value.split(",").map((x) => x.trim()).filter(Boolean),
                            },
                          },
                        }))}
                      />
                    </div>
                    <div className="lg:col-span-4">
                      <label className="text-xs text-muted block mb-1">Max File Size (MB)</label>
                      <input
                        type="number"
                        className="input w-full text-sm"
                        min="1"
                        max="50"
                        value={settings?.portalRestrictions?.[portal]?.maxFileSizeMB || 5}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          portalRestrictions: {
                            ...s.portalRestrictions,
                            [portal]: {
                              ...s.portalRestrictions?.[portal],
                              maxFileSizeMB: Number(e.target.value),
                            },
                          },
                        }))}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live Monitoring Tab */}
          {activeTab === "monitoring" && (
            <div className="space-y-4">
              {session ? (
                <>
                  <div className="card rounded-xl p-4">
                    <h3 className="font-semibold text-primary mb-3">Live Browser Session</h3>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                      <div>
                        <p className="text-xs text-muted">Status</p>
                        <p className="font-medium capitalize">{session.status}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">Connected</p>
                        <p>{formatInTimezone(session.connectedAt)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">Last Heartbeat</p>
                        <p>{formatInTimezone(session.lastHeartbeat)}</p>
                      </div>
                    </div>
                    {session.currentJob && (
                      <div className="mt-4 p-4 rounded-xl bg-tertiary/50">
                        <h4 className="font-medium text-primary mb-2">Current Task</h4>
                        <div className="space-y-2 text-sm">
                          <div className="flex justify-between gap-4">
                            <span className="text-muted">Type:</span>
                            <span className="capitalize">{session.currentJob.type}</span>
                          </div>
                          {session.currentJob.jobTitle && (
                            <div className="flex justify-between gap-4">
                              <span className="text-muted">Job:</span>
                              <span className="text-right">
                                {session.currentJob.jobTitle}
                                {session.currentJob.company ? ` — ${session.currentJob.company}` : ""}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between gap-4"><span className="text-muted">Portal:</span> <span>{session.currentJob.portal}</span></div>
                          {session.currentJob.applyMethod && session.currentJob.applyMethod !== "unknown" && (
                            <div className="flex justify-between gap-4">
                              <span className="text-muted">Apply method:</span>
                              <span>{session.currentJob.applyMethod === "easy_apply" ? "Easy Apply" : "Company website"}</span>
                            </div>
                          )}
                          <div className="flex justify-between gap-4"><span className="text-muted">Step:</span> <span>{session.currentJob.step}</span></div>
                          <div className="flex justify-between gap-4"><span className="text-muted">Progress:</span> <span>{session.currentJob.progress}%</span></div>
                          <div className="w-full bg-tertiary rounded-full h-2">
                            <div
                              className="bg-brand-500 h-2 rounded-full transition-all duration-300"
                              style={{ width: `${session.currentJob.progress || 0}%` }}
                            />
                          </div>
                          {session.currentJob.thought && (
                            <div className="mt-3 p-3 rounded-lg bg-brand-50/70 dark:bg-brand-950/30 border border-brand-100 dark:border-brand-900">
                              <p className="text-xs text-muted mb-1">Agent is thinking</p>
                              <p className="text-primary">💭 {session.currentJob.thought}</p>
                            </div>
                          )}
                          <div className="flex justify-between gap-4"><span className="text-muted">URL:</span> <span className="truncate max-w-xs">{session.currentJob.url}</span></div>
                          <div className="flex justify-between gap-4"><span className="text-muted">Started:</span> <span>{formatInTimezone(session.currentJob.startedAt)}</span></div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="card rounded-xl p-4">
                    <h3 className="font-semibold text-primary mb-3">Session Capabilities</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                      <div><p className="text-muted">Portals</p> <p>{session.capabilities?.portals?.join(", ") || "None"}</p></div>
                      <div><p className="text-muted">Max Tabs</p> <p>{session.capabilities?.maxConcurrentTabs || 3}</p></div>
                      <div><p className="text-muted">Playwright</p> <p>{session.capabilities?.playwrightVersion || "Unknown"}</p></div>
                      <div><p className="text-muted">Node</p> <p>{session.capabilities?.nodeVersion || "Unknown"}</p></div>
                      <div className="lg:col-span-4"><p className="text-muted">OS</p> <p>{session.capabilities?.os || "Unknown"}</p></div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="card rounded-xl p-8 text-center">
                  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted mx-auto mb-4 opacity-50">
                    <rect x="2" y="3" width="20" height="14" rx="2" />
                    <path d="M8 21h8M12 17v4" />
                  </svg>
                  <p className="text-muted">No active agent session. Start the local agent to see live monitoring.</p>
                </div>
              )}
            </div>
          )}

          {/* Activity Logs Tab */}
          {activeTab === "logs" && (
            <div className="space-y-4">
              <div className="card rounded-xl p-4">
                <h3 className="font-semibold text-primary mb-3">Recent Activity</h3>
                {activityLoading ? (
                  <div className="space-y-3">
                    {[...Array(5)].map((_, i) => (
                      <div key={i} className="skeleton h-12 w-full rounded-xl" />
                    ))}
                  </div>
                ) : activity.length === 0 ? (
                  <p className="text-muted text-center py-8">No activity yet</p>
                ) : (
                  <div className="space-y-2 max-h-[600px] overflow-y-auto">
                    {activity.map((act, i) => (
                      <div key={i} className="p-3 rounded-xl hover:bg-tertiary transition-colors border border-color/50">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              <span className="font-medium text-primary truncate">{act.jobTitle}</span>
                              <span className="text-xs text-muted">{act.company}</span>
                              {getStatusBadge(act.jobStatus)}
                              <span className="badge badge-info text-[10px] capitalize">{act.portal}</span>
                            </div>
                            <p className={`text-sm ${act.type === "thinking" ? "text-brand-700 dark:text-brand-300" : "text-secondary"}`}>{act.message}</p>
                            {act.meta && Object.keys(act.meta).length > 0 && act.type !== "thinking" && (
                              <p className="text-xs text-muted mt-1 font-mono">{JSON.stringify(act.meta)}</p>
                            )}
                          </div>
                          <span className="text-xs text-muted shrink-0">{formatInTimezone(act.at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Settings Tab */}
          {activeTab === "settings" && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-primary">Agent Settings</h3>
                <button
                  onClick={handleSaveSettings}
                  disabled={settingsLoading}
                  className="btn btn-primary btn-sm"
                >
                  {settingsLoading ? "Saving..." : "Save Settings"}
                </button>
              </div>

              <div className="card rounded-xl p-4 space-y-6">
                {/* General */}
                <div>
                  <h4 className="font-medium text-primary mb-3">General</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings?.localAgent?.enabled}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          localAgent: { ...s.localAgent, enabled: e.target.checked }
                        }))}
                        className="checkbox"
                      />
                      <span className="text-sm">Enable Local Agent</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings?.localAgent?.autoStart}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          localAgent: { ...s.localAgent, autoStart: e.target.checked }
                        }))}
                        className="checkbox"
                      />
                      <span className="text-sm">Auto-start on Login</span>
                    </label>
                    <div>
                      <label className="text-xs text-muted block mb-1">Heartbeat Interval (sec)</label>
                      <input
                        type="number"
                        min="10"
                        max="300"
                        className="input w-full text-sm"
                        value={settings?.localAgent?.heartbeatIntervalSec || 30}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          localAgent: { ...s.localAgent, heartbeatIntervalSec: Number(e.target.value) }
                        }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-muted block mb-1">Command Timeout (sec)</label>
                      <input
                        type="number"
                        min="30"
                        max="600"
                        className="input w-full text-sm"
                        value={settings?.localAgent?.commandTimeoutSec || 120}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          localAgent: { ...s.localAgent, commandTimeoutSec: Number(e.target.value) }
                        }))}
                      />
                    </div>
                  </div>
                </div>

                {/* Application Settings */}
                <div>
                  <h4 className="font-medium text-primary mb-3">Application Behavior</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings?.application?.requiresApproval}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          application: { ...s.application, requiresApproval: e.target.checked }
                        }))}
                        className="checkbox"
                      />
                      <span className="text-sm">Require Approval Before Applying</span>
                    </label>
                    <div>
                      <label className="text-xs text-muted block mb-1">Auto-Apply Threshold</label>
                      <input
                        type="range"
                        min="50"
                        max="100"
                        className="w-full"
                        value={settings?.application?.autoApplyThreshold || 85}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          application: { ...s.application, autoApplyThreshold: Number(e.target.value) }
                        }))}
                      />
                      <span className="text-sm text-muted">{settings?.application?.autoApplyThreshold || 85}%</span>
                    </div>
                    <div>
                      <label className="text-xs text-muted block mb-1">Max Applications/Day</label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        className="input w-full text-sm"
                        value={settings?.application?.maxApplicationsPerDay || 10}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          application: { ...s.application, maxApplicationsPerDay: Number(e.target.value) }
                        }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-muted block mb-1">Max Applications/Run</label>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        className="input w-full text-sm"
                        value={settings?.application?.maxApplicationsPerRun || 5}
                        onChange={(e) => setSettings((s) => ({
                          ...s,
                          application: { ...s.application, maxApplicationsPerRun: Number(e.target.value) }
                        }))}
                      />
                    </div>
                  </div>
                </div>

                {/* Pause Triggers */}
                <div>
                  <h4 className="font-medium text-primary mb-3">Pause Triggers</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {[
                      { key: "pauseOnCaptcha", label: "Pause on CAPTCHA" },
                      { key: "pauseOnOtp", label: "Pause on OTP" },
                      { key: "pauseOnManualVerification", label: "Pause on Manual Verification" },
                    ].map((t) => (
                      <label key={t.key} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings?.application?.[t.key]}
                          onChange={(e) => setSettings((s) => ({
                            ...s,
                            application: { ...s.application, [t.key]: e.target.checked }
                          }))}
                          className="checkbox"
                        />
                        <span className="text-sm">{t.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Notifications */}
                <div>
                  <h4 className="font-medium text-primary mb-3">Notifications</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {[
                      { key: "onJobDiscovered", label: "Job Discovered" },
                      { key: "onJobMatched", label: "Job Matched" },
                      { key: "onApplicationSubmitted", label: "Application Submitted" },
                      { key: "onApplicationBlocked", label: "Application Blocked" },
                      { key: "onAgentDisconnected", label: "Agent Disconnected" },
                      { key: "onApprovalRequired", label: "Approval Required" },
                    ].map((n) => (
                      <label key={n.key} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings?.notifications?.[n.key]}
                          onChange={(e) => setSettings((s) => ({
                            ...s,
                            notifications: { ...s.notifications, [n.key]: e.target.checked }
                          }))}
                          className="checkbox"
                        />
                        <span className="text-sm">{n.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
