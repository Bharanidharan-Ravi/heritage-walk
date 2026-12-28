// src/Component/Admin/adminApi.js
//
// Thin fetch wrapper for the admin panel's calls to the .NET API. Reads the
// base URL from VITE_API_URL, same env var Contact.jsx already uses — never
// hardcode the API host.

import { SITE_ENV_HEADERS } from "../../testMode";

const API_BASE = import.meta.env.VITE_API_URL;
const TOKEN_STORAGE_KEY = "archaeotrails_admin_token";

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // localStorage unavailable (private mode, etc.) — session just won't persist.
  }
}

async function request(path, { method = "GET", body, token } = {}) {
  const headers = { "Content-Type": "application/json", ...SITE_ENV_HEADERS };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    // no JSON body (e.g. 204) — fine.
  }

  if (!response.ok) {
    const message = data?.message || `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

// Separate from request() above — this one sends multipart/form-data (a real
// file), so no "Content-Type: application/json" header and no JSON.stringify
// body; the browser sets its own multipart boundary once `body` is a
// FormData instance.
async function uploadFile(path, token, file) {
  const headers = { ...SITE_ENV_HEADERS };
  if (token) headers.Authorization = `Bearer ${token}`;

  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers,
    body: formData,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    // no JSON body — fine.
  }

  if (!response.ok) {
    const message = data?.message || `Upload failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

export const adminApi = {
  // Accounts log in with their username (the API also accepts an email here
  // as a fallback for accounts created before usernames existed).
  login: (userName, password) =>
    request("/api/auth/login", { method: "POST", body: { userName, password } }),

  me: (token) => request("/api/auth/me", { token }),

  listUsers: (token) => request("/api/users", { token }),
  createUser: (token, payload) =>
    request("/api/users", { method: "POST", body: payload, token }),
  // Admin reset of another account's login handle and/or password. Send only
  // the field(s) being changed — { userName?, newPassword? }.
  updateUserCredentials: (token, id, payload) =>
    request(`/api/users/${id}/credentials`, { method: "PUT", body: payload, token }),
  updateUserRole: (token, id, role) =>
    request(`/api/users/${id}/role`, { method: "PUT", body: { role }, token }),
  updateUserStatus: (token, id, isActive) =>
    request(`/api/users/${id}/status`, { method: "PUT", body: { isActive }, token }),

  listForms: (token) => request("/api/forms", { token }),
  createForm: (token, payload) =>
    request("/api/forms", { method: "POST", body: payload, token }),
  // Full field definitions by id (not the public by-slug route) — used to load
  // an already-linked form back into the Experience Builder's embedded
  // registration-fields panel, and to re-save it.
  getFormById: (token, id) => request(`/api/forms/${id}`, { token }),
  updateForm: (token, id, payload) =>
    request(`/api/forms/${id}`, { method: "PUT", body: payload, token }),
  updateFormStatus: (token, id, isActive) =>
    request(`/api/forms/${id}/status`, { method: "PUT", body: { isActive }, token }),
  listSubmissions: (token, formId) =>
    request(`/api/forms/${formId}/submissions`, { token }),
  getSubmissionPaymentEvents: (token, submissionId) =>
    request(`/api/forms/submissions/${submissionId}/payment-events`, { token }),

  // ---- Experiences module (Walk/Seminar/Course) --------------------------
  listExperiences: (token, params = {}) => {
    const qs = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""))
    ).toString();
    return request(`/api/experiences${qs ? `?${qs}` : ""}`, { token });
  },
  getExperience: (token, id) => request(`/api/experiences/${id}`, { token }),
  createExperience: (token, payload) =>
    request("/api/experiences", { method: "POST", body: payload, token }),
  updateExperience: (token, id, payload) =>
    request(`/api/experiences/${id}`, { method: "PUT", body: payload, token }),
  setExperiencePayment: (token, id, payload) =>
    request(`/api/experiences/${id}/payment`, { method: "PUT", body: payload, token }),
  submitExperience: (token, id) =>
    request(`/api/experiences/${id}/submit`, { method: "POST", token }),
  approveExperience: (token, id) =>
    request(`/api/experiences/${id}/approve`, { method: "POST", token }),
  requestExperienceChanges: (token, id, reason) =>
    request(`/api/experiences/${id}/request-changes`, { method: "POST", body: { reason }, token }),
  publishExperience: (token, id) =>
    request(`/api/experiences/${id}/publish`, { method: "POST", token }),
  closeExperience: (token, id) =>
    request(`/api/experiences/${id}/close`, { method: "POST", token }),
  // New Draft copy (and a copy of its registration form) — returns { id }.
  cloneExperience: (token, id, title) =>
    request(`/api/experiences/${id}/clone`, { method: "POST", body: { title }, token }),
  retryExperienceSync: (token, id) =>
    request(`/api/experiences/${id}/sync-retry`, { method: "POST", token }),
  // Hero/gallery images: the file is uploaded straight to Sanity's asset
  // store (via the API, which holds the write token) and the response's
  // public CDN url is what actually gets stored on the block — see
  // ExperienceBlockSettings.jsx's image drop-zones.
  uploadExperienceImage: (token, file) =>
    uploadFile("/api/experiences/assets/image", token, file),
  // Frees the Sanity asset when a hero/gallery image is removed or replaced
  // — best-effort from the caller's side (see ExperienceBlockSettings.jsx),
  // so a failure here never blocks removing the image from the block itself.
  deleteExperienceImage: (token, url) =>
    request(`/api/experiences/assets/image?url=${encodeURIComponent(url)}`, { method: "DELETE", token }),

  // ---- Payment & Pricing (admin payment-settings + pricing calculator) ----
  // Read-only from the Experience Builder's cart editor — it never writes
  // PaymentSettings, only asks the calculator (server-side, decimal-accurate)
  // what a given base amount needs to become. See PricingService on the API.
  getPaymentSettings: (token) => request("/api/admin/payment-settings", { token }),
  // Admin → Settings page only. The API expects every field (nothing is
  // optional), so always send the full settings object.
  updatePaymentSettings: (token, payload) =>
    request("/api/admin/payment-settings", { method: "PUT", body: payload, token }),
  // Breakdown for a base amount using the SAVED settings (not unsaved edits).
  previewPrice: (token, baseAmount) =>
    request(`/api/admin/payment-settings/preview?baseAmount=${encodeURIComponent(baseAmount)}`, { token }),
  calculatePrice: (token, { baseAmount, customerAmount }) =>
    request("/api/admin/payment-settings/calculate-price", {
      method: "POST",
      body: { baseAmount, customerAmount: customerAmount ?? null },
      token,
    }),
};
