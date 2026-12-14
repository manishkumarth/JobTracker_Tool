import api from "./axios.js";

export const listStudyTabs = () => api.get("/study/tabs").then((r) => r.data);
export const createStudyTab = (name) => api.post("/study/tabs", { name }).then((r) => r.data);
export const renameStudyTab = (id, name) => api.patch(`/study/tabs/${id}`, { name }).then((r) => r.data);
export const deleteStudyTab = (id) => api.delete(`/study/tabs/${id}`).then((r) => r.data);

export const listStudyDocuments = (tabId) =>
  api.get("/study/documents", { params: { tab: tabId } }).then((r) => r.data);

export const uploadStudyDocument = (tabId, file, title) => {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("tab", tabId);
  if (title) formData.append("title", title);
  return api
    .post("/study/documents", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 120000,
    })
    .then((r) => r.data);
};

export const getStudyDocumentFile = (id) =>
  api.get(`/study/documents/${id}/file`, { responseType: "blob" }).then((r) => r.data);

export const renameStudyDocument = (id, title) =>
  api.patch(`/study/documents/${id}`, { title }).then((r) => r.data);

export const deleteStudyDocument = (id) => api.delete(`/study/documents/${id}`).then((r) => r.data);

export const saveStudyDocumentTextEdits = (id, textEdits) =>
  api.patch(`/study/documents/${id}/text-edits`, { textEdits }).then((r) => r.data);

export const listStudyNotes = (tabId) =>
  api.get("/study/notes", { params: { tab: tabId } }).then((r) => r.data);

export const createStudyNote = (tabId, question, answer) =>
  api.post("/study/notes", { tab: tabId, question, answer }).then((r) => r.data);

export const updateStudyNote = (id, question, answer) =>
  api.patch(`/study/notes/${id}`, { question, answer }).then((r) => r.data);

export const deleteStudyNote = (id) => api.delete(`/study/notes/${id}`).then((r) => r.data);
