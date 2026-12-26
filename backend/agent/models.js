import mongoose from "mongoose";

// ──────────────────────────────────────────────────────────────────────────────
// Agent Session — tracks a local browser agent connection
// ──────────────────────────────────────────────────────────────────────────────
const agentSessionSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // Local agent identification (never stored permanently)
    agentId: { type: String, required: true },
    // Short-lived token for local↔cloud auth (rotated per session)
    tokenHash: { type: String, required: true },
    // Capabilities reported by the local agent
    capabilities: {
      portals: [{ type: String }], // e.g. ["naukri", "linkedin", "indeed"]
      maxConcurrentTabs: { type: Number, default: 3 },
      playwrightVersion: { type: String },
      nodeVersion: { type: String },
      os: { type: String },
    },
    // Status
    status: {
      type: String,
      enum: ["connecting", "ready", "running", "paused", "stopped", "error", "disconnected"],
      default: "connecting",
      index: true,
    },
    // Current job being processed (for live monitoring)
    currentJob: {
      type: { type: String }, // "discovery", "matching", "application", "idle"
      jobId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentJob" },
      jobTitle: { type: String },
      company: { type: String },
      portal: { type: String },
      url: { type: String },
      applyMethod: { type: String },
      progress: { type: Number, default: 0 },
      step: { type: String },
      thought: { type: String },
      startedAt: { type: Date },
      updatedAt: { type: Date },
    },

    // Pending tasks for the local agent to execute
    pendingTasks: [
      {
        type: { type: String }, // "discover", "apply", "check-capabilities"
        portal: { type: String },
        url: { type: String },
        keyword: { type: String },
        location: { type: String },
        maxResults: { type: Number, default: 20 },
        jobId: { type: mongoose.Schema.Types.ObjectId, ref: "AgentJob" },
        applyMethod: { type: String },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    // Session stats
    stats: {
      jobsDiscovered: { type: Number, default: 0 },
      jobsMatched: { type: Number, default: 0 },
      applicationsSubmitted: { type: Number, default: 0 },
      applicationsBlocked: { type: Number, default: 0 },
      errors: { type: Number, default: 0 },
    },
    // Connection metadata
    connectedAt: { type: Date, default: Date.now },
    lastHeartbeat: { type: Date, default: Date.now },
    disconnectedAt: { type: Date },
    disconnectReason: { type: String },
  },
  { timestamps: true }
);

agentSessionSchema.index({ owner: 1, status: 1 });
agentSessionSchema.index({ agentId: 1 }, { unique: true });

// ──────────────────────────────────────────────────────────────────────────────
// Agent Job — a discovered job posting
// ──────────────────────────────────────────────────────────────────────────────
const agentJobSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "AgentSession", index: true },

    // Source
    portal: { type: String, required: true, enum: ["naukri", "linkedin", "indeed", "company", "other"] },
    portalJobId: { type: String }, // portal's internal ID
    url: { type: String, required: true },

    // Job details
    title: { type: String, required: true },
    company: { type: String, default: "" },
    location: { type: String, default: "" },
    workMode: { type: String, enum: ["Remote", "Hybrid", "On-site", ""], default: "" },
    employmentType: { type: String, enum: ["Full-time", "Part-time", "Contract", "Internship", ""], default: "" },
    salary: { type: String, default: "" },
    experienceRequired: { type: String, default: "" },
    description: { type: String, default: "" },
    requiredSkills: [{ type: String }],
    postedDate: { type: Date },
    hrName: { type: String, default: "" },
    hrEmail: { type: String, default: "" },
    hrPhone: { type: String, default: "" },

    // Apply flow
    applyMethod: { type: String, enum: ["easy_apply", "external", "unknown"], default: "unknown" },
    hasEasyApply: { type: Boolean, default: false },
    hasExternalApply: { type: Boolean, default: false },
    externalApplyUrl: { type: String, default: "" },

    // Agent thinking / reasoning log for this job
    thoughts: [
      {
        step: { type: String, default: "" },
        message: { type: String, default: "" },
        at: { type: Date, default: Date.now },
      },
    ],

    // Matching
    matchScore: { type: Number, default: null },
    matchDetails: {
      matchingSkills: [{ type: String }],
      missingSkills: [{ type: String }],
      experienceMatch: { type: String, enum: ["exact", "close", "under", "over", "unknown"], default: "unknown" },
      locationMatch: { type: Boolean, default: null },
      salaryMatch: { type: Boolean, default: null },
    },

    // Resume selection
    selectedResumeId: { type: mongoose.Schema.Types.ObjectId, ref: "CandidateProfile.resumes" },
    resumeSelectionMode: { type: String, enum: ["auto", "manual"], default: "auto" },
    resumeSelectionReason: { type: String },

    // Portal compatibility
    portalCapabilities: {
      resumeUploadSupported: { type: Boolean, default: null },
      existingProfileResumeRequired: { type: Boolean, default: null },
      mandatoryResumeUnavailable: { type: Boolean, default: null },
      externalRedirect: { type: Boolean, default: false },
      unsupportedFileTypes: [{ type: String }],
      maxFileSizeMB: { type: Number },
      captchaRequired: { type: Boolean, default: null },
      otpRequired: { type: Boolean, default: null },
      loginRequired: { type: Boolean, default: null },
      manualVerificationRequired: { type: Boolean, default: null },
      unknownQuestions: [{ type: String }],
      lastCheckedAt: { type: Date },
      checkError: { type: String },
    },

    // Application workflow
    status: {
      type: String,
      enum: [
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
      ],
      default: "DISCOVERED",
      index: true,
    },
    applicationId: { type: mongoose.Schema.Types.ObjectId, ref: "Application" }, // link to existing Application if created
    appliedAt: { type: Date },
    submissionConfirmation: { type: String },
    errorMessage: { type: String },
    retryCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 2 },

    // Approval workflow
    requiresApproval: { type: Boolean, default: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    approvedAt: { type: Date },
    rejectionReason: { type: String },

    // Activity log
    activity: [
      {
        type: { type: String, required: true },
        message: { type: String, required: true },
        meta: { type: mongoose.Schema.Types.Mixed, default: {} },
        at: { type: Date, default: Date.now },
      },
    ],

    // Discovery metadata
    discoveredAt: { type: Date, default: Date.now },
    discoveredBy: { type: String, enum: ["agent", "manual", "extension"], default: "agent" },
    searchQuery: { type: String }, // what search terms found this job
  },
  { timestamps: true }
);

