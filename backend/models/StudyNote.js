import mongoose from "mongoose";

const studyNoteSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tab: { type: mongoose.Schema.Types.ObjectId, ref: "StudyTab", required: true, index: true },
    question: { type: String, required: true, trim: true },
    answer: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

export default mongoose.model("StudyNote", studyNoteSchema);
