import mongoose from "mongoose";

const studyTabSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true }
);

studyTabSchema.index({ owner: 1, name: 1 }, { unique: true });

export default mongoose.model("StudyTab", studyTabSchema);
