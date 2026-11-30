/**
 * Application Assistance Agent
 * Handles form detection, field mapping, and application submission assistance.
 */

import CandidateProfile from "../../models/CandidateProfile.js";
import { callLLM, parseJson } from "../../utils/llmClient.js";

/**
 * Common application field mappings from profile to form fields
 */
const FIELD_MAPPINGS = {
  // Personal info
  fullName: ["fullName", "name", "candidateName", "applicantName", "yourName"],
  firstName: ["firstName", "fname", "givenName"],
  lastName: ["lastName", "lname", "surname", "familyName"],
  email: ["email", "emailAddress", "eMail", "contactEmail"],
  phone: ["phone", "phoneNumber", "mobile", "mobileNumber", "contactNumber", "telephone"],
  alternatePhone: ["alternatePhone", "alternateContact", "secondaryPhone"],

  // Location
  currentLocation: ["currentLocation", "location", "city", "preferredLocation", "currentCity"],
  preferredLocations: ["preferredLocations", "preferredLocation", "locationPreference", "willingToRelocate"],
  willingToRelocate: ["willingToRelocate", "relocate", "relocation", "openToRelocation"],

  // Professional
  currentCompany: ["currentCompany", "currentEmployer", "presentCompany", "currentOrganization"],
  currentDesignation: ["currentDesignation", "currentRole", "currentTitle", "designation", "jobTitle"],
  totalExperience: ["totalExperience", "experience", "yearsOfExperience", "workExperience"],
  relevantExperience: ["relevantExperience", "relevantYears", "domainExperience"],

  // Compensation
  currentCTC: ["currentCTC", "currentSalary", "presentCTC", "currentCompensation", "currentPackage"],
  expectedCTC: ["expectedCTC", "expectedSalary", "desiredSalary", "expectedCompensation", "desiredPackage"],
  noticePeriod: ["noticePeriod", "noticePeriodDays", "noticePeriodMonths", "joiningTime", "availability"],

  // Skills
  keySkills: ["keySkills", "skills", "technicalSkills", "coreSkills", "primarySkills"],
  technologies: ["technologies", "techStack", "tools", "frameworks", "languages"],

  // Education
  highestQualification: ["highestQualification", "qualification", "education", "degree", "highestDegree"],
  university: ["university", "institute", "college", "institution"],
  graduationYear: ["graduationYear", "passOutYear", "yearOfPassing"],

  // Links
  linkedinUrl: ["linkedinUrl", "linkedinProfile", "linkedin"],
  portfolioUrl: ["portfolioUrl", "portfolio", "personalWebsite", "website"],
  githubUrl: ["githubUrl", "github", "gitHub"],

  // Documents
  resume: ["resume", "cv", "resumeFile", "cvFile", "uploadResume"],
  coverLetter: ["coverLetter", "coverLetterFile", "coverLetterText", "motivationLetter"],
};

/**
 * Detect form fields on a page
 */
export async function detectFormFields(page) {
  const fields = [];

  // Get all form elements
  const formElements = await page.$$(
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea, select'
  );

  for (const el of formElements) {
    try {
      const info = await el.evaluate((node) => {
        const label = node.labels?.[0]?.textContent?.trim() || "";
        const placeholder = node.placeholder || "";
        const ariaLabel = node.getAttribute("aria-label") || "";
        const name = node.name || "";
        const id = node.id || "";
        const type = node.type || (node.tagName === "SELECT" ? "select" : node.tagName === "TEXTAREA" ? "textarea" : "text");
        const required = node.required || false;
        const options = node.tagName === "SELECT"
          ? Array.from(node.options).map((o) => ({ value: o.value, text: o.text }))
          : [];

        return {
          tagName: node.tagName.toLowerCase(),
          type,
          name,
          id,
          label,
          placeholder,
          ariaLabel,
          required,
          options,
          visible: node.offsetWidth > 0 && node.offsetHeight > 0,
        };
      });

      if (info.visible) {
        fields.push(info);
      }
    } catch (err) {
      // Element might be stale, skip
    }
  }

  return fields;
}

/**
 * Map detected fields to profile data using LLM
 */
export async function mapFieldsToProfile(fields, profile, userProviders) {
  const systemPrompt = `You are an expert at mapping form fields to candidate profile data.
Given a list of form fields and a candidate profile, determine the best mapping.
Return ONLY valid JSON with this exact structure:
{
  "mappings": [
    {
      "fieldName": "exact field name from form",
      "fieldId": "field id if available",
      "profileField": "profile field key",
      "value": "the actual value to fill",
      "confidence": 0-100,
      "type": "text" | "select" | "textarea" | "file",
      "options": ["option1", "option2"] // for select fields
    }
  ],
  "unmappedFields": ["fieldName1", "fieldName2"],
  "missingProfileData": ["profileField1", "profileField2"]
}

Profile fields available:
- fullName, firstName, lastName, email, phone, alternatePhone
- currentLocation, preferredLocations, willingToRelocate
- currentCompany, currentDesignation, totalExperience, relevantExperience
- currentCTC, expectedCTC, noticePeriod
- keySkills, technologies
- highestQualification, university, graduationYear
- linkedinUrl, portfolioUrl, githubUrl

Rules:
- Only map fields you're confident about (confidence >= 70)
- For select fields, match the value to the closest option
- For experience, convert to the format the field expects (years, months, etc.)
- For salary, use the format expected (LPA, monthly, etc.)
- Never fabricate data - if profile doesn't have it, leave unmapped
`;

  const prompt = `Form fields detected:
${JSON.stringify(fields, null, 2)}

Candidate profile:
${JSON.stringify(
  {
    fullName: profile.name,
    email: profile.email,
    phone: profile.phone,
    currentLocation: profile.location,
    currentCompany: profile.currentCompany,
    currentDesignation: profile.professionalTitle,
    totalExperience: profile.experience,
    currentCTC: profile.currentCTC,
    expectedCTC: profile.expectedCTC,
    noticePeriod: profile.noticePeriod,
    keySkills: profile.skills,
    technologies: profile.technologies,
    education: profile.education,
    linkedinUrl: profile.linkedin,
    portfolioUrl: profile.portfolio,
    githubUrl: profile.github,
  },
  null,
  2
)}

Map each form field to the appropriate profile data.`;

  try {
    const response = await callLLM({ userProviders, prompt, systemPrompt, maxTokens: 2000 });
    return parseJson(response);
  } catch (err) {
    console.error("LLM field mapping failed:", err.message);
    return { mappings: [], unmappedFields: fields.map((f) => f.name || f.id), missingProfileData: [] };
  }
}

