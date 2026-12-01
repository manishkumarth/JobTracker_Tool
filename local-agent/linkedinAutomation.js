/**
 * LinkedIn Job Discovery & Easy Apply Automation
 * Uses Playwright to search LinkedIn jobs and detect Easy Apply.
 */

/**
 * Search LinkedIn jobs and extract listings
 * @param {import('playwright').Page} page - Playwright page
 * @param {string} keyword - Search keyword
 * @param {string} location - Search location
 * @param {number} maxResults - Maximum results to extract
 * @returns {Promise<Array>} Array of job objects
 */
export async function searchLinkedInJobs(page, keyword, location, maxResults = 20) {
  const jobs = [];
  const searchUrl = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(keyword)}&location=${encodeURIComponent(location)}&f_TPR=r86400&sortBy=DD`;

  try {
    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);

    // Wait for job cards to load
    await page.waitForSelector(".job-card-container, .jobs-search-results__list-item, .base-card", { timeout: 15000 }).catch(() => {});

    // Scroll to load more jobs
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollBy(0, 800));
      await page.waitForTimeout(1000);
    }

    // Extract job cards
    const jobCards = await page.$$(".job-card-container, .jobs-search-results__list-item, .base-card, [data-job-id]");

    for (let i = 0; i < Math.min(jobCards.length, maxResults); i++) {
      const card = jobCards[i];
      try {
        // Click the job card to load details
        await card.click();
        await page.waitForTimeout(1500);

        // Extract job details from the detail panel
        const job = await extractJobDetails(page, keyword, location);
        if (job && job.title) {
          jobs.push(job);
        }
      } catch (err) {
        console.error(`[LinkedIn] Error extracting job ${i}:`, err.message);
      }
    }

    console.log(`[LinkedIn] Found ${jobs.length} jobs for "${keyword}" in "${location}"`);
    return jobs;
  } catch (err) {
    console.error(`[LinkedIn] Search failed:`, err.message);
    return jobs;
  }
}

/**
 * Extract job details from the LinkedIn job detail panel
 */
async function extractJobDetails(page, keyword, location) {
  try {
    // Job title
    const titleEl = await page.$(".job-details-jobs-unified-top-card__job-title, .top-card-layout__title, h1, .jobs-unified-top-card__job-title");
    const title = titleEl ? (await titleEl.textContent())?.trim() : "";

    // Company
    const companyEl = await page.$(".job-details-jobs-unified-top-card__company-name, .top-card-layout__first-subtitle, .jobs-unified-top-card__company-name");
    const company = companyEl ? (await companyEl.textContent())?.trim() : "";

    // Location
    const locationEl = await page.$(".job-details-jobs-unified-top-card__primary-description, .top-card-layout__second-subtitle, .jobs-unified-top-card__bullet");
    const jobLocation = locationEl ? (await locationEl.textContent())?.trim() : location;

    // Job URL
    const url = page.url();

    // Job ID from URL
    const jobIdMatch = url.match(/\/jobs\/view\/(\d+)/);
    const portalJobId = jobIdMatch ? jobIdMatch[1] : null;

    // Description
    const descEl = await page.$(".jobs-description__content, .description__text, .jobs-box__html-content");
    const description = descEl ? (await descEl.textContent())?.trim().slice(0, 5000) : "";

    // Check for Easy Apply
    const easyApplyBtn = await page.$('button:has-text("Easy Apply"), button[aria-label*="Easy Apply"], .jobs-apply-button--top-card button:has-text("Easy Apply")');
    const hasEasyApply = !!easyApplyBtn;

    // Check for external apply
    const applyBtn = await page.$('button:has-text("Apply"), a:has-text("Apply on company website"), button:has-text("Apply on company website")');
    const hasExternalApply = !!applyBtn && !hasEasyApply;

    // Required skills (extract from description)
    const requiredSkills = extractSkillsFromText(description + " " + title);

    // Experience required
    const experienceMatch = description.match(/(\d+)\+?\s*(?:to\s*\d+)?\s*years?\s*(?:of\s*)?experience/i);
    const experienceRequired = experienceMatch ? experienceMatch[0] : "";

    // Salary
    const salaryMatch = description.match(/(?:₹|Rs\.?|INR|LPA|Lakhs?|lakhs?)\s*[\d,.-]+\s*(?:to|-)?\s*[\d,.-]*\s*(?:LPA|lakhs?|per\s*annum|CTC)?/i);
    const salary = salaryMatch ? salaryMatch[0] : "";

    // Work mode
    let workMode = "";
    if (/remote/i.test(description) || /remote/i.test(jobLocation)) workMode = "Remote";
    else if (/hybrid/i.test(description)) workMode = "Hybrid";
    else if (/on-site|onsite|on site/i.test(description)) workMode = "On-site";

    // Posted date
    const postedEl = await page.$(".jobs-unified-top-card__posted-date, .job-details-jobs-unified-top-card__posted-date");
    const postedText = postedEl ? (await postedEl.textContent())?.trim() : "";
    const postedDate = parsePostedDate(postedText);

    return {
      portal: "linkedin",
      portalJobId,
      url,
      title,
      company,
      location: jobLocation,
      workMode,
      employmentType: "Full-time",
      salary,
      experienceRequired,
      description,
      requiredSkills,
      postedDate,
      hasEasyApply,
      hasExternalApply,
      searchQuery: keyword,
    };
  } catch (err) {
    console.error("[LinkedIn] Error extracting job details:", err.message);
    return null;
  }
}

/**
 * Extract skills from text using keyword matching
 */
function extractSkillsFromText(text) {
  const skillKeywords = [
    "React", "Angular", "Vue", "Node.js", "Express", "MongoDB", "PostgreSQL", "MySQL",
    "JavaScript", "TypeScript", "Python", "Java", "C++", "C#", "Go", "Rust",
    "AWS", "Azure", "GCP", "Docker", "Kubernetes", "CI/CD", "Jenkins",
    "HTML", "CSS", "SASS", "Tailwind", "Bootstrap",
    "Redux", "Next.js", "Nuxt.js", "GraphQL", "REST", "API",
    "Git", "GitHub", "GitLab", "Jira", "Agile", "Scrum",
    "Machine Learning", "AI", "Data Science", "TensorFlow", "PyTorch",
    "React Native", "Flutter", "Swift", "Kotlin",
    "Spring Boot", "Django", "Flask", "FastAPI", "Laravel",
    "Redis", "Elasticsearch", "Kafka", "RabbitMQ",
    "Microservices", "Serverless", "Lambda",
  ];

  const found = [];
  const lowerText = text.toLowerCase();
  for (const skill of skillKeywords) {
    if (lowerText.includes(skill.toLowerCase())) {
      found.push(skill);
    }
  }
  return [...new Set(found)];
}

/**
 * Parse LinkedIn posted date text to a Date
 */
function parsePostedDate(text) {
  if (!text) return null;
  const now = new Date();
  const lower = text.toLowerCase();

  if (lower.includes("today") || lower.includes("just now")) return now;
  if (lower.includes("yesterday")) return new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const daysMatch = lower.match(/(\d+)\s*day/);
  if (daysMatch) return new Date(now.getTime() - parseInt(daysMatch[1]) * 24 * 60 * 60 * 1000);

  const weeksMatch = lower.match(/(\d+)\s*week/);
  if (weeksMatch) return new Date(now.getTime() - parseInt(weeksMatch[1]) * 7 * 24 * 60 * 60 * 1000);

  const monthsMatch = lower.match(/(\d+)\s*month/);
  if (monthsMatch) return new Date(now.getTime() - parseInt(monthsMatch[1]) * 30 * 24 * 60 * 60 * 1000);

  return null;
}

/**
 * Apply to a LinkedIn job using Easy Apply
 * @param {import('playwright').Page} page - Playwright page
 * @param {Object} job - Job object
 * @param {Object} profile - Candidate profile
 * @param {string} resumePath - Path to resume file
 * @returns {Promise<Object>} Application result
 */
export async function applyLinkedInEasyApply(page, job, profile, resumePath) {
  const result = { success: false, steps: [], error: null };

  try {
    // Navigate to job page
    await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(2000);

    // Click Easy Apply button
    const easyApplyBtn = await page.$('button:has-text("Easy Apply"), button[aria-label*="Easy Apply"]');
    if (!easyApplyBtn) {
      result.error = "Easy Apply button not found";
      return result;
    }

    await easyApplyBtn.click();
    await page.waitForTimeout(2000);
    result.steps.push("Clicked Easy Apply");

    // Handle multi-step form
    let stepCount = 0;
    const maxSteps = 10;

    while (stepCount < maxSteps) {
      stepCount++;
      await page.waitForTimeout(1000);

      // Check if we're done (success message)
      const successMsg = await page.$('text=Your application was sent, text=Application submitted, text=Application sent');
      if (successMsg) {
        result.success = true;
        result.steps.push("Application submitted successfully");
        break;
      }

      // Fill form fields on current step
      await fillLinkedInFormStep(page, profile, resumePath, result);

      // Click Next or Review or Submit
      const nextBtn = await page.$('button:has-text("Next"), button:has-text("Review"), button[aria-label="Continue to next step"]');
      const submitBtn = await page.$('button:has-text("Submit application"), button:has-text("Submit")');
      const reviewBtn = await page.$('button:has-text("Review")');

      if (submitBtn && (await submitBtn.isVisible())) {
        await submitBtn.click();
        result.steps.push("Clicked Submit");
        await page.waitForTimeout(3000);

        // Check for success
        const success = await page.$('text=Your application was sent, text=Application submitted, text=Application sent');
        if (success) {
          result.success = true;
          result.steps.push("Application submitted successfully");
        }
        break;
      } else if (reviewBtn && (await reviewBtn.isVisible())) {
        await reviewBtn.click();
        result.steps.push("Clicked Review");
      } else if (nextBtn && (await nextBtn.isVisible())) {
        await nextBtn.click();
        result.steps.push("Clicked Next");
      } else {
        // No more buttons - might be stuck
        result.error = "No Next/Submit/Review button found";
        break;
      }
    }

    if (!result.success && !result.error) {
      result.error = "Max steps reached without submission";
    }
  } catch (err) {
    result.error = err.message;
    console.error("[LinkedIn] Easy Apply error:", err.message);
  }

  return result;
}

/**
 * Fill form fields on a LinkedIn Easy Apply step
 */
async function fillLinkedInFormStep(page, profile, resumePath, result) {
  // Upload resume
  const fileInput = await page.$('input[type="file"]');
  if (fileInput && resumePath) {
    try {
      await fileInput.setInputFiles(resumePath);
      result.steps.push("Uploaded resume");
      await page.waitForTimeout(1000);
    } catch (err) {
      result.steps.push(`Resume upload failed: ${err.message}`);
    }
  }

  // Fill text inputs
  const textInputs = await page.$$('input[type="text"], input[type="tel"], input[type="email"], input[type="number"]');
  for (const input of textInputs) {
    try {
      const label = await input.evaluate((el) => {
        const labelEl = el.labels?.[0] || el.closest("label") || el.parentElement?.querySelector("label, span");
        return labelEl?.textContent?.trim() || el.placeholder || el.name || "";
      });

      const currentValue = await input.inputValue();
      if (currentValue) continue; // Already filled

      let value = "";
      const lowerLabel = label.toLowerCase();

      if (lowerLabel.includes("phone") || lowerLabel.includes("mobile")) {
        value = profile.phone || "";
      } else if (lowerLabel.includes("email")) {
        value = profile.email || "";
      } else if (lowerLabel.includes("city") || lowerLabel.includes("location")) {
        value = profile.location || "";
      } else if (lowerLabel.includes("experience") || lowerLabel.includes("years")) {
        value = profile.experience || "";
      } else if (lowerLabel.includes("current") && lowerLabel.includes("ctc")) {
        value = profile.currentCTC || "";
      } else if (lowerLabel.includes("expected") && lowerLabel.includes("ctc")) {
        value = profile.expectedCTC || "";
      } else if (lowerLabel.includes("notice")) {
        value = profile.noticePeriod || "";
      } else if (lowerLabel.includes("first name")) {
        value = (profile.name || "").split(" ")[0] || "";
      } else if (lowerLabel.includes("last name")) {
        const parts = (profile.name || "").split(" ");
        value = parts.length > 1 ? parts.slice(1).join(" ") : "";
      }

      if (value) {
        await input.fill(value);
        result.steps.push(`Filled "${label}" with "${value}"`);
      }
    } catch (err) {
      // Skip problematic fields
    }
  }

  // Handle select dropdowns
  const selects = await page.$$("select");
  for (const select of selects) {
    try {
      const label = await select.evaluate((el) => {
        const labelEl = el.labels?.[0] || el.closest("label") || el.parentElement?.querySelector("label, span");
        return labelEl?.textContent?.trim() || el.name || "";
      });

      const options = await select.$$eval("option", (opts) => opts.map((o) => ({ value: o.value, text: o.text })));
      if (options.length <= 1) continue;

      const lowerLabel = label.toLowerCase();
      let targetValue = "";

      if (lowerLabel.includes("experience")) {
        // Select closest experience option
        const expYears = parseInt(profile.experience) || 0;
        const closest = options.reduce((best, opt) => {
          const optYears = parseInt(opt.text) || 0;
          if (Math.abs(optYears - expYears) < Math.abs((parseInt(best.text) || 0) - expYears)) {
            return opt;
          }
          return best;
        }, options[1]);
        targetValue = closest.value;
      } else if (lowerLabel.includes("notice")) {
        // Select closest notice period
        const noticeDays = parseInt(profile.noticePeriod) || 30;
        const closest = options.reduce((best, opt) => {
          const optDays = parseInt(opt.text) || 0;
          if (Math.abs(optDays - noticeDays) < Math.abs((parseInt(best.text) || 0) - noticeDays)) {
            return opt;
          }
          return best;
        }, options[1]);
        targetValue = closest.value;
      } else {
        // Default to first non-empty option
        targetValue = options.find((o) => o.value && o.value !== "")?.value || options[1]?.value;
      }

      if (targetValue) {
        await select.selectOption(targetValue);
        result.steps.push(`Selected "${label}" → "${targetValue}"`);
      }
    } catch (err) {
      // Skip problematic selects
    }
  }

  // Handle radio buttons
  const radioGroups = await page.$$eval('input[type="radio"]', (radios) => {
    const groups = {};
    for (const radio of radios) {
      const name = radio.name;
      if (!groups[name]) groups[name] = [];
      groups[name].push({ value: radio.value, id: radio.id, checked: radio.checked });
    }
    return Object.entries(groups).map(([name, options]) => ({ name, options }));
  });

  for (const group of radioGroups) {
    const checked = group.options.find((o) => o.checked);
    if (checked) continue; // Already selected

    // Select "Yes" for most questions (default)
    const yesOption = group.options.find((o) => o.value.toLowerCase().includes("yes") || o.value === "true");
    if (yesOption) {
      const radio = await page.$(`input[type="radio"][name="${group.name}"][value="${yesOption.value}"]`);
      if (radio) {
        await radio.check();
        result.steps.push(`Selected "Yes" for ${group.name}`);
      }
    }
  }
}

export default {
  searchLinkedInJobs,
  applyLinkedInEasyApply,
  extractSkillsFromText,
};