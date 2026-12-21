/**
 * Resume Selection Agent
 * Analyzes job descriptions and recommends the most relevant resume from the candidate's collection.
 */

import CandidateProfile from "../../models/CandidateProfile.js";
import { callLLM, parseJson } from "../../utils/llmClient.js";
import { matchResumeForJob } from "../../utils/resumeMatcher.js";

/**
 * Score a resume against a job using LLM for semantic understanding
 */
async function scoreResumeWithLLM(resume, job, profile, userProviders) {
  const systemPrompt = `You are an expert resume-job matching assistant. Analyze how well a specific resume matches a job posting.
Return ONLY valid JSON with this exact structure:
{
  "score": 0-100,
  "matchedKeywords": ["keyword1", "keyword2"],
  "missingKeywords": ["keyword1", "keyword2"],
  "experienceAlignment": "exact" | "relevant" | "partial" | "mismatch",
  "reasoning": "Brief explanation of why this resume is a good/bad fit",
  "recommendation": "strongly_recommend" | "recommend" | "consider" | "not_recommended"
}

Candidate profile context:
- Professional title: ${profile.professionalTitle || "Not specified"}
- Total experience: ${profile.experience || "Not specified"}
- Skills: ${(profile.skills || []).join(", ") || "Not specified"}
`;

  const prompt = `Resume to evaluate:
File name: ${resume.originalName}
Notes (role focus): ${resume.notes || "None"}
Experience range: ${resume.experienceMin !== null ? `${resume.experienceMin}-${resume.experienceMax || resume.experienceMin} years` : "Not specified"}
Fixed experience: ${resume.experienceFixed !== null ? `${resume.experienceFixed} years` : "Not specified"}

Job posting:
Title: ${job.title}
Company: ${job.company}
Required skills: ${(job.requiredSkills || []).join(", ") || "Not specified"}
Experience required: ${job.experienceRequired || "Not specified"}
Description: ${job.description?.slice(0, 2000) || "Not provided"}

Analyze how well THIS SPECIFIC RESUME matches the job. Focus on the resume's stated focus (notes field) and experience.`;

  try {
    const response = await callLLM({ userProviders, prompt, systemPrompt, maxTokens: 800 });
    return parseJson(response);
  } catch (err) {
    console.error("LLM resume scoring failed:", err.message);
    return null;
  }
}

/**
 * Select the best resume for a job using the existing matcher + LLM enhancement
 */
export async function selectBestResume({ userId, job, profile, userProviders, mode = "auto" }) {
  // Disabled resumes are excluded from automatic and manual agent selection.
  const resumes = (profile?.resumes || []).filter((r) => !r?.isDisabled);
  if (resumes.length === 0) {
    return { selected: null, reason: "No resumes available", allScores: [] };
  }

  // First pass: use existing matcher (keyword-based)
  const matcherResult = matchResumeForJob({
    resumes,
    jobTitle: job.title,
    jobExperience: job.experienceRequired,
    profileExperience: profile.experience,
  });

  // If only one resume or matcher is confident, use it
  if (resumes.length === 1) {
    const resume = resumes[0];
    const llmScore = await scoreResumeWithLLM(resume, job, profile, userProviders);
    return {
      selected: resume,
      reason: "Only resume available",
      mode: "single",
      matcherScore: matcherResult.matched ? matcherResult.score : 0,
      llmScore: llmScore?.score || 0,
      allScores: [{ resumeId: resume._id, fileName: resume.originalName, matcherScore: matcherResult.score, llmScore: llmScore?.score || 0 }],
    };
  }

  // Score all resumes with LLM for better semantic matching
  const allScores = [];
  for (const resume of resumes) {
    const llmScore = await scoreResumeWithLLM(resume, job, profile, userProviders);
    const matcherScore = matcherResult.matched && String(matcherResult.resumeId) === String(resume._id) ? matcherResult.score : 0;

    // Combined score: weight LLM higher for semantic understanding
    const combinedScore = llmScore ? Math.round(0.7 * llmScore.score + 0.3 * matcherScore) : matcherScore;

    allScores.push({
      resumeId: resume._id,
      fileName: resume.originalName,
      notes: resume.notes,
      experienceMin: resume.experienceMin,
      experienceMax: resume.experienceMax,
      experienceFixed: resume.experienceFixed,
      matcherScore,
      llmScore: llmScore?.score || 0,
      combinedScore,
      llmReasoning: llmScore?.reasoning,
      llmRecommendation: llmScore?.recommendation,
    });
  }

  // Sort by combined score
  allScores.sort((a, b) => b.combinedScore - a.combinedScore);

  const best = allScores[0];
  const bestResume = resumes.find((r) => String(r._id) === String(best.resumeId));

  // Determine if auto-selection is confident enough
  const isConfident = best.combinedScore >= 70 && best.llmRecommendation !== "not_recommended";
  const shouldAutoSelect = mode === "auto" && isConfident;

  return {
    selected: shouldAutoSelect ? bestResume : null,
    reason: shouldAutoSelect
      ? `Auto-selected: ${best.llmReasoning || `Best match (score: ${best.combinedScore})`}`
      : `Manual selection required (best score: ${best.combinedScore}, recommendation: ${best.llmRecommendation})`,
    mode: shouldAutoSelect ? "auto" : "manual",
    matcherScore: matcherResult.matched ? matcherResult.score : 0,
    allScores,
    topMatch: best,
  };
}

/**
 * Get resume recommendations for display
 */
export async function getResumeRecommendations({ userId, job, profile, userProviders }) {
  const result = await selectBestResume({ userId, job, profile, userProviders, mode: "prompt" });
  return result.allScores.map((s) => ({
    resumeId: s.resumeId,
    fileName: s.fileName,
    notes: s.notes,
    experience: s.experienceFixed ? `${s.experienceFixed} years` : s.experienceMin !== null ? `${s.experienceMin}-${s.experienceMax || s.experienceMin} years` : "Not specified",
    score: s.combinedScore,
    matcherScore: s.matcherScore,
    llmScore: s.llmScore,
    reasoning: s.llmReasoning,
    recommendation: s.llmRecommendation,
    isTopMatch: s.resumeId === result.topMatch?.resumeId,
  }));
}

export default {
  selectBestResume,
  getResumeRecommendations,
  scoreResumeWithLLM,
};