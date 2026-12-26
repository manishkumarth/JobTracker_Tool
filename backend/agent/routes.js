import express from "express";
import crypto from "crypto";
import authMiddleware from "../middleware/auth.js";
import { requireFeature } from "../middleware/featureGuard.js";
import { AgentSession, AgentJob, AgentSettings } from "./models.js";
import orchestrator from "./services/orchestratorAgent.js";
import jobDiscoveryAgent from "./services/jobDiscoveryAgent.js";
import resumeSelectionAgent from "./services/resumeSelectionAgent.js";
import portalCompatibilityAgent from "./services/portalCompatibilityAgent.js";
import applicationAssistanceAgent from "./services/applicationAssistanceAgent.js";
import { callLLM, parseJson } from "../utils/llmClient.js";

const router = express.Router();
router.use(authMiddleware);

// ──────────────────────────────────────────────────────────────────────────────
// Agent Session Management (for local browser agent)
// ──────────────────────────────────────────────────────────────────────────────

// POST /api/agent/session/start — Local agent registers itself
router.post("/session/start", async (req, res) => {
  try {
    const { agentId, capabilities } = req.body;
    if (!agentId) return res.status(400).json({ message: "agentId is required" });

    // Generate short-lived token for this session
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

    const session = await orchestrator.createAgentSession({
      userId: req.userId,
      agentId,
      capabilities: capabilities || {},
      tokenHash,
    });

    res.json({
      sessionId: session._id,
      token, // Only returned once - local agent must store it
      heartbeatInterval: 30000,
      commandTimeout: 120000,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/heartbeat — Local agent sends heartbeat
router.post("/session/heartbeat", async (req, res) => {
  try {
    const { sessionId, currentJob } = req.body;
    if (!sessionId) return res.status(400).json({ message: "sessionId is required" });

    const session = await orchestrator.updateSessionHeartbeat(sessionId, currentJob);
    if (!session) return res.status(404).json({ message: "Session not found" });

    // Return pending tasks for the local agent to execute
    const pendingTasks = session.pendingTasks || [];

    // Clear pending tasks after returning them
    if (pendingTasks.length > 0) {
      await AgentSession.findByIdAndUpdate(sessionId, { $set: { pendingTasks: [] } });
    }

    // Check if session should be stopped/paused
    const settings = await AgentSettings.findOne({ owner: req.userId });
    const shouldStop = session.status === "stopped" || (settings?.localAgent?.enabled === false);

    res.json({
      sessionId: session._id,
      status: session.status,
      shouldStop,
      shouldPause: session.status === "paused",
      pendingTasks,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/agent/session/status — Local agent updates its session status
router.patch("/session/status", async (req, res) => {
  try {
    const { sessionId, status } = req.body;
    if (!sessionId || !status) {
      return res.status(400).json({ message: "sessionId and status required" });
    }
    const validStatuses = ["connecting", "ready", "running", "paused", "stopped", "error", "disconnected"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }
    const session = await AgentSession.findOneAndUpdate(
      { _id: sessionId, owner: req.userId },
      { $set: { status } },
      { new: true }
    );
    if (!session) return res.status(404).json({ message: "Session not found" });
    res.json({ success: true, status: session.status });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/end — Local agent disconnects
router.post("/session/end", async (req, res) => {
  try {
    const { sessionId, reason } = req.body;
    if (!sessionId) return res.status(400).json({ message: "sessionId is required" });

    await orchestrator.updateSessionStatus(sessionId, "disconnected", reason || "Agent disconnected");
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/report-jobs — Local agent reports discovered jobs
router.post("/session/report-jobs", async (req, res) => {
  try {
    const { sessionId, jobs } = req.body;
    if (!sessionId || !Array.isArray(jobs)) {
      return res.status(400).json({ message: "sessionId and jobs array required" });
    }

    const results = await orchestrator.processDiscoveredJobsFromAgent({
      userId: req.userId,
      sessionId,
      rawJobs: jobs,
    });

    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/report-capabilities — Local agent reports portal capabilities
router.post("/session/report-capabilities", async (req, res) => {
  try {
    const { jobId, capabilities } = req.body;
    if (!jobId || !capabilities) {
      return res.status(400).json({ message: "jobId and capabilities required" });
    }

    await portalCompatibilityAgent.updateJobCapabilities(jobId, capabilities);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/report-application-result — Local agent reports application result
router.post("/session/report-application-result", async (req, res) => {
  try {
    const { jobId, status, confirmation, error, thoughts, applyMethod, applyUrl } = req.body;
    if (!jobId || !status) {
      return res.status(400).json({ message: "jobId and status required" });
    }

    const job = await AgentJob.findOne({ _id: jobId, owner: req.userId });
    if (!job) return res.status(404).json({ message: "Job not found" });

    const validStatuses = [
      "DISCOVERED", "MATCHED", "READY_FOR_REVIEW", "AWAITING_APPROVAL",
      "IN_PROGRESS", "SUBMITTED", "BLOCKED_RESUME_REQUIRED", "BLOCKED_VERIFICATION",
      "MANUAL_ACTION_REQUIRED", "FAILED", "DUPLICATE", "SKIPPED",
    ];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ message: `Invalid status: ${status}` });
    }

    // Persist the agent's step-by-step thinking so the UI can display it live
    // and in the Activity Logs tab.
    if (Array.isArray(thoughts)) {
      for (const thought of thoughts.slice(-60)) {
        const message = typeof thought === "string" ? thought : thought?.message;
        if (!message || !String(message).trim()) continue;
        const entry = {
          step: (thought && thought.step) || "thinking",
          message: String(message).trim().slice(0, 500),
          at: thought?.at ? new Date(thought.at) : new Date(),
        };
        if (Number.isNaN(entry.at.getTime())) entry.at = new Date();
        job.thoughts.push(entry);
        job.activity.push({
          type: "thinking",
          message: `💭 ${entry.message}`,
          meta: { step: entry.step },
          at: entry.at,
        });
      }
    }

    if (applyMethod && ["easy_apply", "external", "unknown"].includes(applyMethod)) {
      job.applyMethod = applyMethod;
    }
    if (applyUrl) job.externalApplyUrl = applyUrl;
    if (Array.isArray(req.body.steps) && req.body.steps.length) {
      job.activity.push({
        type: "application_steps",
        message: req.body.steps.slice(0, 30).join(" → "),
        at: new Date(),
      });
    }

    job.status = status;
    if (confirmation) job.submissionConfirmation = confirmation;
    if (error) job.errorMessage = error;
    if (status === "SUBMITTED") job.errorMessage = undefined;

    job.activity.push({
      type: "application_result",
      message:
        status === "SUBMITTED"
          ? `Application submitted${confirmation ? `: ${confirmation}` : ""}`
          : status === "MANUAL_ACTION_REQUIRED"
          ? `Manual action required${error ? `: ${error}` : ""}`
          : status === "BLOCKED_VERIFICATION"
          ? `Blocked by portal verification${error ? `: ${error}` : ""}`
          : `Application ${status.toLowerCase()}${error ? `: ${error}` : ""}`,
      meta: { status, applyMethod: job.applyMethod },
      at: new Date(),
    });

    if (status === "SUBMITTED") {
      job.appliedAt = new Date();

      // Create Application record in main system (only once)
      if (!job.applicationId) {
        try {
          const Company = (await import("../../models/Company.js")).default;
          const Application = (await import("../../models/Application.js")).default;
          const CandidateProfile = (await import("../../models/CandidateProfile.js")).default;

          let company = await Company.findOne({ name: job.company, owner: req.userId });
          if (!company) {
            company = await Company.create({ owner: req.userId, name: job.company });
          }

          const profile = await CandidateProfile.findOne({ owner: req.userId });
          const resumeName = job.selectedResumeId && profile?.resumes
            ? (profile.resumes.find((r) => String(r._id) === String(job.selectedResumeId))?.originalName || "")
            : "";
          const methodLabel = job.applyMethod === "easy_apply" ? "Easy Apply" : "company website (external apply)";

          const application = await Application.create({
            owner: req.userId,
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
            resumeUsed: resumeName,
            jobMatchScore: job.matchScore,
            jobMatchDetails: job.matchDetails,
            activity: [
              { type: "agent_application", message: `Applied via AI Agent (${methodLabel}) from ${job.portal}`, meta: { agentJobId: job._id, applyMethod: job.applyMethod }, at: new Date() },
            ],
          });

          job.applicationId = application._id;
        } catch (err) {
          console.error("Failed to create Application record:", err.message);
        }
      }
    }
    await job.save();

    // Update session stats (best effort)
    if (job.session) {
      const inc =
        status === "SUBMITTED"
          ? { "stats.applicationsSubmitted": 1 }
          : ["MANUAL_ACTION_REQUIRED", "BLOCKED_VERIFICATION", "BLOCKED_RESUME_REQUIRED"].includes(status)
          ? { "stats.applicationsBlocked": 1 }
          : null;
      if (inc) await AgentSession.findByIdAndUpdate(job.session, { $inc: inc }).catch(() => {});
    }

    res.json({ success: true, status: job.status });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/agent/session/progress — Local agent streams live thinking/progress
router.patch("/session/progress", async (req, res) => {
  try {
    const { sessionId, currentJob } = req.body;
    if (!sessionId || !currentJob || typeof currentJob !== "object") {
      return res.status(400).json({ message: "sessionId and currentJob required" });
    }

    const allowed = {
      type: currentJob.type,
      jobId: currentJob.jobId,
      jobTitle: currentJob.jobTitle,
      company: currentJob.company,
      portal: currentJob.portal,
      url: currentJob.url,
      applyMethod: currentJob.applyMethod,
      progress: currentJob.progress,
      step: currentJob.step,
      thought: currentJob.thought,
      startedAt: currentJob.startedAt,
      updatedAt: new Date(),
    };
    // Drop undefined keys so we do not erase existing values unnecessarily.
    Object.keys(allowed).forEach((key) => allowed[key] === undefined && delete allowed[key]);

    const session = await AgentSession.findOneAndUpdate(
      { _id: sessionId, owner: req.userId },
      { $set: { currentJob: allowed, lastHeartbeat: new Date() } },
      { new: true }
    );
    if (!session) return res.status(404).json({ message: "Session not found" });
    res.json({ success: true, currentJob: session.currentJob });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/session/answer-question — AI answer for an unknown application form question
router.post("/session/answer-question", async (req, res) => {
  try {
    const { question, fieldType = "text", options = [], jobId } = req.body;
    if (!question) return res.status(400).json({ message: "question required" });

    const profile = await orchestrator.getCandidateProfile(req.userId);
    const userProviders = await orchestrator.getUserProviders(req.userId);
    let job = null;
    if (jobId) {
      job = await AgentJob.findOne({ _id: jobId, owner: req.userId })
        .select("title company portal")
        .lean();
    }

    const candidate = {
      name: profile.name || "",
      email: profile.email || "",
      phone: profile.phone || "",
      location: profile.location || "",
      professionalTitle: profile.professionalTitle || "",
      experience: profile.experience || "",
      currentCompany: profile.currentCompany || "",
      currentCTC: profile.currentCTC || "",
      expectedCTC: profile.expectedCTC || "",
      noticePeriod: profile.noticePeriod || "",
      skills: profile.skills || [],
      technologies: profile.technologies || [],
      education: profile.education || "",
      portfolio: profile.portfolio || "",
      github: profile.github || "",
      linkedin: profile.linkedin || "",
      additionalInfo: profile.additionalInfo || "",
    };

    const systemPrompt =
      "You help fill online job application forms accurately. Use ONLY the candidate's real profile data. Never invent facts, numbers, or experience. Return ONLY valid JSON.";
    const prompt = `Application form question: "${String(question).slice(0, 500)}"
Field type: ${fieldType}
Options: ${Array.isArray(options) && options.length ? options.join(" | ") : "(free text)"}

Job context:
Title: ${job?.title || "Not specified"}
Company: ${job?.company || "Not specified"}

Candidate profile:
${JSON.stringify(candidate)}

Answer rules:
- Use only facts in the candidate profile. If the profile clearly answers, give a concise answer.
- For numeric fields answer with digits only (for example "3" or "45").
- For yes/no or options, answer with exactly one of the provided options when possible.
- If the profile does not contain the information, return an empty answer and confident=false. Do not guess.

Return JSON: {"answer": "...", "confident": true|false}`;

    const parsed = parseJson(
      await callLLM({
        userProviders,
        prompt,
        systemPrompt,
        timeoutMs: 20000,
      })
    );

    const answer = typeof parsed?.answer === "string" ? parsed.answer.trim() : "";
    res.json({ answer, confident: !!parsed?.confident && !!answer });
  } catch (err) {
    console.error("Answer-question failed:", err.message);
    // Never block the application flow: the local agent falls back to manual action.
    res.json({ answer: "", confident: false });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// Dashboard & Control (for frontend)
// ──────────────────────────────────────────────────────────────────────────────

// GET /api/agent/dashboard — Get agent dashboard data
router.get("/dashboard", async (req, res) => {
  try {
    const data = await orchestrator.getAgentDashboardData(req.userId);
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/control — Control agent (start, pause, resume, stop)
router.post("/control", async (req, res) => {
  try {
    const { action } = req.body;
    if (!["start", "pause", "resume", "stop"].includes(action)) {
      return res.status(400).json({ message: "Invalid action" });
    }

    // Find active session
    const session = await AgentSession.findOne({
      owner: req.userId,
      status: { $in: ["connecting", "ready", "running", "paused"] },
    }).sort({ createdAt: -1 });

    if (!session) {
      return res.status(404).json({ message: "No active agent session found" });
    }

    let newStatus;
    switch (action) {
      case "start":
      case "resume":
        newStatus = "running";
        break;
      case "pause":
        newStatus = "paused";
        break;
      case "stop":
        newStatus = "stopped";
        break;
    }

    await orchestrator.updateSessionStatus(session._id, newStatus);
    res.json({ success: true, status: newStatus });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/run-cycle — Manually trigger orchestrator cycle
router.post("/run-cycle", async (req, res) => {
  try {
    const session = await AgentSession.findOne({
      owner: req.userId,
      status: "running",
    }).sort({ createdAt: -1 });

    if (!session) {
      return res.status(404).json({ message: "No running agent session found" });
    }

    const results = await orchestrator.runOrchestratorCycle({ userId: req.userId, sessionId: session._id });
    res.json(results);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// Job Management
// ──────────────────────────────────────────────────────────────────────────────

// Attach the selected resume's file name so the UI can show which resume is used.
async function attachSelectedResumeNames(userId, jobs) {
  if (!jobs.length) return jobs;
  const profile = await orchestrator.getCandidateProfile(userId);
  const resumes = profile?.resumes || [];
  return jobs.map((job) => ({
    ...job,
    selectedResumeName: job.selectedResumeId
      ? resumes.find((r) => String(r._id) === String(job.selectedResumeId))?.originalName || ""
      : "",
  }));
}

// GET /api/agent/jobs — List agent jobs with filters
router.get("/jobs", async (req, res) => {
  try {
    const {
      status,
      portal,
      minScore,
      maxScore,
      page = 1,
      limit = 20,
      sort = "-createdAt",
    } = req.query;

    const query = { owner: req.userId };
    if (status) query.status = status;
    if (portal) query.portal = portal;
    if (minScore || maxScore) {
      query.matchScore = {};
      if (minScore) query.matchScore.$gte = Number(minScore);
      if (maxScore) query.matchScore.$lte = Number(maxScore);
    }

    const jobs = await AgentJob.find(query)
      .sort(sort)
      .skip((Number(page) - 1) * Number(limit))
      .limit(Number(limit))
      .lean();

    const total = await AgentJob.countDocuments(query);

    res.json({
      jobs: await attachSelectedResumeNames(req.userId, jobs),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/agent/jobs/:id — Get single job details
router.get("/jobs/:id", async (req, res) => {
  try {
    const job = await AgentJob.findOne({ _id: req.params.id, owner: req.userId }).lean();
    if (!job) return res.status(404).json({ message: "Job not found" });
    const [enriched] = await attachSelectedResumeNames(req.userId, [job]);
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/jobs/:id/approve — Approve job for application
router.post("/jobs/:id/approve", async (req, res) => {
  try {
    const { approved, rejectionReason } = req.body;
    if (typeof approved !== "boolean") {
      return res.status(400).json({ message: "approved must be boolean" });
    }

    const job = await orchestrator.approveJob({
      userId: req.userId,
      jobId: req.params.id,
      approved,
      rejectionReason,
    });

    res.json(job);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/jobs/bulk-approve — Bulk approve jobs
router.post("/jobs/bulk-approve", async (req, res) => {
  try {
    const { jobIds } = req.body;
    if (!Array.isArray(jobIds) || jobIds.length === 0) {
      return res.status(400).json({ message: "jobIds array required" });
    }

    const results = await orchestrator.bulkApproveJobs({ userId: req.userId, jobIds });
    res.json(results);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/agent/jobs/:id/status — Update job status manually
router.patch("/jobs/:id/status", async (req, res) => {
  try {
    const { status } = req.body;
    if (!status) return res.status(400).json({ message: "status required" });

    const job = await orchestrator.updateJobStatus({ userId: req.userId, jobId: req.params.id, status });
    res.json(job);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/agent/jobs/:id/resume-recommendations — Get resume recommendations for a job
router.get("/jobs/:id/resume-recommendations", async (req, res) => {
  try {
    const job = await AgentJob.findOne({ _id: req.params.id, owner: req.userId });
    if (!job) return res.status(404).json({ message: "Job not found" });

    const profile = await orchestrator.getCandidateProfile(req.userId);
    const userProviders = await orchestrator.getUserProviders(req.userId);

    const recommendations = await resumeSelectionAgent.getResumeRecommendations({
      userId: req.userId,
      job,
      profile,
      userProviders,
    });

    res.json({ recommendations });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/agent/jobs/:id/select-resume — Manually select resume for a job
router.post("/jobs/:id/select-resume", async (req, res) => {
  try {
    const { resumeId } = req.body;
    if (!resumeId) return res.status(400).json({ message: "resumeId required" });

    const job = await AgentJob.findOne({ _id: req.params.id, owner: req.userId });
    if (!job) return res.status(404).json({ message: "Job not found" });

    const profile = await orchestrator.getCandidateProfile(req.userId);
    const resume = profile.resumes.find((r) => String(r._id) === String(resumeId));
    if (!resume) return res.status(404).json({ message: "Resume not found" });
    if (resume.isDisabled) {
      return res.status(400).json({ message: "This resume is disabled. Enable it in Candidate Profile to use it." });
    }

    job.selectedResumeId = resume._id;
    job.resumeSelectionMode = "manual";
    job.resumeSelectionReason = "Manually selected";
    job.status = orchestrator.resolvePostSelectionStatus(job);
    job.thoughts.push({
      step: "resume_selected",
      message: `Manually selected resume "${resume.originalName || resume.fileName || "Resume"}"`,
      at: new Date(),
    });
    job.activity.push({
      type: "resume_selected",
      message: `Manually selected resume "${resume.originalName || resume.fileName || "Resume"}"`,
      meta: { resumeId: String(resume._id), nextStatus: job.status },
      at: new Date(),
    });

    // If the job can apply without approval and the agent is running, queue it now.
    if (job.status === "READY_FOR_REVIEW") {
      const session = await AgentSession.findOne({ owner: req.userId, status: "running" }).sort({ createdAt: -1 });
      if (session) {
        const task = await orchestrator.queueApplyTask({ sessionId: session._id, job });
        const methodLabel = task.applyMethod === "easy_apply" ? "Easy Apply" : "company website (external)";
        job.thoughts.push({
          step: "queued",
          message: `Queued application via ${methodLabel}`,
          at: new Date(),
        });
        job.activity.push({
          type: "application_queued",
          message: `Queued application via ${methodLabel}`,
          meta: { applyMethod: task.applyMethod },
          at: new Date(),
        });
        job.status = "IN_PROGRESS";
      }
    }
    await job.save();

    res.json(job);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// Settings
// ──────────────────────────────────────────────────────────────────────────────

// GET /api/agent/settings — Get agent settings
router.get("/settings", async (req, res) => {
  try {
    const settings = await orchestrator.getOrCreateAgentSettings(req.userId);
    res.json(settings);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT /api/agent/settings — Update agent settings
router.put("/settings", async (req, res) => {
  try {
    const settings = await orchestrator.getOrCreateAgentSettings(req.userId);

    // Update allowed fields
    const allowedSections = ["discovery", "matching", "resumeSelection", "application", "portalRestrictions", "localAgent", "notifications"];
    for (const section of allowedSections) {
      if (req.body[section] !== undefined) {
        settings[section] = { ...settings[section], ...req.body[section] };
      }
    }

    await settings.save();
    res.json({ message: "Settings updated", settings });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// Activity Logs
// ──────────────────────────────────────────────────────────────────────────────

// GET /api/agent/activity — Get recent activity across all jobs
router.get("/activity", async (req, res) => {
  try {
    const { limit = 50 } = req.query;

    const jobs = await AgentJob.find({ owner: req.userId })
      .select("activity title company portal status createdAt")
      .sort({ "activity.at": -1 })
      .limit(Number(limit) * 5) // Get more to flatten
      .lean();

    const activities = [];
    for (const job of jobs) {
      for (const act of job.activity || []) {
        activities.push({
          jobId: job._id,
          jobTitle: job.title,
          company: job.company,
          portal: job.portal,
          jobStatus: job.status,
          ...act,
        });
      }
    }

    activities.sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ activities: activities.slice(0, Number(limit)) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

export default router;