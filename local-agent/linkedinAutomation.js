/**
 * LinkedIn Job Discovery, Easy Apply & External Apply Automation
 * Uses Playwright to search LinkedIn jobs, detect the apply method and apply.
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
  // No f_AL=true filter: discover BOTH Easy Apply and external "Apply on company website" jobs.
  const searchUrl = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(keyword)}&location=${encodeURIComponent(location)}&f_TPR=r86400&sortBy=DD`;

  try {
    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);

    // Close any modal overlays (sign-in prompts, etc.)
    try {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
    } catch (e) {
      // No modal
    }

    // Try to close sign-in modal
    try {
      const closeBtn = await page.$('button[aria-label="Dismiss"], .modal__dismiss, button.modal__dismiss, [data-test-modal-close-btn]');
      if (closeBtn) {
        await closeBtn.click();
        await page.waitForTimeout(500);
      }
    } catch (e) {
      // No modal
    }

    // Wait for job cards to load
    await page.waitForSelector(".job-card-container, .jobs-search-results__list-item, .base-card, [data-job-id]", { timeout: 15000 }).catch(() => {});

    // Scroll to load more jobs
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollBy(0, 800));
      await page.waitForTimeout(1000);
    }

    // Close any modal overlays that might be blocking
    try {
      const closeBtn = await page.$('button[aria-label="Dismiss"], button:has-text("Dismiss"), .modal__dismiss, button.modal__dismiss');
      if (closeBtn) {
        await closeBtn.click();
        await page.waitForTimeout(500);
      }
    } catch (e) {
      // No modal to close
    }

    // Extract job cards without clicking (read from the card itself)
    const jobCards = await page.$$(".job-card-container, .jobs-search-results__list-item, .base-card, [data-job-id], .job-card-list__entity-lockup");

    for (let i = 0; i < Math.min(jobCards.length, maxResults); i++) {
      const card = jobCards[i];
      try {
        const job = await extractJobFromCard(card, keyword, location);
        if (job && job.title) {
          jobs.push(job);
        }
      } catch (err) {
        console.error(`[LinkedIn] Error extracting job ${i}:`, err.message);
      }
    }

    // If no jobs found from cards, try extracting from the page's job list
    if (jobs.length === 0) {
      const extractedJobs = await page.evaluate(({ kw, loc }) => {
        const results = [];
        // Try multiple selectors for job cards
        const selectors = [
          ".job-card-container",
          ".jobs-search-results__list-item",
          ".base-card",
          "[data-job-id]",
          ".job-card-list__entity-lockup",
        ];

        for (const selector of selectors) {
          const cards = document.querySelectorAll(selector);
          if (cards.length > 0) {
            cards.forEach((card) => {
              try {
                const titleEl = card.querySelector(".job-card-list__title, .base-search-card__title, h3, .job-card-container__link");
                const title = titleEl?.textContent?.trim() || "";

                const companyEl = card.querySelector(".job-card-container__company-name, .base-search-card__subtitle, .job-card-list__company-name");
                const company = companyEl?.textContent?.trim() || "";

                const locationEl = card.querySelector(".job-card-container__metadata-item, .job-card-list__location, .base-search-card__metadata");
                const jobLocation = locationEl?.textContent?.trim() || loc;

                const linkEl = card.querySelector("a[href*='/jobs/view/'], a.base-card__full-link");
                const url = linkEl?.href || "";

                const jobIdMatch = url.match(/\/jobs\/view\/(\d+)/);
                const portalJobId = jobIdMatch ? jobIdMatch[1] : null;

                // Check for Easy Apply badge
                const easyApplyEl = card.querySelector(".job-card-container__apply-method, [data-easy-apply]");
                const hasEasyApply = easyApplyEl?.textContent?.toLowerCase().includes("easy apply") || false;

                if (title) {
                  results.push({
                    portal: "linkedin",
                    portalJobId,
                    url,
                    title,
                    company,
                    location: jobLocation,
                    workMode: "",
                    employmentType: "Full-time",
                    salary: "",
                    experienceRequired: "",
                    description: "",
                    requiredSkills: [],
                    postedDate: null,
                    hasEasyApply,
                    hasExternalApply: !hasEasyApply,
                    searchQuery: kw,
                  });
                }
              } catch (e) {
                // Skip
              }
            });
            break; // Found cards with this selector, stop trying others
          }
        }
        return results;
      }, { kw: keyword, loc: location });

      jobs.push(...extractedJobs);
    }

    console.log(`[LinkedIn] Found ${jobs.length} jobs for "${keyword}" in "${location}"`);
    return jobs;
  } catch (err) {
    console.error(`[LinkedIn] Search failed:`, err.message);
    return jobs;
  }
}

/**
 * Extract job details from a LinkedIn job card element
 */
