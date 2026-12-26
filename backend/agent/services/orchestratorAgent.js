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
 * Process jobs returned from local agent.
 * When the optimizing session is running, immediately continue the pipeline
 * (matching → resume selection → apply queue) so "Start Agent" actually applies.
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

  const session = await AgentSession.findById(sessionId);
  if (session?.status === "running" && (results.created > 0 || results.updated > 0)) {
    const autoPipeline = { matching: null, resumeSelection: null, application: null };
    try {
      autoPipeline.matching = await runJobMatching({ userId, sessionId });
      autoPipeline.resumeSelection = await runResumeSelection({ userId, sessionId });
      autoPipeline.application = await runApplicationSubmission({ userId, sessionId });
    } catch (err) {
      console.error("Auto pipeline after discovery failed:", err.message);
      autoPipeline.error = err.message;
    }
    results.autoPipeline = autoPipeline;
  }

  return results;
}

/**
 * Run job matching for pending jobs that have not been scored yet
 */
export async function runJobMatching({ userId, sessionId }) {
  const settings = await getOrCreateAgentSettings(userId);
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  // Only unscored jobs: jobs already scored below the threshold keep their
  // matchScore so they are not sent to the LLM again on every cycle.
  const jobs = await AgentJob.find({
    owner: userId,
    status: "DISCOVERED",
    $or: [{ matchScore: null }, { matchScore: { $exists: false } }],
  })
    .sort({ createdAt: -1 })
    .limit(50);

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
      // High-scoring jobs can auto-apply when approval is not required.
      job.requiresApproval =
        !!settings.application.requiresApproval &&
        !(match.score >= settings.application.autoApplyThreshold);
      appendThought(
        job,
        "matched",
        `Match score ${match.score}% — ${job.status === "MATCHED" ? "above" : "below"} match threshold (${settings.discovery.minMatchScore}%)`
      );
      job.activity.push({
        type: "matched",
        message: `Match score ${match.score}%`,
        meta: { score: match.score, matched: job.status === "MATCHED" },
        at: new Date(),
      });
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
 * Status a job should move to after a resume has been selected.
 */
export function resolvePostSelectionStatus(job) {
  return job?.requiresApproval && !job?.approvedAt ? "AWAITING_APPROVAL" : "READY_FOR_REVIEW";
}

/**
 * Whether a job is allowed to be queued for submission.
 */
export function isJobEligibleForApplication(job) {
  return (
    !!job &&
    job.status === "READY_FOR_REVIEW" &&
    !!job.selectedResumeId &&
    (!job.requiresApproval || !!job.approvedAt)
  );
}

/**
 * Queue one "apply" task for the local browser agent and return the queued task.
 */
export async function queueApplyTask({ sessionId, job }) {
  if (!sessionId) throw new Error("No active session to queue apply task");
  const applyMethod =
    job.applyMethod === "easy_apply" || job.applyMethod === "external"
      ? job.applyMethod
      : job.hasEasyApply
      ? "easy_apply"
      : "external";
  const task = {
    type: "apply",
    portal: job.portal,
    url: job.url,
    jobId: String(job._id),
    applyMethod,
    createdAt: new Date(),
  };
  await AgentSession.findByIdAndUpdate(sessionId, { $push: { pendingTasks: task } });
  return task;
}

function appendThought(job, step, message) {
  if (!Array.isArray(job.thoughts)) job.thoughts = [];
  job.thoughts.push({ step, message, at: new Date() });
}

/**
 * Run resume selection for matched jobs
 */
export async function runResumeSelection({ userId, sessionId }) {
  const profile = await getCandidateProfile(userId);
  const userProviders = await getUserProviders(userId);

  const jobs = await jobDiscoveryAgent.getJobsForReview({ userId, status: ["MATCHED"], limit: 20 });

  const enabledResumes = (profile.resumes || []).filter((r) => !r.isDisabled);

  let selected = 0;
  for (const job of jobs) {
    const result = await resumeSelectionAgent.selectBestResume({
      userId,
      job,
      profile,
      userProviders,
      mode: enabledResumes.length > 1 ? "auto" : "single",
    });

    if (result.selected) {
      const resumeName = result.selected.originalName || result.selected.fileName || "Resume";
      job.selectedResumeId = result.selected._id;
      job.resumeSelectionMode = "auto";
      job.resumeSelectionReason = result.reason;
      job.status = resolvePostSelectionStatus(job);
      appendThought(
        job,
        "resume_selected",
        `Selected resume "${resumeName}" — ${
          job.status === "AWAITING_APPROVAL" ? "waiting for your approval" : "ready to apply"
        }`
      );
      job.activity.push({
        type: "resume_selected",
        message: `Selected resume "${resumeName}"`,
        meta: { resumeId: String(result.selected._id), nextStatus: job.status },
        at: new Date(),
      });
      await job.save();
      selected += 1;
    } else {
      const wasWaiting = job.status === "AWAITING_APPROVAL";
      job.status = "AWAITING_APPROVAL"; // Manual selection needed
      if (!wasWaiting) {
        appendThought(job, "resume_selection", "No enabled resume matched — waiting for manual resume selection");
        job.activity.push({
          type: "resume_selection",
          message: "No enabled resume matched — manual selection needed",
          at: new Date(),
        });
      }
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
  const session = await AgentSession.findById(sessionId);
  if (!session || session.status !== "running") {
    return { processed: 0, submitted: 0, queued: 0, blocked: 0, queuedTasks: [] };
  }

  const perRun = settings.application.maxApplicationsPerRun || 5;
  const perDay = settings.application.maxApplicationsPerDay || 10;

  // Jobs are eligible once a resume is selected and either approval is not
  // required or the user has approved them.
  const jobs = await AgentJob.find({
    owner: userId,
    status: "READY_FOR_REVIEW",
    selectedResumeId: { $exists: true, $ne: null },
    $or: [{ requiresApproval: false }, { approvedAt: { $exists: true, $ne: null } }],
  })
    .sort({ matchScore: -1 })
    .limit(perRun);

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  let todayCount = await AgentJob.countDocuments({
    owner: userId,
    status: "SUBMITTED",
    appliedAt: { $gte: todayStart },
  });

  let queued = 0;
  let blocked = 0;
  const queuedTasks = [];

  for (const job of jobs) {
    if (todayCount >= perDay) break;

    try {
      const task = await queueApplyTask({ sessionId, job });
      const methodLabel = task.applyMethod === "easy_apply" ? "Easy Apply" : "company website (external)";
      appendThought(job, "queued", `Queued application via ${methodLabel}`);
      job.activity.push({
        type: "application_queued",
        message: `Queued application via ${methodLabel}`,
        meta: { applyMethod: task.applyMethod },
        at: new Date(),
      });
      job.status = "IN_PROGRESS";
      await job.save();
      queuedTasks.push(task);
      queued += 1;
      todayCount += 1;
    } catch (err) {
      console.error("Failed to queue apply task:", err.message);
      job.status = "FAILED";
      job.errorMessage = err.message;
      await job.save();
      blocked += 1;
    }
  }

  return { processed: jobs.length, submitted: queued, queued, blocked, queuedTasks };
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
    // 1. Job Discovery — queue searches for the local agent
    if (settings.discovery.enabled) {
      results.discovery = await runJobDiscovery({ userId, sessionId, settings, profile: await getCandidateProfile(userId), userProviders: await getUserProviders(userId) });
    }

    // 2. Job Matching (for unscored discovered jobs)
    results.matching = await runJobMatching({ userId, sessionId });

    // 3. Resume Selection (sets READY_FOR_REVIEW or AWAITING_APPROVAL)
    results.resumeSelection = await runResumeSelection({ userId, sessionId });

    // Portal compatibility (login/CAPTCHA/OTP/redirect) is detected at runtime
    // by the local browser agent. The static portal check is intentionally not
    // run here because it would block every job before the browser even opens.

    // 4. Application Submission (queue apply tasks for ready/approved jobs)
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
      resumesCount: (profile.resumes || []).filter((r) => !r.isDisabled).length,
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
    job.approvedBy = userId;
    job.approvedAt = new Date();

    if (job.selectedResumeId) {
      const session = await AgentSession.findOne({ owner: userId, status: "running" }).sort({ createdAt: -1 });
      if (session) {
        const task = await queueApplyTask({ sessionId: session._id, job });
        const methodLabel = task.applyMethod === "easy_apply" ? "Easy Apply" : "company website (external)";
        appendThought(job, "approved", `Approved by you — application queued via ${methodLabel}`);
        job.activity.push({
          type: "approved",
          message: `Approved — queued via ${methodLabel}`,
          meta: { applyMethod: task.applyMethod },
          at: new Date(),
        });
        job.status = "IN_PROGRESS";
        await job.save();
        return job;
      }
      job.status = "READY_FOR_REVIEW";
    } else {
      job.status = "AWAITING_APPROVAL";
    }

    appendThought(
      job,
      "approved",
      job.selectedResumeId
        ? "Approved by you — ready to apply on the next cycle"
        : "Approved by you — select a resume to continue"
    );
    job.activity.push({ type: "approved", message: "Approved by user", at: new Date() });
  } else {
    job.status = "SKIPPED";
    job.rejectionReason = rejectionReason;
    job.activity.push({ type: "rejected", message: `Rejected${rejectionReason ? `: ${rejectionReason}` : ""}`, at: new Date() });
  }

  await job.save();
  return job;
}

/**
 * Bulk approve jobs
 */
export async function bulkApproveJobs({ userId, jobIds }) {
  const jobs = await AgentJob.find({
    _id: { $in: jobIds },
    owner: userId,
    status: { $in: ["AWAITING_APPROVAL", "READY_FOR_REVIEW"] },
  });
  const session = await AgentSession.findOne({ owner: userId, status: "running" }).sort({ createdAt: -1 });
  const results = { approved: 0, failed: 0, queued: 0 };

  for (const job of jobs) {
    try {
      job.approvedBy = userId;
      job.approvedAt = new Date();

      if (job.selectedResumeId && session) {
        const task = await queueApplyTask({ sessionId: session._id, job });
        const methodLabel = task.applyMethod === "easy_apply" ? "Easy Apply" : "company website (external)";
        appendThought(job, "approved", `Approved by you — application queued via ${methodLabel}`);
        job.activity.push({
          type: "approved",
          message: `Approved — queued via ${methodLabel}`,
          meta: { applyMethod: task.applyMethod },
          at: new Date(),
        });
        job.status = "IN_PROGRESS";
        results.queued += 1;
      } else {
        job.status = job.selectedResumeId ? "READY_FOR_REVIEW" : "AWAITING_APPROVAL";
        appendThought(
          job,
          "approved",
          job.selectedResumeId
            ? "Approved by you — ready to apply on the next cycle"
            : "Approved by you — select a resume to continue"
        );
        job.activity.push({ type: "approved", message: "Approved by user", at: new Date() });
      }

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
  queueApplyTask,
  resolvePostSelectionStatus,
  isJobEligibleForApplication,
  getAgentDashboardData,
  approveJob,
  bulkApproveJobs,
  updateJobStatus,
  getOrCreateAgentSettings,
  getCandidateProfile,
  getUserProviders,
};