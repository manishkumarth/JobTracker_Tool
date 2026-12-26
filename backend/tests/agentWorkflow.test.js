import test from "node:test";
import assert from "node:assert/strict";
import jobDiscoveryAgent, { resolveApplyMethod } from "../agent/services/jobDiscoveryAgent.js";
import {
  resolvePostSelectionStatus,
  isJobEligibleForApplication,
} from "../agent/services/orchestratorAgent.js";

test("LinkedIn discovery searches both Easy Apply and external-apply jobs", () => {
  const settings = {
    discovery: {
      keywords: ["React Developer"],
      locations: ["Pune"],
    },
  };
  const urls = jobDiscoveryAgent.buildSearchUrls("linkedin", settings, {});
  assert.equal(urls.length, 1);
  assert.ok(urls[0].url.startsWith("https://www.linkedin.com/jobs/search/"));
  assert.ok(!urls[0].url.includes("f_AL=true"));
  assert.ok(urls[0].url.includes("keywords=React%20Developer"));
  assert.ok(urls[0].url.includes("location=Pune"));
});

test("apply method is resolved from discovered job flags", () => {
  assert.equal(resolveApplyMethod({ hasEasyApply: true }), "easy_apply");
  assert.equal(resolveApplyMethod({ hasEasyApply: true, hasExternalApply: false }), "easy_apply");
  assert.equal(resolveApplyMethod({ hasEasyApply: false, hasExternalApply: true }), "external");
  assert.equal(resolveApplyMethod({ hasEasyApply: false, hasExternalApply: false }), "unknown");
  assert.equal(resolveApplyMethod({ applyMethod: "easy_apply", hasExternalApply: true }), "easy_apply");
  assert.equal(resolveApplyMethod({ applyMethod: "external" }), "external");
});

test("jobs requiring approval wait for approval after resume selection", () => {
  const job = { requiresApproval: true, selectedResumeId: "resume-1" };
  assert.equal(resolvePostSelectionStatus(job), "AWAITING_APPROVAL");
  assert.equal(resolvePostSelectionStatus({ ...job, approvedAt: new Date() }), "READY_FOR_REVIEW");
  assert.equal(resolvePostSelectionStatus({ ...job, requiresApproval: false }), "READY_FOR_REVIEW");
});

test("only ready/approved jobs with a selected resume are eligible to apply", () => {
  const ready = {
    status: "READY_FOR_REVIEW",
    selectedResumeId: "resume-1",
    requiresApproval: false,
  };
  assert.equal(isJobEligibleForApplication(ready), true);
  assert.equal(isJobEligibleForApplication({ ...ready, selectedResumeId: null }), false);
  assert.equal(isJobEligibleForApplication({ ...ready, status: "AWAITING_APPROVAL" }), false);
  assert.equal(
    isJobEligibleForApplication({ ...ready, requiresApproval: true, approvedAt: null }),
    false
  );
  assert.equal(
    isJobEligibleForApplication({ ...ready, requiresApproval: true, approvedAt: new Date() }),
    true
  );
});
