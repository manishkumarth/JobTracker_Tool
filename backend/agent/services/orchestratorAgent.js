/**
 * Main Orchestrator Agent
 * Coordinates all specialized agents and manages the application workflow.
 */

import mongoose from "mongoose";
import { AgentSession, AgentSettings, AgentJob } from "../models.js";
import CandidateProfile from "../../models/CandidateProfile.js";
import User from "../../models/User.js";
import Application from "../../models/Application.js";
import Company from "../../models/Company.js";
import { callLLM, parseJson } from "../../utils/llmClient.js";
import jobDiscoveryAgent from "./jobDiscoveryAgent.js";
import resumeSelectionAgent from "./resumeSelectionAgent.js";
import portalCompatibilityAgent from "./portalCompatibilityAgent.js";
import applicationAssistanceAgent from "./applicationAssistanceAgent.js";

/**
 * Get or create agent settings for a user
 */
export async function getOrCreateAgentSettings(userId) {
  let settings = await AgentSettings.findOne({ owner: userId });
  if (!settings) {
    settings = await AgentSettings.create({ owner: userId });
  }
  return settings;
}

/**
 * Get candidate profile
 */
export async function getCandidateProfile(userId) {
  let profile = await CandidateProfile.findOne({ owner: userId });
  if (!profile) {
    const user = await User.findById(userId).select("name email");
    profile = await CandidateProfile.create({ owner: userId, name: user?.name || "", email: user?.email || "" });
  }
  return profile;
}

/**
 * Get user's AI providers
 */
export async function getUserProviders(userId) {
  const user = await User.findById(userId).select("aiProviders");
  return user?.aiProviders || [];
}

/**
 * Create a new agent session (when local agent connects)
 */
export async function createAgentSession({ userId, agentId, capabilities, tokenHash }) {
  // End any existing sessions for this agent
  await AgentSession.updateMany(
    { owner: userId, agentId, status: { $in: ["connecting", "ready", "running", "paused"] } },
    { status: "disconnected", disconnectReason: "New session started", disconnectedAt: new Date() }
  );

  const session = await AgentSession.create({
    owner: userId,
    agentId,
    capabilities,
    tokenHash,
    status: "connecting",
  });

  return session;
}

/**
 * Update session heartbeat
 */
export async function updateSessionHeartbeat(sessionId, currentJob = null) {
  const update = { lastHeartbeat: new Date() };
  if (currentJob) {
    update.currentJob = currentJob;
  }
  return AgentSession.findByIdAndUpdate(sessionId, update, { new: true });
}

/**
 * Update session status
 */
export async function updateSessionStatus(sessionId, status, disconnectReason = null) {
  const update = { status };
  if (status === "disconnected" || status === "stopped" || status === "error") {
    update.disconnectedAt = new Date();
    if (disconnectReason) update.disconnectReason = disconnectReason;
  }
  return AgentSession.findByIdAndUpdate(sessionId, update, { new: true });
}

/**
 * Run job discovery cycle
 */
export async function runJobDiscovery({ userId, sessionId, settings, profile, userProviders }) {
  const session = await AgentSession.findById(sessionId);
  if (!session || session.status !== "running") {
    return { success: false, error: "Session not running" };
  }

  // Update session status
  await updateSessionStatus(sessionId, "running");

  // Get discovery tasks
  const { tasks } = await jobDiscoveryAgent.discoverJobs({ userId, session, settings, profile, userProviders });

  // Store tasks in session's pendingTasks for the local agent to pick up
  if (tasks.length > 0) {
    await AgentSession.findByIdAndUpdate(sessionId, {
      $push: { pendingTasks: { $each: tasks } },
      $set: {
        currentJob: {
          type: "discovery",
          portal: "multiple",
          url: "multiple",
          progress: 0,
          step: `Queued ${tasks.length} discovery tasks`,
          startedAt: new Date(),
        },
      },
    });
  }

  await updateSessionHeartbeat(sessionId, {
    type: "discovery",
    portal: "multiple",
    url: "multiple",
    progress: 0,
    step: `Queued ${tasks.length} discovery tasks for local agent`,
    startedAt: new Date(),
  });

  return {
    success: true,
    tasks,
    message: `Generated ${tasks.length} discovery tasks for ${settings.discovery.portals.length} portals`,
  };
}

/**
 * Process jobs returned from local agent
 */
export async function processDiscoveredJobsFromAgent({ userId, sessionId, rawJobs }) {
  const settings = await getOrCreateAgentSettings(userId);
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  const results = await jobDiscoveryAgent.processDiscoveredJobs({
    userId,
    sessionId,
    rawJobs,
    settings,
    profile,
    userProviders,
  });

  return results;
}

/**
 * Run job matching for pending jobs
 */
