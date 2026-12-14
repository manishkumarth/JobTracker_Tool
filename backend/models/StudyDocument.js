import mongoose from "mongoose";

const textEditSchema = new mongoose.Schema(
  {
    page: { type: Number, required: true },
    itemIndex: { type: Number, required: true },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    fontSize: { type: Number },
    originalText: { type: String, default: "" },
    newText: { type: String, default: "" },
  },
  { _id: false }
);

const studyDocumentSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tab: { type: mongoose.Schema.Types.ObjectId, ref: "StudyTab", required: true, index: true },
    title: { type: String, required: true, trim: true },
    originalName: { type: String, default: "" },
    cloudinaryPublicId: { type: String, required: true },
    cloudinaryUrl: { type: String, required: true },
    size: { type: Number },
    // In-place text edits (saved with the document, exported on download)
    textEdits: { type: [textEditSchema], default: [] },
    uploadedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.model("StudyDocument", studyDocumentSchema);