async function extractJobFromCard(card, keyword, location) {
  try {
    const title = await card.$eval(
      ".job-card-list__title, .base-search-card__title, h3, .job-card-container__link, a.job-card-list__title",
      (el) => el?.textContent?.trim() || ""
    ).catch(() => "");

    const company = await card.$eval(
      ".job-card-container__company-name, .base-search-card__subtitle, .job-card-list__company-name, .job-card-container__primary-description",
      (el) => el?.textContent?.trim() || ""
    ).catch(() => "");

    const jobLocation = await card.$eval(
      ".job-card-container__metadata-item, .job-card-list__location, .base-search-card__metadata, .job-card-container__metadata-wrapper",
      (el) => el?.textContent?.trim() || ""
    ).catch(() => location);

    const linkEl = await card.$('a[href*="/jobs/view/"], a.base-card__full-link');
    const url = linkEl ? await linkEl.getAttribute("href") : "";
    const fullUrl = url ? (url.startsWith("http") ? url : `https://www.linkedin.com${url}`) : "";

    const jobIdMatch = fullUrl.match(/\/jobs\/view\/(\d+)/);
    const portalJobId = jobIdMatch ? jobIdMatch[1] : null;

    // Check for Easy Apply
    const cardText = await card.textContent();
    const hasEasyApply = cardText?.toLowerCase().includes("easy apply") || false;

    if (!title) return null;

    return {
      portal: "linkedin",
      portalJobId,
      url: fullUrl,
      title,
      company,
      location: jobLocation,
      workMode: "",
      employmentType: "Full-time",
      salary: "",
      experienceRequired: "",
      description: "",
      requiredSkills: [],
      postedDate: null,
      hasEasyApply,
      hasExternalApply: !hasEasyApply,
      searchQuery: keyword,
    };
  } catch (err) {
    return null;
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

// ──────────────────────────────────────────────────────────────────────────────
// Application automation helpers (thinking, detection, form filling)
// ──────────────────────────────────────────────────────────────────────────────

const CHALLENGE_PATTERNS = [
  { re: /captcha verification/i, label: "CAPTCHA" },
  { re: /solve (?:the )?captcha|complete (?:the )?captcha|enter (?:the )?(?:captcha|characters shown)/i, label: "CAPTCHA" },
  { re: /i'?m not a robot/i, label: "CAPTCHA" },
  { re: /verify (?:that )?you are (?:a )?human/i, label: "human verification" },
  { re: /confirm you are human/i, label: "human verification" },
  { re: /security check/i, label: "security check" },
  { re: /enter (?:the )?(?:otp|one[- ]time|verification code)/i, label: "OTP verification" },
  { re: /we(?:'ve| have) sent (?:a |an )?(?:verification code|otp|one[- ]time)/i, label: "OTP verification" },
  { re: /verify your identity/i, label: "identity verification" },
  { re: /two[- ]factor|\b2fa\b/i, label: "two-factor authentication" },
  { re: /unusual (?:activity|login)/i, label: "unusual login check" },
];

const CONFIRM_PATTERNS = [
  /your application was sent/i,
  /application (?:was |has been )?submitted/i,
  /application sent/i,
  /thank(?:s| you) for applying/i,
  /application received/i,
  /we(?:'ve| have) received your application/i,
  /successfully applied/i,
  /applied successfully/i,
  /application completed/i,
  /your application is on its way/i,
];

function createThinker(options, thoughts) {
  return function think(step, message) {
    const entry = { step, message, at: new Date().toISOString() };
    thoughts.push(entry);
    try {
      options?.onThought?.(entry);
    } catch (e) {
      // ignore callback errors
    }
  };
}

function makeResult(job, applyMethod) {
  return {
    success: false,
    status: "FAILED",
    confirmation: null,
    error: null,
    steps: [],
    thoughts: [],
    applyMethod: applyMethod || job?.applyMethod || "unknown",
    applyUrl: job?.url || "",
  };
}

async function isVisible(element) {
  try {
    return await element.isVisible();
  } catch (e) {
    return false;
  }
}

async function firstVisible(page, selectors) {
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first();
      if (await loc.isVisible({ timeout: 400 }).catch(() => false)) return loc;
    } catch (e) {
      // try next selector
    }
  }
  return null;
}

/**
 * Skydive-style visual cursor. Injects a small, click-through cursor overlay
 * into the page and glides it to the target before every click. The real
 * Playwright mouse is also moved to the same point so hover states fire.
 */
function installCursorInPage() {
  if (window.__jobtrackrCursorState && window.__jobtrackrCursorState.host?.isConnected) {
    return true;
  }

  const host = document.createElement("div");
  host.id = "jobtrackr-cursor-host";
  host.style.cssText = "position:fixed;inset:0;width:0;height:0;pointer-events:none;z-index:2147483647;";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .jt-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 2147483647; }
      .jt-cursor {
        position: fixed; left: 0; top: 0; width: 26px; height: 26px;
        pointer-events: none; will-change: transform;
        filter: drop-shadow(0 3px 5px rgba(0, 0, 0, 0.38));
      }
      .jt-cursor svg { width: 26px; height: 26px; display: block; transition: transform 0.12s ease; transform-origin: 3px 3px; }
      .jt-cursor.pressed svg { transform: scale(0.82); }
      .jt-label {
        position: absolute; left: 21px; top: 22px; max-width: 260px;
        padding: 6px 10px; border-radius: 8px;
        background: linear-gradient(135deg, #4f46e5, #6366f1);
        color: #ffffff; font: 600 12px/1.25 "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.32);
        opacity: 0; transform: translateY(-4px);
        transition: opacity 0.16s ease, transform 0.16s ease;
      }
      .jt-label.show { opacity: 1; transform: translateY(0); }
      .jt-ripple {
        position: fixed; left: 0; top: 0; width: 42px; height: 42px;
        margin: -21px 0 0 -21px; border-radius: 50%;
        border: 2px solid rgba(99, 102, 241, 0.95);
        background: rgba(99, 102, 241, 0.2);
        opacity: 0; transform: scale(0.3);
      }
      .jt-ripple.pulse { animation: jt-click-pulse 0.42s ease-out; }
      @keyframes jt-click-pulse {
        0% { opacity: 0.95; transform: scale(0.35); }
        100% { opacity: 0; transform: scale(1.55); }
      }
    </style>
    <div class="jt-layer">
      <div class="jt-ripple"></div>
      <div class="jt-cursor">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 2.2 L3 19.2 L8.2 14.3 L11.8 21.6 L14.9 20.1 L11.2 13.1 L18 13.1 Z"
                fill="#ffffff" stroke="#111827" stroke-width="1.6" stroke-linejoin="round" />
          <circle cx="16.8" cy="5.4" r="2.1" fill="#6366f1" />
        </svg>
        <div class="jt-label"></div>
      </div>
    </div>
  `;
  // Prefer a constructed stylesheet: it keeps working on sites whose Content
  // Security Policy blocks inline <style> elements. Keep the inline <style> as fallback.
  try {
    const styleEl = shadow.querySelector("style");
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styleEl.textContent);
    shadow.adoptedStyleSheets = [sheet];
    styleEl.remove();
  } catch (e) {
    // inline <style> remains
  }
  (document.documentElement || document.body).appendChild(host);

  window.__jobtrackrCursorState = {
    host,
    cursor: shadow.querySelector(".jt-cursor"),
    label: shadow.querySelector(".jt-label"),
    ripple: shadow.querySelector(".jt-ripple"),
    pos: null,
    moves: 0,
    labelTimer: null,
  };
  return true;
}

/**
 * Glide the visual cursor to a Locator / ElementHandle. Returns true if the
 * cursor was moved, false for hidden or missing targets (callers still click).
 */
async function glideCursor(page, target, options = {}) {
  const { label = "", duration = 460 } = options;
  if (!page || page.isClosed() || !target) return false;

  let box = null;
  try {
    await target.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
    box = await target.boundingBox().catch(() => null);
  } catch (e) {
    box = null;
  }
  if (!box || box.width <= 0 || box.height <= 0) return false;

  try {
    await page.evaluate(installCursorInPage);
    const moved = await page.evaluate(
      async ({ rawX, rawY, labelText, moveDuration }) => {
        const state = window.__jobtrackrCursorState;
        if (!state) return false;

        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        const tx = Math.max(2, Math.min(rawX, vw - 2));
        const ty = Math.max(2, Math.min(rawY, vh - 2));
        const from = state.pos || { x: Math.round(vw / 2), y: Math.round(vh / 2) };

        if (state.labelTimer) {
          clearTimeout(state.labelTimer);
          state.labelTimer = null;
        }
        if (labelText) {
          state.label.textContent = labelText;
          state.label.classList.add("show");
        } else {
          state.label.classList.remove("show");
        }

        const applyPosition = (x, y) => {
          state.cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
          state.ripple.style.left = `${x}px`;
          state.ripple.style.top = `${y}px`;
          state.pos = { x, y };
        };

        state.moves += 1;

        if (document.hidden || moveDuration <= 0) {
          applyPosition(tx, ty);
        } else {
          await new Promise((resolve) => {
            const startedAt = performance.now();
            const distance = Math.hypot(tx - from.x, ty - from.y);
            const travel = Math.min(moveDuration, Math.max(140, distance * 0.85));
            const step = (now) => {
              const t = Math.min(1, (now - startedAt) / travel);
              const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
              // Slight arc makes the movement feel like a hand, not a straight teleport.
              const arc = Math.sin(Math.PI * t) * Math.min(28, distance * 0.08);
              applyPosition(
                from.x + (tx - from.x) * eased,
                from.y + (ty - from.y) * eased - arc
              );
              if (t < 1) requestAnimationFrame(step);
              else {
                applyPosition(tx, ty);
                resolve();
              }
            };
            requestAnimationFrame(step);
          });
        }

        if (labelText) {
          state.labelTimer = setTimeout(() => {
            state.label.classList.remove("show");
          }, 1800);
        }
        return true;
      },
      {
        rawX: box.x + box.width / 2,
        rawY: box.y + box.height / 2,
        labelText: label,
        moveDuration: duration,
      }
    );
    return Boolean(moved);
  } catch (e) {
    return false;
  }
}

async function pressCursor(page) {
  try {
    await page.evaluate(() => {
      const state = window.__jobtrackrCursorState;
      if (!state || !state.pos) return;
      state.ripple.classList.remove("pulse");
      // Force reflow so the animation restarts on rapid consecutive clicks.
      void state.ripple.offsetWidth;
      state.ripple.style.left = `${state.pos.x}px`;
      state.ripple.style.top = `${state.pos.y}px`;
      state.ripple.classList.add("pulse");
      state.cursor.classList.add("pressed");
      setTimeout(() => state.cursor.classList.remove("pressed"), 150);
    });
  } catch (e) {
    // The overlay is decorative; clicking still proceeds.
  }
}

/**
 * Move the visible cursor to the target, click it, and show a press ripple.
 * Falls back to a normal Playwright click when the overlay cannot be drawn.
 */
async function clickWithCursor(page, target, options = {}) {
  const { label = "", duration = 460, timeout = 6000, force = false, afterClick = 220 } = options;
  const moved = await glideCursor(page, target, { label, duration });

  if (moved) {
    try {
      // Move the real (invisible) pointer too so :hover handlers run.
      const box = await target.boundingBox().catch(() => null);
      if (box) {
        const point = await page.evaluate(
          ({ x, y }) => ({
            x: Math.max(2, Math.min(x, (window.innerWidth || 1280) - 2)),
            y: Math.max(2, Math.min(y, (window.innerHeight || 720) - 2)),
          }),
          { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        );
        await page.mouse.move(point.x, point.y, { steps: 8 }).catch(() => {});
      }
    } catch (e) {
      // hover movement is best-effort
    }
    await page.waitForTimeout(70).catch(() => {});
    await pressCursor(page);
  }

  let clicked = true;
  try {
    await target.click({ timeout, force });
  } catch (e) {
    try {
      await target.click({ timeout: 3500, force: true });
    } catch (e2) {
      clicked = false;
    }
  }

  if (afterClick > 0) await page.waitForTimeout(afterClick).catch(() => {});
  return { moved, clicked };
}

async function bodyText(target) {
  try {
    return (await target.locator("body").innerText({ timeout: 3000 })) || "";
  } catch (e) {
    return "";
  }
}

async function dismissModals(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);
  } catch (e) {
    // no modal
  }
  try {
    const closeBtn = await firstVisible(page, [
      'button[aria-label="Dismiss"]',
      'button:has-text("Dismiss")',
      ".modal__dismiss",
      "button.modal__dismiss",
      "button[data-test-modal-close-btn]",
      'button[aria-label="Close"]',
    ]);
    if (closeBtn) {
      await closeBtn.click().catch(() => {});
      await page.waitForTimeout(400);
    }
  } catch (e) {
    // no modal
  }
}

/**
 * Detect CAPTCHA / OTP / login walls / security checkpoints that must not be bypassed.
 */
async function detectChallenge(page) {
  const url = page.url() || "";
  if (/\/authwall|\/login|\/checkpoint|\/challenge/i.test(url)) {
    return "Login or security checkpoint required";
  }

  try {
    const otpInputs = await page.$$(
      'input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[placeholder*="otp" i], input[name*="verification" i], input[id*="verification" i]'
    );
    for (const input of otpInputs) {
      if (await isVisible(input)) return "Verification code / OTP required";
    }
  } catch (e) {
    // ignore
  }

  try {
    const passwordInputs = await page.$$('input[type="password"]');
    for (const input of passwordInputs) {
      if (await isVisible(input)) return "Login required (password form detected)";
    }
  } catch (e) {
    // ignore
  }

  try {
    // Only treat a CAPTCHA as present when its frame/element is actually visible
    // (invisible reCAPTCHA/reCAPTCHA-v3 badges appear in many normal footers).
    for (const frame of page.frames()) {
      if (!/captcha|recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(frame.url() || "")) continue;
      try {
        const frameEl = await frame.frameElement();
        if (frameEl && (await isVisible(frameEl))) return "CAPTCHA verification required";
      } catch (e) {
        // cross-origin frame not attached
      }
    }

    const captchaEl = await page.$(
      'iframe[src*="captcha" i]:visible, iframe[src*="recaptcha" i]:visible, iframe[src*="hcaptcha" i]:visible, iframe[src*="turnstile" i]:visible, .g-recaptcha:visible, #captcha:visible'
    );
    if (captchaEl && (await isVisible(captchaEl))) return "CAPTCHA verification required";
  } catch (e) {
    // ignore
  }

  const text = (await bodyText(page)).slice(0, 6000);
  for (const { re, label } of CHALLENGE_PATTERNS) {
    if (re.test(text)) return `${label} required`;
  }
  if (/sign in to (?:apply|continue)|log in to (?:apply|continue)|create an account to (?:apply|continue)/i.test(text)) {
    return "Login required to continue";
  }
  return null;
}

/**
 * Detect a genuine submission confirmation. Without this the agent must never
 * report SUBMITTED.
 * scope="dialog" checks LinkedIn modals/toasts only (so text in the job
 * description cannot fake a confirmation); scope="body" checks the whole page
 * for external company sites and confirmation URLs.
 */
async function detectConfirmation(target, scope = "body") {
  const url = target.url() || "";
  if (/thank[-_]?you|application[-_]?(?:submitted|success|complete)|applied[-_]?success/i.test(url)) {
    return "Application submitted";
  }
  let text = "";
  if (scope === "dialog") {
    text = await target
      .evaluate(() =>
        Array.from(document.querySelectorAll('[role="dialog"], .artdeco-modal, [data-test-modal], .artdeco-toast-item'))
          .map((el) => el.innerText || el.textContent || "")
          .join("\n")
      )
      .catch(() => "");
    text = text.slice(0, 4000);
  } else {
    text = (await bodyText(target)).slice(0, 8000);
  }
  for (const re of CONFIRM_PATTERNS) {
    const match = text.match(re);
    if (match) return match[0];
  }
  return null;
}

async function findEasyApplyButton(page) {
  return firstVisible(page, [
    'button.jobs-apply-button:has-text("Easy Apply")',
    'button:has-text("Easy Apply")',
    'button[aria-label*="Easy Apply" i]',
    'a:has-text("Easy Apply")',
  ]);
}

async function findExternalApplyControl(page) {
  return firstVisible(page, [
    'button:has-text("Apply on company website")',
    'a:has-text("Apply on company website")',
    '[aria-label*="Apply on company website" i]',
    'button:has-text("Apply on company site")',
    'a:has-text("Apply on company site")',
    'button:has-text("Apply externally")',
    'a:has-text("Apply externally")',
    'button.jobs-apply-button:not(:has-text("Easy Apply"))',
    'a.jobs-apply-button:not(:has-text("Easy Apply"))',
  ]);
}

async function askAI(options, payload) {
  if (typeof options?.askQuestion !== "function") return null;
  try {
    const answer = await options.askQuestion(payload);
    if (typeof answer === "string" && answer.trim()) return answer.trim();
  } catch (e) {
    // fall through to manual fallback
  }
  return null;
}

async function describeField(element) {
  try {
    return await element.evaluate((node) => {
      const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
      const id = node.getAttribute("id");
      let label = "";
      if (id) {
        try {
          const lbl = node.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`);
          if (lbl) label = clean(lbl.textContent);
        } catch (e) {
          // ignore invalid selector
        }
      }
      if (!label) {
        const wrapping = node.closest("label");
        if (wrapping) label = clean(wrapping.textContent);
      }
      if (!label) {
        const parent = node.parentElement;
        const parentLabel = parent?.querySelector("label, legend, .label, [class*='label']");
        if (parentLabel && parentLabel !== node) label = clean(parentLabel.textContent);
      }
      if (!label) label = clean(node.getAttribute("aria-label"));
      if (!label) label = clean(node.getAttribute("placeholder"));
      if (!label) label = clean(node.getAttribute("name"));
      return {
        label: label.slice(0, 200),
        name: node.getAttribute("name") || "",
        id: node.getAttribute("id") || "",
        type: (node.getAttribute("type") || "").toLowerCase(),
        required: node.hasAttribute("required") || node.getAttribute("aria-required") === "true",
        autocomplete: node.getAttribute("autocomplete") || "",
      };
    });
  } catch (e) {
    return { label: "", name: "", id: "", type: "", required: false, autocomplete: "" };
  }
}

