import express from "express";
import CandidateProfile from "../models/CandidateProfile.js";
import authMiddleware from "../middleware/auth.js";
import { requireFeature } from "../middleware/featureGuard.js";
import { logUserEvent } from "../utils/userLog.js";
import { upload, uploadToCloudinary, deleteFromCloudinary, getCloudinaryUrl } from "../utils/cloudinary.js";

const router = express.Router();
router.use(authMiddleware);

// POST /api/resumes/upload - Upload a new resume
router.post("/upload", requireFeature("resumeUpload"), upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "No file uploaded" });

    const profile = await CandidateProfile.findOne({ owner: req.userId });
    if (!profile) return res.status(404).json({ message: "Profile not found" });

    // Make the new resume the default when no enabled default exists yet
    // (covers the first upload and replaces a missing/legacy disabled default).
    const shouldBeDefault = !profile.resumes.some((r) => r.isDefault && !r.isDisabled);

    // Upload to Cloudinary
    const cloudinaryResult = await uploadToCloudinary(req.file.buffer, {
      public_id: `${req.userId}-${Date.now()}-${req.file.originalname.replace(/\.[^/.]+$/, "")}`,
    });

    const newResume = {
      fileName: cloudinaryResult.public_id,
      originalName: req.file.originalname,
      cloudinaryPublicId: cloudinaryResult.public_id,
      cloudinaryUrl: cloudinaryResult.secure_url,
      size: req.file.size,
      isDefault: shouldBeDefault,
    };

    if (shouldBeDefault) {
      profile.resumes.forEach((r) => (r.isDefault = false));
    }

    profile.resumes.push(newResume);
    await profile.save();

    await logUserEvent(req.authUser, "activity", `Uploaded resume: ${req.file.originalname}`, {}, req);
    res.status(201).json({ resume: newResume });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/resumes - Get all resumes for the user
router.get("/", async (req, res) => {
  try {
    const profile = await CandidateProfile.findOne({ owner: req.userId });
    if (!profile) return res.json({ resumes: [] });
    res.json({ resumes: profile.resumes });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/resumes/:resumeId - Update resume metadata (e.g. notes)
router.patch("/:resumeId", async (req, res) => {
  try {
    const profile = await CandidateProfile.findOne({ owner: req.userId });
    if (!profile) return res.status(404).json({ message: "Profile not found" });

    const resume = profile.resumes.id(req.params.resumeId);
    if (!resume) return res.status(404).json({ message: "Resume not found" });

    if (req.body.notes !== undefined) resume.notes = req.body.notes;
    if (req.body.experienceMin !== undefined) resume.experienceMin = req.body.experienceMin === null ? null : Number(req.body.experienceMin);
    if (req.body.experienceMax !== undefined) resume.experienceMax = req.body.experienceMax === null ? null : Number(req.body.experienceMax);
    if (req.body.experienceFixed !== undefined) resume.experienceFixed = req.body.experienceFixed === null ? null : Number(req.body.experienceFixed);
    if (req.body.isDisabled !== undefined) {
      const nextDisabled = Boolean(req.body.isDisabled);
      resume.isDisabled = nextDisabled;

      if (nextDisabled) {
        // A disabled resume can never remain the default — promote another enabled one.
        if (resume.isDefault) {
          resume.isDefault = false;
          const fallback = profile.resumes.find(
            (r) => String(r._id) !== String(resume._id) && !r.isDisabled
          );
          if (fallback) fallback.isDefault = true;
        }
      } else if (!profile.resumes.some((r) => r.isDefault && !r.isDisabled)) {
        // Re-enabling with no active default makes this resume the default.
        resume.isDefault = true;
      }
    }
    await profile.save();

    res.json({ resume });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/resumes/:resumeId/default - Set a resume as default
router.patch("/:resumeId/default", async (req, res) => {
  try {
    const profile = await CandidateProfile.findOne({ owner: req.userId });
    if (!profile) return res.status(404).json({ message: "Profile not found" });

    const resume = profile.resumes.id(req.params.resumeId);
    if (!resume) return res.status(404).json({ message: "Resume not found" });
    if (resume.isDisabled) {
      return res.status(400).json({ message: "Enable this resume before setting it as default" });
    }

    profile.resumes.forEach((r) => (r.isDefault = false));
    resume.isDefault = true;
    await profile.save();

    res.json({ resume });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/resumes/:resumeId - Delete a resume
router.delete("/:resumeId", async (req, res) => {
  try {
    const profile = await CandidateProfile.findOne({ owner: req.userId });
    if (!profile) return res.status(404).json({ message: "Profile not found" });

    const resume = profile.resumes.id(req.params.resumeId);
    if (!resume) return res.status(404).json({ message: "Resume not found" });

    const wasDefault = resume.isDefault;
    await deleteFromCloudinary(resume.cloudinaryPublicId);

    profile.resumes.pull(req.params.resumeId);

    // If deleted was default, set the first remaining enabled resume as default
    if (wasDefault) {
      const fallback = profile.resumes.find((r) => !r.isDisabled);
      if (fallback) fallback.isDefault = true;
    }

    await profile.save();
    res.json({ message: "Resume deleted" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

export default router;