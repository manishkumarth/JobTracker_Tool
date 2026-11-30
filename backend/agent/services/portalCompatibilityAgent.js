/**
 * Portal Compatibility Agent
 * Detects and handles portal-specific application requirements and restrictions.
 */

import { AgentJob } from "../models.js";

/**
 * Known portal capabilities (can be updated based on actual detection)
 */
const PORTAL_CAPABILITIES = {
  naukri: {
    resumeUploadSupported: true,
    existingProfileResumeRequired: false,
    externalRedirect: false,
    supportedFileTypes: ["pdf", "doc", "docx"],
    maxFileSizeMB: 2,
    typicalCaptcha: true,
    typicalOtp: false,
    loginRequired: true,
    manualVerification: false,
  },
  linkedin: {
    resumeUploadSupported: true,
    existingProfileResumeRequired: false,
    externalRedirect: true, // Often redirects to company career site
    supportedFileTypes: ["pdf", "doc", "docx"],
    maxFileSizeMB: 5,
    typicalCaptcha: false,
    typicalOtp: false,
    loginRequired: true,
    manualVerification: false,
  },
  indeed: {
    resumeUploadSupported: true,
    existingProfileResumeRequired: false,
    externalRedirect: true, // Often redirects to company site
    supportedFileTypes: ["pdf", "doc", "docx", "txt", "rtf"],
    maxFileSizeMB: 5,
    typicalCaptcha: true,
    typicalOtp: false,
    loginRequired: true,
    manualVerification: false,
  },
  company: {
    resumeUploadSupported: null, // Unknown, varies by company
    existingProfileResumeRequired: null,
    externalRedirect: false,
    supportedFileTypes: ["pdf", "doc", "docx"],
    maxFileSizeMB: 10,
    typicalCaptcha: null,
    typicalOtp: null,
    loginRequired: null,
    manualVerification: null,
  },
};

/**
 * Check portal capabilities by analyzing the application page
 * This runs on the local agent and returns detected capabilities
 */
export async function detectPortalCapabilities(page, portal, url) {
  const capabilities = { ...PORTAL_CAPABILITIES[portal] || PORTAL_CAPABILITIES.company };

  try {
    // Wait for page to load
    await page.waitForLoadState("networkidle", { timeout: 15000 });

    // Check for resume upload capability
    const fileInputs = await page.$$('input[type="file"]');
    if (fileInputs.length > 0) {
      // Check accept attribute
      for (const input of fileInputs) {
        const accept = await input.getAttribute("accept");
        if (accept) {
          capabilities.supportedFileTypes = accept
            .split(",")
            .map((t) => t.trim().replace(".", ""))
            .filter(Boolean);
        }
        capabilities.resumeUploadSupported = true;
      }
    } else {
      capabilities.resumeUploadSupported = false;
    }

    // Check for existing profile resume requirement
    const profileResumeSelectors = [
      'select[name*="resume"]',
      'select[id*="resume"]',
      '[data-testid*="resume"]',
      "text=Use profile resume",
      "text=My resume",
    ];
    for (const selector of profileResumeSelectors) {
      const element = await page.$(selector);
      if (element) {
        capabilities.existingProfileResumeRequired = true;
        break;
      }
    }

    // Check for external redirect
    const currentUrl = page.url();
    if (currentUrl !== url && !currentUrl.includes(new URL(url).hostname)) {
      capabilities.externalRedirect = true;
      capabilities.redirectUrl = currentUrl;
    }

    // Check for CAPTCHA
    const captchaSelectors = [
      'iframe[src*="captcha"]',
      'iframe[src*="recaptcha"]',
      ".g-recaptcha",
      "#captcha",
      '[data-testid*="captcha"]',
      "text=I'm not a robot",
    ];
    for (const selector of captchaSelectors) {
      const element = await page.$(selector);
      if (element) {
        capabilities.captchaRequired = true;
        break;
      }
    }

    // Check for OTP
    const otpSelectors = [
      'input[name*="otp"]',
      'input[id*="otp"]',
      'input[name*="verification"]',
      'input[placeholder*="OTP"]',
      "text=Enter OTP",
      "text=Verification code",
    ];
    for (const selector of otpSelectors) {
      const element = await page.$(selector);
      if (element) {
        capabilities.otpRequired = true;
        break;
      }
    }

    // Check for login requirement
    const loginSelectors = [
      'form[action*="login"]',
      'button:has-text("Sign in")',
      'button:has-text("Log in")',
      'a[href*="login"]',
      "[data-testid*='login']",
    ];
    for (const selector of loginSelectors) {
      const element = await page.$(selector);
      if (element && (await element.isVisible())) {
        capabilities.loginRequired = true;
        break;
      }
    }

    // Check for manual verification
    const verificationSelectors = [
      "text=Verify your identity",
      "text=Manual review",
      "text=Human verification",
      "[data-testid*='verification']",
    ];
    for (const selector of verificationSelectors) {
      const element = await page.$(selector);
      if (element) {
        capabilities.manualVerificationRequired = true;
        break;
      }
    }

    // Detect unknown questions (custom form fields)
    const customQuestions = [];
    const questionSelectors = [
      'label:has-text("Notice period")',
      'label:has-text("Current CTC")',
      'label:has-text("Expected CTC")',
      'label:has-text("Relocation")',
      'label:has-text("Availability")',
      'label:has-text("Referral")',
      'label:has-text("Why")',
      'label:has-text("Cover letter")',
      'textarea[name*="question"]',
      'textarea[id*="question"]',
    ];
    for (const selector of questionSelectors) {
      const elements = await page.$$(selector);
      for (const el of elements) {
        const text = await el.textContent();
        if (text && text.trim()) {
          customQuestions.push(text.trim().slice(0, 200));
        }
      }
    }
    capabilities.unknownQuestions = customQuestions.slice(0, 10);

    capabilities.lastCheckedAt = new Date();
  } catch (err) {
    console.error("Portal capability detection error:", err.message);
    capabilities.checkError = err.message;
  }

  return capabilities;
}