/**
 * Map a form field to real candidate profile data. Never invents values.
 */
function knownFieldValue(label, name, type, profile) {
  const text = `${label} ${name}`.toLowerCase();
  const has = (...words) => words.some((word) => text.includes(word));
  const fullName = (profile.name || "").trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  const first = parts[0] || "";
  const last = parts.length > 1 ? parts.slice(1).join(" ") : "";

  if (type === "email" || has("e-mail", "email")) return profile.email || "";
  if (type === "tel" || has("phone", "mobile", "contact number", "whatsapp")) return profile.phone || "";
  if (has("first name", "firstname", "given name", "fname")) return first;
  if (has("last name", "lastname", "surname", "family name", "lname")) return last;
  if (has("full name", "candidate name", "legal name") || (label.toLowerCase() === "name" && !has("company", "user", "middle"))) {
    return fullName;
  }
  if (has("current company", "present company", "current employer", "company name", "organization", "organisation") && !has("cover letter")) {
    return profile.currentCompany || "";
  }
  if (has("current ctc", "current salary", "present salary", "current compensation")) return profile.currentCTC || "";
  if (has("expected ctc", "expected salary", "expected compensation", "salary expectation")) return profile.expectedCTC || "";
  if (has("notice period", "notice")) return profile.noticePeriod || "";
  if (has("linkedin")) return profile.linkedin || "";
  if (has("github")) return profile.github || "";
  if (has("portfolio", "website", "personal site")) return profile.portfolio || "";
  if (has("total experience", "years of experience", "work experience", "experience") && !has("company")) {
    return profile.experience || "";
  }
  if (has("location", "city", "current address")) return profile.location || "";
  if (has("education", "qualification", "degree", "university", "college")) return profile.education || "";
  return "";
}