agentJobSchema.index({ owner: 1, portal: 1, portalJobId: 1 }, { unique: true, sparse: true });
agentJobSchema.index({ owner: 1, status: 1 });
agentJobSchema.index({ owner: 1, matchScore: -1 });
agentJobSchema.index({ owner: 1, createdAt: -1 });

// ──────────────────────────────────────────────────────────────────────────────
// Agent Settings — user preferences for the agent
// ──────────────────────────────────────────────────────────────────────────────
const agentSettingsSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },

    // Discovery settings
    discovery: {
      enabled: { type: Boolean, default: true },
      portals: [{ type: String, enum: ["naukri", "linkedin", "indeed", "company"], default: ["naukri", "linkedin", "indeed"] }],
      keywords: [{ type: String }],
      excludeKeywords: [{ type: String }],
      locations: [{ type: String }],
      remoteOnly: { type: Boolean, default: false },
      experienceMin: { type: Number, default: 0 },
      experienceMax: { type: Number, default: 20 },
      salaryMin: { type: Number, default: 0 }, // in LPA
      salaryMax: { type: Number, default: 100 },
      workModes: [{ type: String, enum: ["Remote", "Hybrid", "On-site"] }],
      employmentTypes: [{ type: String, enum: ["Full-time", "Part-time", "Contract", "Internship"] }],
      maxJobsPerRun: { type: Number, default: 50 },
      maxJobsPerPortal: { type: Number, default: 20 },
      minMatchScore: { type: Number, default: 60 },
      schedule: {
        enabled: { type: Boolean, default: false },
        cron: { type: String, default: "0 9 * * *" }, // daily at 9 AM
        timezone: { type: String, default: "Asia/Kolkata" },
      },
    },

    // Matching settings
    matching: {
      autoMatch: { type: Boolean, default: true },
      minScoreForAutoMatch: { type: Number, default: 70 },
      weightSkills: { type: Number, default: 50 },
      weightExperience: { type: Number, default: 25 },
      weightLocation: { type: Number, default: 15 },
      weightSalary: { type: Number, default: 10 },
    },

    // Resume selection
    resumeSelection: {
      mode: { type: String, enum: ["auto", "manual", "prompt"], default: "auto" },
      preferExactMatch: { type: Boolean, default: true },
      allowFallback: { type: Boolean, default: true },
    },

    // Application settings
    application: {
      requiresApproval: { type: Boolean, default: true },
      autoApplyThreshold: { type: Number, default: 85 }, // auto-apply if match score >= this
      maxApplicationsPerDay: { type: Number, default: 10 },
      maxApplicationsPerRun: { type: Number, default: 5 },
      retryFailed: { type: Boolean, default: true },
      maxRetries: { type: Number, default: 2 },
      pauseOnCaptcha: { type: Boolean, default: true },
      pauseOnOtp: { type: Boolean, default: true },
      pauseOnManualVerification: { type: Boolean, default: true },
    },

    // Portal restrictions handling
    portalRestrictions: {
      naukri: {
        resumeUploadSupported: { type: Boolean, default: true },
        existingProfileResumeRequired: { type: Boolean, default: false },
        externalRedirect: { type: Boolean, default: false },
      },
      linkedin: {
        resumeUploadSupported: { type: Boolean, default: true },
        existingProfileResumeRequired: { type: Boolean, default: false },
        externalRedirect: { type: Boolean, default: true }, // often redirects to company site
      },
      indeed: {
        resumeUploadSupported: { type: Boolean, default: true },
        existingProfileResumeRequired: { type: Boolean, default: false },
        externalRedirect: { type: Boolean, default: true },
      },
      company: {
        resumeUploadSupported: { type: Boolean, default: null }, // unknown, varies
        existingProfileResumeRequired: { type: Boolean, default: null },
        externalRedirect: { type: Boolean, default: false },
      },
    },

    // Local agent connection
    localAgent: {
      enabled: { type: Boolean, default: true },
      autoStart: { type: Boolean, default: false },
      heartbeatIntervalSec: { type: Number, default: 30 },
      commandTimeoutSec: { type: Number, default: 120 },
    },

    // Notifications
    notifications: {
      onJobDiscovered: { type: Boolean, default: false },
      onJobMatched: { type: Boolean, default: true },
      onApplicationSubmitted: { type: Boolean, default: true },
      onApplicationBlocked: { type: Boolean, default: true },
      onAgentDisconnected: { type: Boolean, default: true },
      onApprovalRequired: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

export const AgentSession = mongoose.model("AgentSession", agentSessionSchema);
export const AgentJob = mongoose.model("AgentJob", agentJobSchema);
export const AgentSettings = mongoose.model("AgentSettings", agentSettingsSchema);