import express from "express";
import StudyTab from "../models/StudyTab.js";
import StudyDocument from "../models/StudyDocument.js";
import StudyNote from "../models/StudyNote.js";
import authMiddleware from "../middleware/auth.js";
import { upload, uploadToCloudinary, deleteFromCloudinary } from "../utils/cloudinary.js";

const router = express.Router();
router.use(authMiddleware);

const DEFAULT_TABS = ["Frontend Interview Preparation", "DSA Preparation"];

// Make sure the user always has at least the default study tabs.
async function ensureDefaultTabs(userId) {
  const count = await StudyTab.countDocuments({ owner: userId });
  if (count > 0) return;
  await StudyTab.insertMany(
    DEFAULT_TABS.map((name, i) => ({ owner: userId, name, order: i }))
  );
}

// GET /api/study/tabs — list study tabs with document counts
router.get("/tabs", async (req, res) => {
  try {
    await ensureDefaultTabs(req.userId);
    const tabs = await StudyTab.find({ owner: req.userId }).sort({ order: 1, createdAt: 1 }).lean();

    const counts = await StudyDocument.aggregate([
      { $match: { owner: req.userId } },
      { $group: { _id: "$tab", count: { $sum: 1 } } },
    ]);
    const countMap = counts.reduce((acc, c) => {
      acc[String(c._id)] = c.count;
      return acc;
    }, {});

    res.json({
      tabs: tabs.map((t) => ({ ...t, documentCount: countMap[String(t._id)] || 0 })),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/study/tabs — create a custom tab
router.post("/tabs", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ message: "Tab name is required" });
    if (name.length > 60) return res.status(400).json({ message: "Tab name is too long" });

    const existing = await StudyTab.findOne({ owner: req.userId, name });
    if (existing) return res.status(409).json({ message: "A tab with this name already exists" });

    const count = await StudyTab.countDocuments({ owner: req.userId });
    const tab = await StudyTab.create({ owner: req.userId, name, order: count });
    res.status(201).json({ tab });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A tab with this name already exists" });
    }
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/study/tabs/:id — rename a tab
router.patch("/tabs/:id", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ message: "Tab name is required" });

    const tab = await StudyTab.findOne({ _id: req.params.id, owner: req.userId });
    if (!tab) return res.status(404).json({ message: "Tab not found" });

    tab.name = name;
    await tab.save();
    res.json({ tab });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A tab with this name already exists" });
    }
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/study/tabs/:id — delete a tab and all of its documents
router.delete("/tabs/:id", async (req, res) => {
  try {
    const tab = await StudyTab.findOne({ _id: req.params.id, owner: req.userId });
    if (!tab) return res.status(404).json({ message: "Tab not found" });

    const remaining = await StudyTab.countDocuments({ owner: req.userId });
    if (remaining <= 1) {
      return res.status(400).json({ message: "You need to keep at least one tab" });
    }

    const docs = await StudyDocument.find({ owner: req.userId, tab: tab._id });
    await Promise.all(
      docs.map((doc) =>
        deleteFromCloudinary(doc.cloudinaryPublicId).catch((e) =>
          console.error("Cloudinary delete failed:", e.message)
        )
      )
    );
    await StudyDocument.deleteMany({ owner: req.userId, tab: tab._id });
    await StudyNote.deleteMany({ owner: req.userId, tab: tab._id });
    await tab.deleteOne();

    res.json({ message: "Tab deleted" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/study/documents?tab=<id> — list documents in a tab
router.get("/documents", async (req, res) => {
  try {
    const { tab } = req.query;
    if (!tab) return res.status(400).json({ message: "tab query param is required" });

    const owned = await StudyTab.exists({ _id: tab, owner: req.userId });
    if (!owned) return res.status(404).json({ message: "Tab not found" });

    const documents = await StudyDocument.find({ owner: req.userId, tab }).sort({ uploadedAt: -1 });
    res.json({ documents });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/study/documents — upload a PDF into a tab
router.post("/documents", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "No PDF uploaded" });

    const { tab, title } = req.body;
    if (!tab) return res.status(400).json({ message: "tab is required" });

    const owned = await StudyTab.exists({ _id: tab, owner: req.userId });
    if (!owned) return res.status(404).json({ message: "Tab not found" });

    const cleanTitle =
      String(title || "").trim() ||
      req.file.originalname.replace(/\.[^/.]+$/, "") ||
      "Study material";

    const cloudinaryResult = await uploadToCloudinary(req.file.buffer, {
      folder: "job-applications/study",
      public_id: `${req.userId}-${Date.now()}-${req.file.originalname.replace(/\.[^/.]+$/, "")}`,
    });

    const document = await StudyDocument.create({
      owner: req.userId,
      tab,
      title: cleanTitle,
      originalName: req.file.originalname,
      cloudinaryPublicId: cloudinaryResult.public_id,
      cloudinaryUrl: cloudinaryResult.secure_url,
      size: req.file.size,
    });

    res.status(201).json({ document });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/study/documents/:id/file — stream the PDF inline (avoids Cloudinary attachment/CORS issues)
router.get("/documents/:id/file", async (req, res) => {
  try {
    const doc = await StudyDocument.findOne({ _id: req.params.id, owner: req.userId });
    if (!doc) return res.status(404).json({ message: "Document not found" });

    const upstream = await fetch(doc.cloudinaryUrl);
    if (!upstream.ok) {
      return res
        .status(502)
        .json({ message: `Could not fetch PDF from storage (${upstream.status})` });
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    const fileName = (doc.originalName || `${doc.title}.pdf`).replace(/"/g, "");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/study/documents/:id — rename a document
router.patch("/documents/:id", async (req, res) => {
  try {
    const title = String(req.body?.title || "").trim();
    if (!title) return res.status(400).json({ message: "Title is required" });

    const doc = await StudyDocument.findOne({ _id: req.params.id, owner: req.userId });
    if (!doc) return res.status(404).json({ message: "Document not found" });

    doc.title = title;
    await doc.save();
    res.json({ document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/study/documents/:id/text-edits — save in-place text edits
router.patch("/documents/:id/text-edits", async (req, res) => {
  try {
    const edits = req.body?.textEdits;
    if (!Array.isArray(edits)) {
      return res.status(400).json({ message: "textEdits must be an array" });
    }
    if (edits.length > 5000) {
      return res.status(400).json({ message: "Too many text edits" });
    }

    const doc = await StudyDocument.findOne({ _id: req.params.id, owner: req.userId });
    if (!doc) return res.status(404).json({ message: "Document not found" });

    doc.textEdits = edits
      .filter((e) => e && Number.isFinite(Number(e.page)) && Number.isFinite(Number(e.itemIndex)))
      .map((e) => ({
        page: Number(e.page),
        itemIndex: Number(e.itemIndex),
        x: Number(e.x) || 0,
        y: Number(e.y) || 0,
        width: Number(e.width) || 0,
        height: Number(e.height) || 0,
        fontSize: Number(e.fontSize) || Number(e.height) || 10,
        originalText: String(e.originalText || ""),
        newText: String(e.newText ?? ""),
      }));

    await doc.save();
    res.json({ document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/study/documents/:id — delete a PDF
router.delete("/documents/:id", async (req, res) => {
  try {
    const doc = await StudyDocument.findOne({ _id: req.params.id, owner: req.userId });
    if (!doc) return res.status(404).json({ message: "Document not found" });

    await deleteFromCloudinary(doc.cloudinaryPublicId).catch((e) =>
      console.error("Cloudinary delete failed:", e.message)
    );
    await doc.deleteOne();

    res.json({ message: "Document deleted" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ---------------------------------------------------------------------------
// Question & Answer notes
// ---------------------------------------------------------------------------

// GET /api/study/notes?tab=<id> — list Q&A notes in a tab
router.get("/notes", async (req, res) => {
  try {
    const { tab } = req.query;
    if (!tab) return res.status(400).json({ message: "tab query param is required" });

    const owned = await StudyTab.exists({ _id: tab, owner: req.userId });
    if (!owned) return res.status(404).json({ message: "Tab not found" });

    const notes = await StudyNote.find({ owner: req.userId, tab }).sort({ createdAt: 1 });
    res.json({ notes });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/study/notes — create a Q&A note
router.post("/notes", async (req, res) => {
  try {
    const { tab, question, answer } = req.body || {};
    if (!tab) return res.status(400).json({ message: "tab is required" });

    const q = String(question || "").trim();
    const a = String(answer || "").trim();
    if (!q) return res.status(400).json({ message: "Question is required" });
    if (!a) return res.status(400).json({ message: "Answer is required" });

    const owned = await StudyTab.exists({ _id: tab, owner: req.userId });
    if (!owned) return res.status(404).json({ message: "Tab not found" });

    const note = await StudyNote.create({ owner: req.userId, tab, question: q, answer: a });
    res.status(201).json({ note });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PATCH /api/study/notes/:id — edit a Q&A note
router.patch("/notes/:id", async (req, res) => {
  try {
    const note = await StudyNote.findOne({ _id: req.params.id, owner: req.userId });
    if (!note) return res.status(404).json({ message: "Note not found" });

    const q = req.body?.question !== undefined ? String(req.body.question).trim() : note.question;
    const a = req.body?.answer !== undefined ? String(req.body.answer).trim() : note.answer;
    if (!q) return res.status(400).json({ message: "Question is required" });
    if (!a) return res.status(400).json({ message: "Answer is required" });

    note.question = q;
    note.answer = a;
    await note.save();
    res.json({ note });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE /api/study/notes/:id — delete a Q&A note
router.delete("/notes/:id", async (req, res) => {
  try {
    const note = await StudyNote.findOne({ _id: req.params.id, owner: req.userId });
    if (!note) return res.status(404).json({ message: "Note not found" });

    await note.deleteOne();
    res.json({ message: "Note deleted" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

export default router;