/**
 * Fill text inputs, textareas, resume upload, selects, radios and consents.
 * Unknown fields are answered through the backend AI endpoint (askQuestion).
 * If nothing is known, fields are left blank and the flow falls back to manual.
 */
async function fillFormFields(target, profile, resumePath, result, options, think, scope) {
  const record = (message, stepName = "fill") => {
    result.steps.push(message);
    think(stepName, message);
  };
  const askState = options.__askState || (options.__askState = { count: 0 });
  const maxAiQuestions = 12;
  const aiAnswer = async (payload) => {
    if (askState.count >= maxAiQuestions) return null;
    askState.count += 1;
    return askAI(options, payload);
  };

  // 1) Resume upload
  if (resumePath) {
    try {
      const fileInputs = await target.$$('input[type="file"]');
      let uploaded = false;
      for (const input of fileInputs) {
        try {
          await input.setInputFiles(resumePath);
          uploaded = true;
          await target.waitForTimeout(800);
        } catch (e) {
          // skip this input
        }
      }
      if (uploaded) record("Uploaded the selected resume file");
    } catch (e) {
      // no file inputs
    }
  }

  // 2) Text inputs & textareas
  let fields = [];
  try {
    fields = await target.$$(
      'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]):not([type="radio"]):not([type="checkbox"]):not([type="password"]), textarea'
    );
  } catch (e) {
    // ignore
  }

  for (const field of fields) {
    try {
      if (!(await isVisible(field))) continue;
      if (await field.isDisabled().catch(() => false)) continue;
      if ((await field.getAttribute("readonly")) !== null) continue;

      const info = await describeField(field);
      const currentValue = await field.inputValue().catch(() => "");
      if (currentValue && currentValue.trim()) continue;

      const tagName = await field.evaluate((node) => node.tagName).catch(() => "INPUT");
      const isTextarea = tagName === "TEXTAREA";
      const lower = `${info.label} ${info.name}`.toLowerCase();
      let value = isTextarea ? "" : knownFieldValue(info.label, info.name, info.type, profile);

      if (!value && isTextarea && /cover letter|additional information|message|summary/.test(lower)) {
        value = profile.additionalInfo || "";
      }

      if (!value) {
        const isCoverLetter = /cover letter|why (?:do you|are you|should)|motivation|additional info|message/.test(lower);
        if (isCoverLetter || info.required || info.label || info.name) {
          const answer = await aiAnswer({
            question: info.label || info.name || "Application question",
            fieldType: isTextarea ? "textarea" : info.type === "number" ? "number" : "text",
            options: [],
          });
          if (answer) {
            value = answer;
            record(`AI answered "${info.label || info.name || "question"}" → "${answer}"`, "reasoning");
          }
        }
      }

      if (value) {
        if (info.type === "number") {
          value = String(value).replace(/[^\d.]/g, "");
          if (!value) continue;
        }
        await glideCursor(target, field, {
          label: `Fill: ${info.label || info.name || "field"}`.slice(0, 48),
          duration: 280,
        });
        await field.fill(String(value));
        await target.waitForTimeout(120);
        record(`Filled "${info.label || info.name || "field"}"`);
      }
    } catch (e) {
      // skip problematic field
    }
  }

  // 3) Select dropdowns
  let selects = [];
  try {
    selects = await target.$$("select");
  } catch (e) {
    // ignore
  }

  for (const select of selects) {
    try {
      if (!(await isVisible(select))) continue;
      if (await select.isDisabled().catch(() => false)) continue;

      const info = await describeField(select);
      const currentValue = await select.inputValue().catch(() => "");
      const selectedText = await select
        .evaluate((el) => el.options[el.selectedIndex]?.textContent?.trim() || "")
        .catch(() => "");
      const isPlaceholder = /^(select|choose|please select|--|none)/i.test(selectedText);
      if (currentValue && !isPlaceholder) continue;

      const optionList = await select.$$eval("option", (opts) =>
        opts.map((o) => ({ value: o.value, text: (o.textContent || "").trim() }))
      );
      const usable = optionList.filter((o) => o.text && !/^(select|choose|please select|--|none)/i.test(o.text));
      if (!usable.length) continue;

      const labelText = `${info.label} ${info.name}`.toLowerCase();
      let choice = null;

      if (/experience|years/.test(labelText)) {
        const expYears = parseInt(profile.experience, 10) || 0;
        choice = usable.reduce((best, opt) => {
          const optYears = parseInt(opt.text, 10) || 0;
          return Math.abs(optYears - expYears) < Math.abs((parseInt(best.text, 10) || 0) - expYears) ? opt : best;
        }, usable[0]);
      } else if (/notice/.test(labelText)) {
        const noticeDays = parseInt(profile.noticePeriod, 10) || 30;
        choice = usable.reduce((best, opt) => {
          const optDays = parseInt(opt.text, 10) || 0;
          return Math.abs(optDays - noticeDays) < Math.abs((parseInt(best.text, 10) || 0) - noticeDays) ? opt : best;
        }, usable[0]);
      } else {
        const answer = await aiAnswer({
          question: info.label || info.name || "Select an option",
          fieldType: "select",
          options: usable.map((o) => o.text),
        });
        if (answer) {
          const lowerAnswer = answer.toLowerCase();
          choice = usable.find((o) => {
            const t = o.text.toLowerCase();
            return t === lowerAnswer || t.includes(lowerAnswer) || lowerAnswer.includes(t);
          });
        }
        if (!choice && scope === "easy") {
          choice = usable.find((o) => /^yes$/i.test(o.text)) || usable[0];
        }
      }

      if (choice) {
        await glideCursor(target, select, {
          label: `Select: ${info.label || info.name || "option"}`.slice(0, 48),
          duration: 280,
        });
        await select.selectOption(choice.value);
        await target.waitForTimeout(120);
        record(`Selected "${choice.text}" for "${info.label || info.name || "dropdown"}"`);
      }
    } catch (e) {
      // skip problematic select
    }
  }

  // 4) Radio groups
  try {
    const groups = await target.$$eval('input[type="radio"]', (radios) => {
      const map = {};
      let radioIndex = 0;
      for (const radio of radios) {
        const currentIndex = radioIndex++;
        const name = radio.name || radio.id;
        if (!name) continue;
        if (!map[name]) map[name] = { name, hasChecked: false, options: [] };
        if (radio.checked) map[name].hasChecked = true;
        const labelEl = radio.id
          ? radio.ownerDocument.querySelector(`label[for="${CSS.escape(radio.id)}"]`)
          : null;
        const wrapping = radio.closest("label");
        const text = (labelEl?.textContent || wrapping?.textContent || radio.value || "")
          .replace(/\s+/g, " ")
          .trim();
        map[name].options.push({ value: radio.value, text: text.slice(0, 120), id: radio.id, index: currentIndex });
      }
      return Object.values(map).filter((group) => !group.hasChecked && group.options.length);
    });

    for (const group of groups) {
      let chosen = null;
      if (scope === "easy") {
        chosen = group.options.find((o) => /^yes$/i.test(o.text) || o.value.toLowerCase() === "yes" || o.value === "true");
      }
      if (!chosen) {
        const answer = await aiAnswer({
          question: `Choose one: ${group.options.map((o) => o.text).join(" / ")}`,
          fieldType: "radio",
          options: group.options.map((o) => o.text),
        });
        if (answer) {
          const lowerAnswer = answer.toLowerCase();
          chosen = group.options.find(
            (o) =>
              o.text.toLowerCase() === lowerAnswer ||
              o.text.toLowerCase().includes(lowerAnswer) ||
              lowerAnswer.includes(o.text.toLowerCase()) ||
              o.value.toLowerCase() === lowerAnswer
          );
        }
      }
      if (!chosen && scope === "easy") chosen = group.options[0];

      if (chosen) {
        try {
          const radioLocator = target.locator('input[type="radio"]').nth(chosen.index);
          await glideCursor(target, radioLocator, {
            label: `Choose: ${chosen.text || chosen.value}`.slice(0, 48),
            duration: 280,
          });
          await pressCursor(target);
        } catch (e) {
          // cursor movement is best-effort
        }
        await target.evaluate(
          ({ name, value }) => {
            const el = Array.from(document.querySelectorAll('input[type="radio"]')).find(
              (r) => (r.name === name || r.id === name) && r.value === value
            );
            if (el) el.click();
          },
          { name: group.name, value: chosen.value }
        );
        record(`Selected "${chosen.text || chosen.value}" for "${group.name}"`);
      }
    }
  } catch (e) {
    // skip radios
  }

  // 5) Required consent checkboxes only (never pre-check optional marketing boxes)
  try {
    const boxes = await target.$$('input[type="checkbox"]');
    for (const box of boxes) {
      try {
        if (!(await isVisible(box))) continue;
        if (await box.isChecked().catch(() => false)) continue;
        const info = await box.evaluate((node) => ({
          required: node.hasAttribute("required") || node.getAttribute("aria-required") === "true",
          label: (node.closest("label")?.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 150),
        }));
        if (!info.required) continue;
        await glideCursor(target, box, {
          label: "Accept required consent",
          duration: 280,
        });
        await pressCursor(target);
        await box.check({ force: true }).catch(async () => {
          await box.click({ force: true }).catch(() => {});
        });
        await target.waitForTimeout(120);
        record(`Checked required consent "${info.label || "checkbox"}"`);
      } catch (e) {
        // skip checkbox
      }
    }
  } catch (e) {
    // skip checkboxes
  }
}

