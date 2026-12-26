/**
 * Job Discovery Agent
 * Discovers job postings from supported portals using the local browser agent.
 */

import { AgentJob, AgentSettings } from "../models.js";
import { callLLM, parseJson } from "../../utils/llmClient.js";

/**
 * Generate search URLs for a portal based on user settings
 */
function buildSearchUrls(portal, settings, profile) {
  const urls = [];
  const keywords = settings.discovery.keywords.length
    ? settings.discovery.keywords
    : [profile.professionalTitle || ""].filter(Boolean);
  const locations = settings.discovery.locations.length
    ? settings.discovery.locations
    : [profile.location || ""].filter(Boolean);

  for (const keyword of keywords) {
    for (const location of locations) {
      let url;
      switch (portal) {
        case "naukri":
          url = `https://www.naukri.com/${encodeURIComponent(keyword)}-jobs-in-${encodeURIComponent(location)}`;
          break;
        case "linkedin":
          // f_AL=true is intentionally not used: we want both Easy Apply and external-apply jobs.
          url = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(keyword)}&location=${encodeURIComponent(location)}`;
          break;
        case "indeed":
          url = `https://www.indeed.co.in/jobs?q=${encodeURIComponent(keyword)}&l=${encodeURIComponent(location)}`;
          break;
        default:
          continue;
      }
      urls.push({ url, keyword, location, portal });
    }
  }
  return urls;
}

/**
 * Parse job listings from page HTML (portal-specific)
 */
async function parseJobListings(page, portal, settings, profile) {
  const jobs = [];

  // This would be implemented with portal-specific selectors
  // For now, return a structure that the local agent will fill
  return jobs;
}

/**
 * Score a job against the candidate profile using LLM
 */
async function scoreJobWithLLM(job, profile, settings, userProviders) {
  const systemPrompt = `You are an expert job matching assistant. Analyze how well a candidate matches a job posting.
Return ONLY valid JSON with this exact structure:
{
  "score": 0-100,
  "matchingSkills": ["skill1", "skill2"],
  "missingSkills": ["skill1", "skill2"],
  "experienceMatch": "exact" | "close" | "under" | "over" | "unknown",
  "locationMatch": true | false | null,
  "salaryMatch": true | false | null,
  "reasoning": "Brief explanation"
}

Scoring weights:
- Skills match: ${settings.matching.weightSkills}%
- Experience match: ${settings.matching.weightExperience}%
- Location match: ${settings.matching.weightLocation}%
- Salary match: ${settings.matching.weightSalary}%

Candidate profile:
- Professional title: ${profile.professionalTitle || "Not specified"}
- Experience: ${profile.experience || "Not specified"}
- Skills: ${(profile.skills || []).join(", ") || "Not specified"}
- Technologies: ${(profile.technologies || []).join(", ") || "Not specified"}
- Current CTC: ${profile.currentCTC || "Not specified"}
- Expected CTC: ${profile.expectedCTC || "Not specified"}
- Notice period: ${profile.noticePeriod || "Not specified"}
- Location: ${profile.location || "Not specified"}
- Preferred locations: ${settings.discovery.locations.join(", ") || "Any"}
- Remote preference: ${settings.discovery.remoteOnly ? "Remote only" : "Open to all"}
`;

  const prompt = `Job posting:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Work mode: ${job.workMode || "Not specified"}
Employment type: ${job.employmentType || "Not specified"}
Salary: ${job.salary || "Not specified"}
Experience required: ${job.experienceRequired || "Not specified"}
Required skills: ${(job.requiredSkills || []).join(", ") || "Not specified"}
Description: ${job.description?.slice(0, 3000) || "Not provided"}

Analyze and score this match.`;

  try {
    const response = await callLLM({ userProviders, prompt, systemPrompt, maxTokens: 1000 });
    return parseJson(response);
  } catch (err) {
    console.error("LLM job scoring failed:", err.message);
    return null;
  }
}

/**
 * Main job discovery function - called by the orchestrator
 * The actual browser automation runs on the local agent;
 * this function coordinates and processes results.
 */