export async function runJobMatching({ userId, sessionId }) {
  const settings = await getOrCreateAgentSettings(userId);
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  const jobs = await jobDiscoveryAgent.getJobsForReview({ userId, status: ["DISCOVERED"], limit: 50 });

  let matched = 0;
  for (const job of jobs) {
    const match = await jobDiscoveryAgent.scoreJobWithLLM(job, profile, settings, userProviders);
    if (match) {
      job.matchScore = match.score;
      job.matchDetails = {
        matchingSkills: match.matchingSkills || [],
        missingSkills: match.missingSkills || [],
        experienceMatch: match.experienceMatch,
        locationMatch: match.locationMatch,
        salaryMatch: match.salaryMatch,
      };
      job.status = match.score >= settings.discovery.minMatchScore ? "MATCHED" : "DISCOVERED";
      await job.save();

      if (job.status === "MATCHED") {
        matched += 1;
        await AgentSession.findByIdAndUpdate(sessionId, { $inc: { "stats.jobsMatched": 1 } });
      }
    }
  }

  return { processed: jobs.length, matched };
}

/**
 * Run resume selection for matched jobs
 */
export async function runResumeSelection({ userId, sessionId }) {
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  const jobs = await jobDiscoveryAgent.getJobsForReview({ userId, status: ["MATCHED"], limit: 20 });

  let selected = 0;
  for (const job of jobs) {
    const result = await resumeSelectionAgent.selectBestResume({
      userId,
      job,
      profile,
      userProviders,
      mode: profile.resumes.length > 1 ? "auto" : "single",
    });

    if (result.selected) {
      job.selectedResumeId = result.selected._id;
      job.resumeSelectionMode = "auto";
      job.resumeSelectionReason = result.reason;
      job.status = "READY_FOR_REVIEW";
      await job.save();
      selected += 1;
    } else {
      job.status = "AWAITING_APPROVAL"; // Manual selection needed
      await job.save();
    }
  }

  return { processed: jobs.length, autoSelected: selected };
}

/**
 * Check portal compatibility for jobs ready for review
 */
export async function runPortalCompatibilityCheck({ userId, sessionId }) {
  const settings = await getOrCreateAgentSettings(userId);

  const jobs = await jobDiscoveryAgent.getJobsForReview({ userId, status: ["READY_FOR_REVIEW"], limit: 10 });

  let checked = 0;
  for (const job of jobs) {
    // This would be done by the local agent visiting the application page
    // For now, use known capabilities
    const capabilities = portalCompatibilityAgent.getKnownCapabilities(job.portal);
    const profile = await getCandidateProfile(userId);
    const hasResume = !!job.selectedResumeId;

    const statusResult = portalCompatibilityAgent.determineApplicationStatus(capabilities, hasResume, false, settings);

    job.portalCapabilities = capabilities;
    job.status = statusResult.status;
    await job.save();
    checked += 1;
  }

  return { processed: jobs.length, checked };
}

/**
 * Run application submission for approved jobs
 */
export async function runApplicationSubmission({ userId, sessionId }) {
  const settings = await getOrCreateAgentSettings(userId);
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  const jobs = await AgentJob.find({
    owner: userId,
    status: "AWAITING_APPROVAL",
    requiresApproval: false, // Only auto-apply if approval not required
  })
    .sort({ matchScore: -1 })
    .limit(settings.application.maxApplicationsPerRun)
    .lean();

  let submitted = 0;
  let blocked = 0;

  for (const job of jobs) {
    // Check daily limit
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayCount = await AgentJob.countDocuments({
      owner: userId,
      status: "SUBMITTED",
      appliedAt: { $gte: todayStart },
    });

    if (todayCount >= settings.application.maxApplicationsPerDay) {
      break;
    }

    // Create application in main system
    try {
      let company = await Company.findOne({ name: job.company, owner: userId });
      if (!company) {
        company = await Company.create({ owner: userId, name: job.company });
      }

      const application = await Application.create({
        owner: userId,
        company: company._id,
        companyName: job.company,
        jobTitle: job.title,
        jobDescription: job.description,
        jobUrl: job.url,
        jobSource: job.portal.charAt(0).toUpperCase() + job.portal.slice(1),
        location: job.location,
        workMode: job.workMode,
        employmentType: job.employmentType,
        salary: job.salary,
        experienceRequired: job.experienceRequired,
        requiredSkills: job.requiredSkills,
        hrName: job.hrName,
        hrEmail: job.hrEmail,
        hrPhone: job.hrPhone,
        status: "APPLIED",
        resumeUsed: job.selectedResumeId ? (profile.resumes.find((r) => String(r._id) === String(job.selectedResumeId))?.originalName || "") : "",
        jobMatchScore: job.matchScore,
        jobMatchDetails: job.matchDetails,
        activity: [
          { type: "agent_application", message: `Applied via AI Agent from ${job.portal}`, meta: { agentJobId: job._id }, at: new Date() },
        ],
      });

      job.applicationId = application._id;
      job.status = "SUBMITTED";
      job.appliedAt = new Date();
      job.submissionConfirmation = `Application created: ${application._id}`;
      await job.save();

      await AgentSession.findByIdAndUpdate(sessionId, { $inc: { "stats.applicationsSubmitted": 1 } });
      submitted += 1;
    } catch (err) {
      console.error("Application creation failed:", err.message);
      job.status = "FAILED";
      job.errorMessage = err.message;
      await job.save();
      blocked += 1;
    }
  }

  return { processed: jobs.length, submitted, blocked };
}