/**
 * Determine application status based on portal capabilities and resume availability
 */
export function determineApplicationStatus(capabilities, hasResume, resumeUploaded, settings) {
  // If external redirect, we can't fully automate
  if (capabilities.externalRedirect) {
    return {
      status: "MANUAL_ACTION_REQUIRED",
      reason: "Application redirects to external company site",
      canAutomate: false,
      requiresManual: true,
    };
  }

  // If login required and not logged in
  if (capabilities.loginRequired) {
    return {
      status: "BLOCKED_VERIFICATION",
      reason: "Login required",
      canAutomate: false,
      requiresLogin: true,
    };
  }

  // If CAPTCHA and we're set to pause
  if (capabilities.captchaRequired && settings.application.pauseOnCaptcha) {
    return {
      status: "BLOCKED_VERIFICATION",
      reason: "CAPTCHA detected",
      canAutomate: false,
      requiresCaptcha: true,
    };
  }

  // If OTP and we're set to pause
  if (capabilities.otpRequired && settings.application.pauseOnOtp) {
    return {
      status: "BLOCKED_VERIFICATION",
      reason: "OTP required",
      canAutomate: false,
      requiresOtp: true,
    };
  }

  // If manual verification required
  if (capabilities.manualVerificationRequired && settings.application.pauseOnManualVerification) {
    return {
      status: "MANUAL_ACTION_REQUIRED",
      reason: "Manual verification required",
      canAutomate: false,
      requiresManualVerification: true,
    };
  }

  // Check resume requirements
  if (capabilities.resumeUploadSupported === false) {
    if (capabilities.existingProfileResumeRequired) {
      return {
        status: "BLOCKED_RESUME_REQUIRED",
        reason: "Portal requires existing profile resume (upload not supported)",
        canAutomate: false,
        requiresProfileResume: true,
      };
    }
    // No resume upload at all - might still apply without resume
    return {
      status: "READY_FOR_REVIEW",
      reason: "Resume upload not supported, but application may proceed",
      canAutomate: true,
      resumeOptional: true,
    };
  }

  // Resume upload supported
  if (capabilities.resumeUploadSupported) {
    if (!hasResume) {
      return {
        status: "BLOCKED_RESUME_REQUIRED",
        reason: "No resume available for upload",
        canAutomate: false,
        requiresResume: true,
      };
    }
    if (!resumeUploaded) {
      return {
        status: "READY_FOR_REVIEW",
        reason: "Resume available, ready to upload",
        canAutomate: true,
      };
    }
    return {
      status: "READY_FOR_REVIEW",
      reason: "Resume uploaded, ready to submit",
      canAutomate: true,
    };
  }

  // Unknown capability
  return {
    status: "MANUAL_ACTION_REQUIRED",
    reason: "Portal capabilities unknown",
    canAutomate: false,
    requiresManual: true,
  };
}

/**
 * Get known capabilities for a portal (fallback when detection isn't possible)
 */
export function getKnownCapabilities(portal) {
  return PORTAL_CAPABILITIES[portal] || PORTAL_CAPABILITIES.company;
}

/**
 * Update job with detected capabilities
 */
export async function updateJobCapabilities(jobId, capabilities) {
  return AgentJob.findByIdAndUpdate(
    jobId,
    {
      $set: {
        portalCapabilities: capabilities,
      },
    },
    { new: true }
  );
}

export default {
  detectPortalCapabilities,
  determineApplicationStatus,
  getKnownCapabilities,
  updateJobCapabilities,
  PORTAL_CAPABILITIES,
};