/**
 * Fill form fields on the page
 */
export async function fillFormFields(page, mappings, resumeFilePath = null) {
  const results = { filled: 0, failed: 0, errors: [] };

  for (const mapping of mappings) {
    try {
      let selector = "";
      if (mapping.fieldId) selector = `#${mapping.fieldId}`;
      else if (mapping.fieldName) selector = `[name="${mapping.fieldName}"]`;
      else continue;

      const element = await page.$(selector);
      if (!element) {
        results.failed += 1;
        results.errors.push({ field: mapping.fieldName, error: "Element not found" });
        continue;
      }

      const tagName = await element.evaluate((el) => el.tagName.toLowerCase());
      const type = await element.evaluate((el) => el.type || "");

      if (mapping.type === "file" || type === "file") {
        if (resumeFilePath) {
          await element.setInputFiles(resumeFilePath);
          results.filled += 1;
        } else {
          results.failed += 1;
          results.errors.push({ field: mapping.fieldName, error: "No resume file provided" });
        }
      } else if (tagName === "select") {
        // Try to select by value, then by label
        const options = await element.$$eval("option", (opts) => opts.map((o) => ({ value: o.value, text: o.text })));
        const targetOption = options.find((o) => o.value === mapping.value || o.text.includes(mapping.value));
        if (targetOption) {
          await element.selectOption(targetOption.value);
          results.filled += 1;
        } else {
          results.failed += 1;
          results.errors.push({ field: mapping.fieldName, error: "Option not found" });
        }
      } else if (tagName === "textarea" || type === "text" || type === "email" || type === "tel" || type === "number") {
        await element.fill(mapping.value);
        results.filled += 1;
      } else {
        // Default: try fill
        await element.fill(mapping.value);
        results.filled += 1;
      }
    } catch (err) {
      results.failed += 1;
      results.errors.push({ field: mapping.fieldName, error: err.message });
    }
  }

  return results;
}

/**
 * Validate mandatory fields are filled
 */
export async function validateMandatoryFields(page, mappings) {
  const missing = [];

  for (const mapping of mappings) {
    if (!mapping.required) continue;

    let selector = "";
    if (mapping.fieldId) selector = `#${mapping.fieldId}`;
    else if (mapping.fieldName) selector = `[name="${mapping.fieldName}"]`;
    else continue;

    const element = await page.$(selector);
    if (!element) {
      missing.push(mapping.fieldName);
      continue;
    }

    const value = await element.evaluate((el) => el.value || "");
    if (!value || !value.trim()) {
      missing.push(mapping.fieldName);
    }
  }

  return missing;
}

/**
 * Submit application (with confirmation check)
 */
export async function submitApplication(page, submitSelectors = []) {
  const defaultSelectors = [
    'button[type="submit"]',
    'input[type="submit"]',
    'button:has-text("Apply")',
    'button:has-text("Submit")',
    'button:has-text("Submit Application")',
    '[data-testid*="submit"]',
    '[data-testid*="apply"]',
  ];

  const selectors = submitSelectors.length ? submitSelectors : defaultSelectors;

  for (const selector of selectors) {
    const button = await page.$(selector);
    if (button && (await button.isVisible()) && (await button.isEnabled())) {
      await button.click();
      // Wait for navigation or confirmation
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      return { submitted: true, selector };
    }
  }

  return { submitted: false, error: "Submit button not found" };
}

/**
 * Check for submission confirmation
 */
export async function checkSubmissionConfirmation(page) {
  const confirmationSelectors = [
    "text=Application submitted",
    "text=Successfully applied",
    "text=Thank you for applying",
    "text=Your application has been received",
    "text=Application received",
    "[data-testid*='success']",
    ".success-message",
    ".confirmation-message",
  ];

  for (const selector of confirmationSelectors) {
    const element = await page.$(selector);
    if (element && (await element.isVisible())) {
      const text = await element.textContent();
      return { confirmed: true, message: text?.trim() };
    }
  }

  // Check URL for success indicators
  const url = page.url();
  if (url.includes("success") || url.includes("confirm") || url.includes("thank")) {
    return { confirmed: true, message: "URL indicates success" };
  }

  return { confirmed: false };
}

export default {
  detectFormFields,
  mapFieldsToProfile,
  fillFormFields,
  validateMandatoryFields,
  submitApplication,
  checkSubmissionConfirmation,
  FIELD_MAPPINGS,
};