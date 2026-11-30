import api from "./axios.js";

export const getAgentDashboard = () => api.get("/agent/dashboard").then((r) => r.data);
export const controlAgent = (action) => api.post("/agent/control", { action }).then((r) => r.data);
export const runAgentCycle = () => api.post("/agent/run-cycle").then((r) => r.data);
export const listAgentJobs = (params) => api.get("/agent/jobs", { params }).then((r) => r.data);
export const getAgentJob = (id) => api.get(`/agent/jobs/${id}`).then((r) => r.data);
export const approveAgentJob = (id, approved, rejectionReason) =>
  api.post(`/agent/jobs/${id}/approve`, { approved, rejectionReason }).then((r) => r.data);
export const bulkApproveAgentJobs = (jobIds) => api.post("/agent/jobs/bulk-approve", { jobIds }).then((r) => r.data);
export const updateAgentJobStatus = (id, status) => api.patch(`/agent/jobs/${id}/status`, { status }).then((r) => r.data);
export const getResumeRecommendations = (jobId) =>
  api.get(`/agent/jobs/${jobId}/resume-recommendations`).then((r) => r.data);
export const selectResumeForJob = (jobId, resumeId) =>
  api.post(`/agent/jobs/${jobId}/select-resume`, { resumeId }).then((r) => r.data);
export const getAgentSettings = () => api.get("/agent/settings").then((r) => r.data);
export const saveAgentSettings = (data) => api.put("/agent/settings", data).then((r) => r.data);
export const getAgentActivity = (params) => api.get("/agent/activity", { params }).then((r) => r.data);