/**
 * Apply to a LinkedIn job using Easy Apply.
 * @param {import('playwright').Page} page - Playwright page
 * @param {Object} job - Job object
 * @param {Object} profile - Candidate profile
 * @param {string} resumePath - Path to resume file
 * @param {Object} [options] - { onThought, askQuestion, skipNavigation, _think }
 * @returns {Promise<Object>} Application result
 */
export async function applyLinkedInEasyApply(page, job, profile, resumePath, options = {}) {
  const thoughts = [];
  const result = makeResult(job, "easy_apply");
  const think = options._think || createThinker(options, thoughts);
  if (!options._think) result.thoughts = thoughts;

  try {
    if (!options.skipNavigation) {
      think("open_job", `Opening LinkedIn job: ${job.title || job.url}${job.company ? ` at ${job.company}` : ""}`);
      await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(2500);
      await dismissModals(page);
    }

    let challenge = await detectChallenge(page);
    if (challenge) {
      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = challenge;
      think("verification", `Paused: ${challenge}. Browser left open for you to complete it.`);
      return result;
    }

    const easyApplyBtn = await findEasyApplyButton(page);
    if (!easyApplyBtn) {
      result.status = "FAILED";
      result.error = "Easy Apply button not found";
      think("inspect", "No Easy Apply button found on this job page.");
      return result;
    }

    think("start", "Found Easy Apply button — moving the cursor there and clicking it");
    const easyClick = await clickWithCursor(page, easyApplyBtn, {
      label: "Easy Apply",
      duration: 620,
    });
    if (!easyClick.clicked) {
      result.status = "FAILED";
      result.error = "Could not click the Easy Apply button";
      think("error", "Could not click the Easy Apply button.");
      return result;
    }
    await page.waitForTimeout(2000);
    result.steps.push("Moved cursor and clicked Easy Apply");

    const sharedOptions = { ...options, __askState: { count: 0 } };
    let stepCount = 0;
    const maxSteps = 12;

    while (stepCount < maxSteps) {
      stepCount += 1;
      await page.waitForTimeout(1200);

      let confirmation = await detectConfirmation(page, "dialog");
      if (confirmation) {
        result.success = true;
        result.status = "SUBMITTED";
        result.confirmation = confirmation;
        result.error = null;
        think("submitted", `Application submitted successfully (${confirmation})`);
        return result;
      }

      challenge = await detectChallenge(page);
      if (challenge) {
        result.status = "MANUAL_ACTION_REQUIRED";
        result.error = challenge;
        think("verification", `Paused: ${challenge}. Browser left open for you to complete it.`);
        return result;
      }

      think("fill", `Filling Easy Apply form fields (step ${stepCount})`);
      await fillFormFields(page, profile, resumePath, result, sharedOptions, think, "easy");
      await page.waitForTimeout(500);

      const submitBtn = await firstVisible(page, [
        'button:has-text("Submit application")',
        'button[aria-label*="Submit application" i]',
        'button:has-text("Submit")',
      ]);
      const nextBtn = await firstVisible(page, [
        'button:has-text("Review")',
        'button[aria-label*="Review" i]',
        'button:has-text("Next")',
        'button[aria-label*="Continue to next step" i]',
        'button:has-text("Continue")',
      ]);

      if (submitBtn) {
        think("submit", "Moving the cursor to Submit application and clicking it");
        const submitClick = await clickWithCursor(page, submitBtn, {
          label: "Submit application",
          duration: 540,
        });
        if (!submitClick.clicked) {
          result.status = "FAILED";
          result.error = "Could not click the Submit application button";
          think("error", result.error);
          return result;
        }
        result.steps.push("Moved cursor and clicked Submit");
        await page.waitForTimeout(3000);

        confirmation = await detectConfirmation(page, "dialog");
        if (confirmation) {
          result.success = true;
          result.status = "SUBMITTED";
          result.confirmation = confirmation;
          result.error = null;
          think("submitted", `Application submitted successfully (${confirmation})`);
          return result;
        }

        challenge = await detectChallenge(page);
        if (challenge) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = challenge;
          think("verification", `Paused after submit: ${challenge}.`);
          return result;
        }

        result.status = "MANUAL_ACTION_REQUIRED";
        result.error = "Clicked Submit but no confirmation was detected. Please verify the application in the open browser.";
        think("manual", result.error);
        return result;
      }

      if (nextBtn) {
        const label = (await nextBtn.innerText().catch(() => "Next")).trim() || "Next";
        think("next", `Moving the cursor to "${label}" and clicking to continue`);
        const nextClick = await clickWithCursor(page, nextBtn, {
          label,
          duration: 460,
        });
        if (!nextClick.clicked) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = `Could not click "${label}". Please continue in the open browser.`;
          think("manual", result.error);
          return result;
        }
        result.steps.push(`Moved cursor and clicked ${label}`);
        await page.waitForTimeout(1500);

        const pageText = (await bodyText(page)).slice(0, 4000);
        if (
          stepCount >= 3 &&
          /please enter a valid answer|enter a valid answer|this field is required|is a required field/i.test(pageText)
        ) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error =
            "The form has required fields that could not be answered automatically. Please complete them in the open browser.";
          think("manual", result.error);
          return result;
        }
        continue;
      }

      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = "No Next/Review/Submit button found. Please complete the application in the open browser.";
      think("manual", result.error);
      return result;
    }

    result.status = "MANUAL_ACTION_REQUIRED";
    result.error = "Reached maximum form steps without a confirmed submission. Please finish in the open browser.";
    think("manual", result.error);
    return result;
  } catch (err) {
    result.error = err.message;
    result.status = "FAILED";
    think("error", `Easy Apply automation failed: ${err.message}`);
    return result;
  }
}

