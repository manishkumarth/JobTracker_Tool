import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true }, // hashed, for app login

    // Gmail sending identity (the user's OWN mail id)
    gmailAddress: { type: String, default: "" },
    gmailAppPasswordEnc: { type: String, default: "" }, // encrypted app password
    gmailConnected: { type: Boolean, default: false },

    // Multiple Gmail sender accounts. Each app password is encrypted at rest.
    // The legacy gmail* fields above stay in sync with the default account so
    // older single-account code paths keep working.
    emailAccounts: [
      {
        address: { type: String, required: true, lowercase: true, trim: true },
        label: { type: String, default: "" },
        appPasswordEnc: { type: String, required: true },
        enabled: { type: Boolean, default: true },
        isDefault: { type: Boolean, default: false },
        lastTestedAt: { type: Date, default: null },
        lastTestOk: { type: Boolean, default: null },
        lastError: { type: String, default: "" },
        // Per-account scheduling preference used by the email composer.
        scheduleAction: { type: String, enum: ["now", "schedule"], default: "schedule" },
        scheduleTime: { type: String, default: "11:00" }, // HH:mm, e.g. "11:00", "12:00", "16:00"
        scheduleTimezone: { type: String, default: "Asia/Kolkata" },
        createdAt: { type: Date, default: Date.now },
      },
    ],

    // Account status / admin
    isAdmin: { type: Boolean, default: false },
    isDisabled: { type: Boolean, default: false },
    disabledReason: { type: String, default: "" },

    // Per-user feature switches, toggled by the admin
    features: {
      sendEmail: { type: Boolean, default: true },   // send any email via Gmail
      aiEmail: { type: Boolean, default: true },      // AI generate + refine
      autoFollowUp: { type: Boolean, default: true }, // send/manage follow-ups
      resumeUpload: { type: Boolean, default: true }, // upload / parse resumes
      quickFill: { type: Boolean, default: true },    // LinkedIn quick fill
    },

    // Staggered scheduling preferences (prevents spam detection when sending
    // the same application from multiple accounts)
    staggerSettings: {
      enabled: { type: Boolean, default: true },           // enable staggered scheduling
      minGapMinutes: { type: Number, default: 60 },        // minimum minutes between sends
      maxGapMinutes: { type: Number, default: 120 },       // maximum minutes for random jitter
      mode: { type: String, enum: ["fixed", "random", "template"], default: "random" }, // fixed gap, random within range, or template-based
      template: { type: String, enum: ["hourly", "2hourly", "4hourly", "custom"], default: "hourly" }, // template for fixed gaps
      customGapMinutes: { type: Number, default: 60 },     // custom gap when template is "custom"
    },

    // AI provider keys (encrypted at rest)
    aiProviders: [{
      provider: { type: String, required: true }, // e.g. "openrouter", "openai", "gemini", "anthropic", "groq", "deepseek", "together"
      apiKeyEnc: { type: String, default: "" },   // encrypted API key
      model: { type: String, default: "" },        // preferred model for this provider
      active: { type: Boolean, default: false },   // which provider is currently active
    }],
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