/**
 * Main orchestrator cycle - runs periodically
 */
export async function runOrchestratorCycle({ userId, sessionId }) {
  const session = await AgentSession.findById(sessionId);
  if (!session || session.status !== "running") {
    return { success: false, error: "Session not running" };
  }

  const settings = await getOrCreateAgentSettings(userId);
  if (!settings.discovery.enabled) {
    return { success: false, error: "Discovery disabled in settings" };
  }

  const results = {
    discovery: null,
    matching: null,
    resumeSelection: null,
    portalCheck: null,
    application: null,
  };

  try {
    // 1. Job Discovery
    if (settings.discovery.enabled) {
      results.discovery = await runJobDiscovery({ userId, sessionId, settings, profile: await getCandidateProfile(userId), userProviders: await getUserProviders(userId) });
    }

    // 2. Job Matching (for already discovered jobs)
    results.matching = await runJobMatching({ userId, sessionId });

    // 3. Resume Selection
    results.resumeSelection = await runResumeSelection({ userId, sessionId });

    // 4. Portal Compatibility Check
    results.portalCheck = await runPortalCompatibilityCheck({ userId, sessionId });

    // 5. Application Submission (for approved jobs)
    results.application = await runApplicationSubmission({ userId, sessionId });

    return { success: true, results };
  } catch (err) {
    console.error("Orchestrator cycle error:", err.message);
    await updateSessionStatus(sessionId, "error", err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Get agent dashboard data
 */
export async function getAgentDashboardData(userId) {
  const session = await AgentSession.findOne({ owner: userId, status: { $in: ["connecting", "ready", "running", "paused"] } })
    .sort({ createdAt: -1 })
    .lean();

  const settings = await getOrCreateAgentSettings(userId);
  const profile = await getCandidateProfile(userId);

  const jobStats = await AgentJob.aggregate([
    { $match: { owner: new mongoose.Types.ObjectId(userId) } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);

  const recentJobs = await AgentJob.find({ owner: userId })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  const pendingApprovals = await AgentJob.find({
    owner: userId,
    status: "AWAITING_APPROVAL",
    requiresApproval: true,
  })
    .sort({ matchScore: -1 })
    .limit(10)
    .lean();

  return {
    session,
    settings,
    profile: {
      name: profile.name,
      email: profile.email,
      professionalTitle: profile.professionalTitle,
      experience: profile.experience,
      location: profile.location,
      skillsCount: profile.skills?.length || 0,
      resumesCount: profile.resumes?.length || 0,
    },
    jobStats: jobStats.reduce((acc, s) => ({ ...acc, [s._id]: s.count }), {}),
    recentJobs,
    pendingApprovals,
  };
}

/**
 * Approve or reject a job for application
 */
export async function approveJob({ userId, jobId, approved, rejectionReason }) {
  const job = await AgentJob.findOne({ _id: jobId, owner: userId });
  if (!job) throw new Error("Job not found");

  if (approved) {
    job.status = job.requiresApproval ? "READY_FOR_REVIEW" : "AWAITING_APPROVAL";
    job.approvedBy = userId;
    job.approvedAt = new Date();
  } else {
    job.status = "SKIPPED";
    job.rejectionReason = rejectionReason;
  }

  await job.save();
  return job;
}

/**
 * Bulk approve jobs
 */
export async function bulkApproveJobs({ userId, jobIds }) {
  const jobs = await AgentJob.find({ _id: { $in: jobIds }, owner: userId, status: "AWAITING_APPROVAL" });
  const results = { approved: 0, failed: 0 };

  for (const job of jobs) {
    try {
      job.status = job.requiresApproval ? "READY_FOR_REVIEW" : "AWAITING_APPROVAL";
      job.approvedBy = userId;
      job.approvedAt = new Date();
      await job.save();
      results.approved += 1;
    } catch (err) {
      results.failed += 1;
    }
  }

  return results;
}

/**
 * Update job status manually
 */
export async function updateJobStatus({ userId, jobId, status }) {
  const validStatuses = [
    "DISCOVERED", "MATCHED", "READY_FOR_REVIEW", "AWAITING_APPROVAL",
    "IN_PROGRESS", "SUBMITTED", "BLOCKED_RESUME_REQUIRED", "BLOCKED_VERIFICATION",
    "MANUAL_ACTION_REQUIRED", "FAILED", "DUPLICATE", "SKIPPED",
  ];

  if (!validStatuses.includes(status)) {
    throw new Error("Invalid status");
  }

  const job = await AgentJob.findOneAndUpdate(
    { _id: jobId, owner: userId },
    { $set: { status } },
    { new: true }
  );

  if (!job) throw new Error("Job not found");
  return job;
}

export default {
  createAgentSession,
  updateSessionHeartbeat,
  updateSessionStatus,
  runOrchestratorCycle,
  runJobDiscovery,
  runJobMatching,
  runResumeSelection,
  runPortalCompatibilityCheck,
  runApplicationSubmission,
  getAgentDashboardData,
  approveJob,
  bulkApproveJobs,
  updateJobStatus,
  getOrCreateAgentSettings,
  getCandidateProfile,
  getUserProviders,
};