/**
 * Apply to an external "Apply on company website" job.
 * Opens the company site (same tab or popup), auto-fills what it can, asks the
 * backend AI for unknown fields, and only reports SUBMITTED when a confirmation
 * is detected. Otherwise the tab is left open and MANUAL_ACTION_REQUIRED is returned.
 */
export async function applyLinkedInExternalApply(page, job, profile, resumePath, options = {}) {
  const thoughts = [];
  const result = makeResult(job, "external");
  result.applyUrl = job.url || "";
  const think = options._think || createThinker(options, thoughts);
  if (!options._think) result.thoughts = thoughts;

  try {
    if (!options.skipNavigation) {
      think("open_job", `Opening LinkedIn job: ${job.title || job.url}${job.company ? ` at ${job.company}` : ""}`);
      await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(2500);
      await dismissModals(page);
    }

    let challenge = await detectChallenge(page);
    if (challenge) {
      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = challenge;
      think("verification", `Paused: ${challenge}. Browser left open for you to complete it.`);
      return result;
    }

    const externalControl = await findExternalApplyControl(page);
    if (!externalControl) {
      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = "Apply button not found on the job page. Browser left open for manual action.";
      think("manual", result.error);
      return result;
    }

    think("external", "Moving the cursor to 'Apply on company website' and clicking it — opening the company's application page");
    const context = page.context();
    let target = page;
    const popupPromise = context.waitForEvent("page", { timeout: 12000 }).catch(() => null);
    const externalClick = await clickWithCursor(page, externalControl, {
      label: "Apply on company website",
      duration: 620,
    });
    if (!externalClick.clicked) {
      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = "Could not click the company website apply button. Browser left open for manual action.";
      think("manual", result.error);
      return result;
    }
    const popup = await popupPromise;
    await page.waitForTimeout(1000);
    if (popup) target = popup;
    await target.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
    await target.waitForTimeout(2500);
    result.applyUrl = target.url() || result.applyUrl;
    result.steps.push("Opened company application page");
    think("external_opened", `Company application page loaded: ${result.applyUrl}`);

    const sharedOptions = { ...options, __askState: { count: 0 } };
    let stepCount = 0;
    const maxSteps = 8;

    while (stepCount < maxSteps) {
      stepCount += 1;

      if (target.isClosed()) {
        result.status = "MANUAL_ACTION_REQUIRED";
        result.error = "The application tab closed before confirmation could be verified. Please check the company site.";
        think("manual", result.error);
        return result;
      }
      await target.waitForTimeout(1200);

      let confirmation = await detectConfirmation(target);
      if (confirmation) {
        result.success = true;
        result.status = "SUBMITTED";
        result.confirmation = confirmation;
        result.error = null;
        think("submitted", `Application submitted successfully (${confirmation})`);
        return result;
      }

      challenge = await detectChallenge(target);
      if (challenge) {
        result.status = "MANUAL_ACTION_REQUIRED";
        result.error = challenge;
        think("verification", `Paused: ${challenge}. Complete it in the open browser tab.`);
        return result;
      }

      think("fill", `Auto-filling the company application form (step ${stepCount})`);
      await fillFormFields(target, profile, resumePath, result, sharedOptions, think, "external");
      await target.waitForTimeout(600);

      const submitBtn = await firstVisible(target, [
        'button[type="submit"]',
        'input[type="submit"]',
        'button:has-text("Submit application")',
        'button:has-text("Submit Application")',
        'button:has-text("Send application")',
        'button:has-text("Send Application")',
        'button:has-text("Submit")',
      ]);
      const nextBtn = await firstVisible(target, [
        'button:has-text("Next")',
        'button:has-text("Continue")',
        'button:has-text("Review")',
        'button:has-text("Save and continue")',
      ]);
      const startBtn = await firstVisible(target, [
        'button:has-text("Apply now")',
        'button:has-text("Apply Now")',
        'button:has-text("Start application")',
        'button:has-text("Apply")',
        'a:has-text("Apply now")',
        'a:has-text("Apply Now")',
      ]);

      if (submitBtn) {
        think("submit", "Moving the cursor to Submit on the company site and clicking it");
        const submitClick = await clickWithCursor(target, submitBtn, {
          label: "Submit application",
          duration: 540,
        });
        if (!submitClick.clicked) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = "Could not click the Submit button on the company site. Please finish in the open browser tab.";
          think("manual", result.error);
          return result;
        }
        result.steps.push("Moved cursor and clicked Submit on company site");
        await target.waitForTimeout(3500);

        confirmation = await detectConfirmation(target);
        if (confirmation) {
          result.success = true;
          result.status = "SUBMITTED";
          result.confirmation = confirmation;
          result.error = null;
          think("submitted", `Application submitted successfully (${confirmation})`);
          return result;
        }

        challenge = await detectChallenge(target);
        if (challenge) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = challenge;
          think("verification", `Paused after submit: ${challenge}.`);
          return result;
        }

        result.status = "MANUAL_ACTION_REQUIRED";
        result.error =
          "Submit was clicked but no confirmation was detected. Please verify or finish the application in the open browser tab.";
        think("manual", result.error);
        return result;
      }

      if (nextBtn) {
        const label = (await nextBtn.innerText().catch(() => "Next")).trim() || "Next";
        think("next", `Moving the cursor to "${label}" and clicking it to continue on the company site`);
        const nextClick = await clickWithCursor(target, nextBtn, {
          label,
          duration: 460,
        });
        if (!nextClick.clicked) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = `Could not click "${label}" on the company site. Please continue in the open browser tab.`;
          think("manual", result.error);
          return result;
        }
        result.steps.push(`Moved cursor and clicked ${label}`);
        await target.waitForTimeout(1800);
        continue;
      }

      if (startBtn) {
        think("next", "Moving the cursor to the company site's Apply/Start button and clicking it");
        const startClick = await clickWithCursor(target, startBtn, {
          label: "Apply",
          duration: 520,
        });
        if (!startClick.clicked) {
          result.status = "MANUAL_ACTION_REQUIRED";
          result.error = "Could not click the Apply/Start button on the company site. Please continue in the open browser tab.";
          think("manual", result.error);
          return result;
        }
        result.steps.push("Moved cursor and clicked the company site's Apply/Start button");
        await target.waitForTimeout(2500);
        continue;
      }

      result.status = "MANUAL_ACTION_REQUIRED";
      result.error = "Could not find a submit button on the company application page. Please complete it in the open browser tab.";
      think("manual", result.error);
      return result;
    }

    result.status = "MANUAL_ACTION_REQUIRED";
    result.error = "Reached maximum form steps on the company site. Please finish the application in the open browser tab.";
    think("manual", result.error);
    return result;
  } catch (err) {
    result.error = err.message;
    result.status = "FAILED";
    think("error", `External apply automation failed: ${err.message}`);
    return result;
  }
}