export async function discoverJobs({ userId, session, settings, profile, userProviders, maxJobs = 50 }) {
  const discoveredJobs = [];
  const portals = settings.discovery.portals || ["naukri", "linkedin", "indeed"];

  // Build search tasks for the local agent
  const searchTasks = [];
  for (const portal of portals) {
    const urls = buildSearchUrls(portal, settings, profile);
    for (const { url, keyword, location } of urls.slice(0, settings.discovery.maxJobsPerPortal)) {
      searchTasks.push({
        type: "discover",
        portal,
        url,
        keyword,
        location,
        maxResults: Math.ceil(maxJobs / (urls.length * portals.length)),
      });
    }
  }

  // In a real implementation, these tasks would be sent to the local agent via WebSocket
  // The local agent would execute them and send back job data
  // For now, we return the tasks that need to be executed

  return {
    tasks: searchTasks,
    estimatedJobs: searchTasks.reduce((sum, t) => sum + t.maxResults, 0),
  };
}

/**
 * Decide how a discovered job should be applied to.
 * Easy Apply takes priority; otherwise the job uses the external company site.
 */
export function resolveApplyMethod(rawJob = {}) {
  if (rawJob.applyMethod === "easy_apply" || rawJob.applyMethod === "external") {
    return rawJob.applyMethod;
  }
  if (rawJob.hasEasyApply) return "easy_apply";
  if (rawJob.hasExternalApply === false) return "unknown";
  return "external";
}

/**
 * Process discovered jobs from local agent
 */
export async function processDiscoveredJobs({ userId, sessionId, rawJobs, settings, profile, userProviders }) {
  const results = { created: 0, updated: 0, duplicates: 0, errors: 0 };

  for (const rawJob of rawJobs) {
    try {
      // Check for duplicate
      const existing = await AgentJob.findOne({
        owner: userId,
        portal: rawJob.portal,
        portalJobId: rawJob.portalJobId,
      });

      if (existing) {
        results.duplicates += 1;
        continue;
      }

      // Create job record
      const job = new AgentJob({
        owner: userId,
        session: sessionId,
        portal: rawJob.portal,
        portalJobId: rawJob.portalJobId,
        url: rawJob.url,
        title: rawJob.title,
        company: rawJob.company,
        location: rawJob.location,
        workMode: rawJob.workMode,
        employmentType: rawJob.employmentType,
        salary: rawJob.salary,
        experienceRequired: rawJob.experienceRequired,
        description: rawJob.description,
        requiredSkills: rawJob.requiredSkills || [],
        postedDate: rawJob.postedDate,
        hrName: rawJob.hrName,
        hrEmail: rawJob.hrEmail,
        hrPhone: rawJob.hrPhone,
        hasEasyApply: !!rawJob.hasEasyApply,
        hasExternalApply: rawJob.hasExternalApply !== undefined ? !!rawJob.hasExternalApply : !rawJob.hasEasyApply,
        applyMethod: resolveApplyMethod(rawJob),
        requiresApproval: settings.application.requiresApproval,
        status: "DISCOVERED",
        discoveredBy: "agent",
        searchQuery: rawJob.searchQuery,
        activity: [
          {
            type: "discovered",
            message: `Discovered on ${rawJob.portal} via ${rawJob.hasEasyApply ? "Easy Apply" : "external apply link"}`,
            meta: { applyMethod: rawJob.hasEasyApply ? "easy_apply" : "external" },
            at: new Date(),
          },
        ],
      });

      // Score the job if auto-match is enabled
      if (settings.matching.autoMatch) {
        const match = await scoreJobWithLLM(job, profile, settings, userProviders);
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
        }
      }

      await job.save();
      results.created += 1;

      // Update session stats
      await AgentSession.findByIdAndUpdate(sessionId, {
        $inc: { "stats.jobsDiscovered": 1 },
        ...(job.status === "MATCHED" ? { $inc: { "stats.jobsMatched": 1 } } : {}),
      });
    } catch (err) {
      console.error("Error processing discovered job:", err.message);
      results.errors += 1;
    }
  }

  return results;
}

/**
 * Get jobs ready for review
 */
export async function getJobsForReview({ userId, status = ["MATCHED", "READY_FOR_REVIEW"], limit = 20 }) {
  // Return editable Mongoose documents: callers mutate and save() these jobs.
  return AgentJob.find({
    owner: userId,
    status: { $in: status },
  })
    .sort({ matchScore: -1, createdAt: -1 })
    .limit(limit);
}

export default {
  discoverJobs,
  processDiscoveredJobs,
  getJobsForReview,
  buildSearchUrls,
  resolveApplyMethod,
  scoreJobWithLLM,
};