/**
 * Dispatcher: opens a LinkedIn job, detects Easy Apply vs external apply,
 * runs the correct flow, and streams thinking/progress through callbacks.
 */
export async function applyToLinkedInJob(page, job, profile, resumePath, options = {}) {
  const thoughts = [];
  const think = createThinker(options, thoughts);

  try {
    think("plan", `Starting application for "${job.title}" at ${job.company || "company"} (${job.portal || "linkedin"})`);
    await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(2500);
    await dismissModals(page);

    const challenge = await detectChallenge(page);
    if (challenge) {
      think("verification", `Paused: ${challenge}. Browser left open for you to complete it.`);
      return {
        success: false,
        status: "MANUAL_ACTION_REQUIRED",
        confirmation: null,
        error: challenge,
        steps: [],
        thoughts,
        applyMethod: job.applyMethod || "unknown",
        applyUrl: page.url() || job.url,
      };
    }

    const easyBtn = await findEasyApplyButton(page);
    let result;

    if (easyBtn) {
      think("decide", "Easy Apply button detected — using LinkedIn Easy Apply flow");
      result = await applyLinkedInEasyApply(page, job, profile, resumePath, {
        ...options,
        skipNavigation: true,
        _think: think,
      });
    } else {
      const externalControl = await findExternalApplyControl(page);
      if (externalControl) {
        think("decide", "No Easy Apply — external 'Apply on company website' job detected; applying on the company site");
      } else {
        think("decide", "Neither Easy Apply nor an external Apply button was found — trying external flow with manual fallback");
      }
      result = await applyLinkedInExternalApply(page, job, profile, resumePath, {
        ...options,
        skipNavigation: true,
        _think: think,
      });
    }

    result.thoughts = thoughts;
    return result;
  } catch (err) {
    think("error", `Application automation error: ${err.message}`);
    return {
      success: false,
      status: "FAILED",
      confirmation: null,
      error: err.message,
      steps: [],
      thoughts,
      applyMethod: job.applyMethod || "unknown",
      applyUrl: page.url() || job.url,
    };
  }
}

export default {
  searchLinkedInJobs,
  applyLinkedInEasyApply,
  applyLinkedInExternalApply,
  applyToLinkedInJob,
  extractSkillsFromText,
};