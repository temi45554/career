require("dotenv").config();

const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { createClient } = require("@supabase/supabase-js");
const Stripe = require("stripe");

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const APP_URL = (process.env.APP_BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");
const SESSION_SECRET = process.env.SESSION_SECRET;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const PRICE_CENTS = 10000;
const CV_BUCKET = "careerpath-cvs";
const WORK_BUCKET = "careerpath-work";
const SESSION_MAX_AGE = 8 * 60 * 60;
const MAX_CV_BYTES = 5 * 1024 * 1024;
const MAX_WORK_FILE_BYTES = 5 * 1024 * 1024;
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};
const PUBLIC_FILES = new Set([
  "index.html", "careerpath.register.html", "payment.html", "dashboard.html", "admin.html",
  "styles.css", "script.js", "register.js", "payment.js", "dashboard.js", "admin.js", "favicon.svg"
]);
const PAGE_ROUTES = new Map([
  ["/", "index.html"],
  ["/register", "careerpath.register.html"],
  ["/careerpath.register", "careerpath.register.html"],
  ["/payment", "payment.html"],
  ["/dashboard", "dashboard.html"],
  ["/admin", "admin.html"]
]);
const LEGACY_PAGE_ROUTES = new Map([
  ["/index.html", "/"],
  ["/careerpath.register.html", "/register"],
  ["/payment.html", "/payment"],
  ["/dashboard.html", "/dashboard"],
  ["/admin.html", "/admin"]
]);

const missingEnvironment = [
  "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
  "BREVO_API_KEY", "BREVO_SENDER_EMAIL",
  "ADMIN_EMAIL", "ADMIN_PASSWORD", "SESSION_SECRET"
].filter(key => !process.env[key]);
if (missingEnvironment.length) {
  console.error(`Missing required environment variables: ${missingEnvironment.join(", ")}`);
  console.error("Copy .env.example to .env and configure the required keys before starting the server.");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && !process.env.APP_BASE_URL) {
  console.error("APP_BASE_URL must be set to the deployed HTTPS origin in production.");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && new URL(APP_URL).protocol !== "https:") {
  console.error("APP_BASE_URL must use HTTPS in production.");
  process.exit(1);
}
if (SESSION_SECRET && Buffer.byteLength(SESSION_SECRET, "utf8") < 32) {
  console.error("SESSION_SECRET must contain at least 32 bytes.");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && ADMIN_PASSWORD.length < 12) {
  console.error("ADMIN_PASSWORD must contain at least 12 characters in production.");
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const supabaseAuth = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const sessionSecret = Buffer.from(SESSION_SECRET, "utf8");

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  response.end(JSON.stringify(value));
}

function readBody(request, maxBytes = 9 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error("Request is too large."), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function readJsonBody(request, maxBytes) {
  const raw = await readBody(request, maxBytes);
  try {
    return JSON.parse(raw.toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("Invalid JSON request."), { status: 400 });
  }
}

function decodeBase64Url(value) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function createSessionToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", sessionSecret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || token.length > 2048) return null;
  const [encoded, suppliedSignature] = token.split(".");
  if (!encoded || !suppliedSignature) return null;
  const expected = crypto.createHmac("sha256", sessionSecret).update(encoded).digest();
  const actual = decodeBase64Url(suppliedSignature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(encoded).toString("utf8"));
    if (!payload.exp || payload.exp < Date.now() || !payload.role || !payload.sub) return null;
    return payload;
  } catch {
    return null;
  }
}

function getCookie(request, name) {
  const cookies = request.headers.cookie || "";
  const cookie = cookies.split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : "";
}

function setSession(response, role, id) {
  const value = createSessionToken({ role, sub: id, exp: Date.now() + SESSION_MAX_AGE * 1000 });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `careerpath_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}${secure}`);
}

function clearSession(response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `careerpath_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function getSession(request) {
  return verifySessionToken(getCookie(request, "careerpath_session"));
}

function requireRole(request, response, role) {
  const session = getSession(request);
  if (!session || session.role !== role) {
    sendJson(response, 401, { error: "Please sign in with an authorized account." });
    return null;
  }
  return session;
}

function validateSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const requestUrl = new URL(`http://${request.headers.host}`);
    return originUrl.host === requestUrl.host || originUrl.origin === new URL(APP_URL).origin;
  } catch {
    return false;
  }
}

function throwSupabase(error) {
  if (error) throw Object.assign(new Error(error.message || "Database request failed."), { status: 500 });
}

function getPaystackSettings() {
  const secretKey = (process.env.PAYSTACK_SECRET_KEY || "").trim();
  if (!/^sk_(test|live)_/.test(secretKey)) {
    throw Object.assign(new Error("Paystack is not configured with a server secret key. Please contact support."), { status: 503 });
  }
  const amountNgn = Number(process.env.PAYSTACK_AMOUNT_NGN);
  if (!Number.isSafeInteger(amountNgn) || amountNgn <= 0 || !Number.isSafeInteger(amountNgn * 100)) {
    console.error("PAYSTACK_AMOUNT_NGN must be a positive whole number of naira.");
    throw Object.assign(new Error("Paystack checkout is not configured correctly. Please contact support."), { status: 503 });
  }
  return { secretKey, amountNgn, amountMinor: amountNgn * 100 };
}

async function requestPaystack(endpoint, options = {}) {
  const { secretKey } = getPaystackSettings();
  let response;
  try {
    response = await fetch(`https://api.paystack.co${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
  } catch (error) {
    console.error("Paystack API request failed:", error.message);
    throw Object.assign(new Error("Could not reach Paystack. Please try again."), { status: 502 });
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw Object.assign(new Error("Paystack returned an invalid response. Please try again."), { status: 502 });
  }
  if (!response.ok || result.status !== true || !result.data) {
    console.error("Paystack API rejected a request:", response.status, result.message || "No error message returned.");
    throw Object.assign(new Error("Paystack could not process the request. Check the Paystack account and try again."), { status: 502 });
  }
  return result.data;
}

async function findActivePaystackPayment(userId) {
  const { data, error } = await supabase.from("payments")
    .select("id,paystack_reference,paystack_authorization_url,status")
    .eq("user_id", userId)
    .not("paystack_reference", "is", null)
    .in("status", ["checkout_pending", "pending_review"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  throwSupabase(error);
  return data;
}

async function recordPaystackPayment(payment, transaction) {
  const matchesPayment = transaction.reference === payment.paystack_reference
    && Number(transaction.amount) === payment.amount_minor
    && String(transaction.currency || "").toLowerCase() === "ngn";
  if (!matchesPayment) {
    console.error("Paystack transaction details did not match payment:", payment.paystack_reference);
    const { error } = await supabase.from("payments").update({ status: "failed" })
      .eq("id", payment.id).eq("status", "checkout_pending");
    throwSupabase(error);
    return "failed";
  }
  if (transaction.status !== "success") {
    if (["failed", "abandoned", "reversed"].includes(transaction.status)) {
      const { error } = await supabase.from("payments").update({ status: "failed" })
        .eq("id", payment.id).eq("status", "checkout_pending");
      throwSupabase(error);
      return "failed";
    }
    return payment.status;
  }

  const { data: updated, error: updateError } = await supabase.from("payments").update({
    status: "pending_review",
    paystack_transaction_id: Number.isSafeInteger(Number(transaction.id)) ? Number(transaction.id) : null,
    paid_at: new Date().toISOString()
  }).eq("id", payment.id).eq("status", "checkout_pending").select("status").maybeSingle();
  throwSupabase(updateError);
  if (updated) return updated.status;
  const { data: current, error: currentError } = await supabase.from("payments")
    .select("status").eq("id", payment.id).maybeSingle();
  throwSupabase(currentError);
  return current ? current.status : payment.status;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function sendBrevoEmail({ to, subject, htmlContent }) {
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": process.env.BREVO_API_KEY,
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify({
      sender: {
        email: process.env.BREVO_SENDER_EMAIL,
        name: process.env.BREVO_SENDER_NAME || "CareerPath"
      },
      to: [{ email: to }],
      subject,
      htmlContent
    })
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error("Brevo email request failed:", response.status, detail);
    throw Object.assign(new Error("Could not send the email. Check Brevo sender verification and API settings."), { status: 502 });
  }
}

async function issueRegistrationInvite(application, oldInviteId = null) {
  if (!application || application.status !== "accepted") {
    throw Object.assign(new Error("Accept the application before sending a registration invitation."), { status: 409 });
  }
  if (oldInviteId) {
    const { error } = await supabase.from("registration_invites")
      .update({ revoked_at: new Date().toISOString() }).eq("id", oldInviteId);
    throwSupabase(error);
  }
  const { data: existingProfile, error: existingProfileError } = await supabase.from("profiles")
    .select("id").eq("email", application.email.toLowerCase()).maybeSingle();
  throwSupabase(existingProfileError);
  if (existingProfile) {
    const { error: attachError } = await supabase.from("applications")
      .update({ user_id: existingProfile.id }).eq("id", application.id);
    throwSupabase(attachError);
    try {
      await sendBrevoEmail({
        to: application.email,
        subject: "Your CareerPath application was accepted",
        htmlContent: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#19211d;line-height:1.6"><h1 style="color:#2f6b50">Your application was accepted</h1><p>Hello ${escapeHtml(application.name)},</p><p>We accepted your application for <strong>${escapeHtml(application.job_title)}</strong>. Sign in to your existing CareerPath account to see it in your Workspace.</p><p><a href="${APP_URL}/register?login=1" style="display:inline-block;background:#2f6b50;color:white;text-decoration:none;padding:13px 20px;border-radius:7px">Sign in to CareerPath</a></p></div>`
      });
      const { error: updateError } = await supabase.from("applications")
        .update({ registration_email_status: "sent" }).eq("id", application.id);
      throwSupabase(updateError);
    } catch (error) {
      await supabase.from("applications").update({ registration_email_status: "failed" }).eq("id", application.id);
      throw error;
    }
    return;
  }
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { error: inviteError } = await supabase.from("registration_invites").insert({
    application_id: application.id,
    email: application.email.toLowerCase(),
    token_hash: tokenHash,
    expires_at: expiresAt
  });
  throwSupabase(inviteError);
  const registrationUrl = `${APP_URL}/register?token=${encodeURIComponent(token)}`;
  const htmlContent = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#19211d;line-height:1.6">
      <h1 style="color:#2f6b50">Your application was accepted</h1>
      <p>Hello ${escapeHtml(application.name)},</p>
      <p>We accepted your application for <strong>${escapeHtml(application.job_title)}</strong>.
      You can now create your CareerPath account using this email address.</p>
      <p><a href="${registrationUrl}" style="display:inline-block;background:#2f6b50;color:white;text-decoration:none;padding:13px 20px;border-radius:7px">Create your account</a></p>
      <p>This invitation expires in 7 days and is for ${escapeHtml(application.email)} only.</p>
      <p>If you did not expect this message, you can ignore it.</p>
    </div>`;
  try {
    await sendBrevoEmail({ to: application.email, subject: "Your CareerPath application was accepted", htmlContent });
    const { error: updateError } = await supabase.from("applications")
      .update({ registration_email_status: "sent" }).eq("id", application.id);
    throwSupabase(updateError);
  } catch (error) {
    await supabase.from("applications").update({ registration_email_status: "failed" }).eq("id", application.id);
    throw error;
  }
}

function validateApplication(body) {
  const value = {
    name: typeof body.name === "string" ? body.name.trim() : "",
    email: typeof body.email === "string" ? body.email.trim().toLowerCase() : "",
    phone: typeof body.phone === "string" ? body.phone.trim() : "",
    jobTitle: typeof body.job === "string" ? body.job.trim() : "",
    department: typeof body.department === "string" ? body.department.trim().replace(/\s+/g, " ") : "",
    qualification: typeof body.qualification === "string" ? body.qualification.trim() : "",
    message: typeof body.message === "string" ? body.message.trim() : ""
  };
  const phoneDigits = value.phone.replace(/\D/g, "");
  const errors = [];
  if (value.name.length < 2 || value.name.length > 100) errors.push("Enter your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email) || value.email.length > 254) errors.push("Enter a valid email address.");
  if (!/^\+?[\d().\s-]+$/.test(value.phone) || value.phone.length > 32 || phoneDigits.length < 7 || phoneDigits.length > 15) {
    errors.push("Enter a phone number with 7 to 15 digits. International numbers and country codes are supported.");
  }
  if (value.jobTitle.length < 2 || value.jobTitle.length > 120) errors.push("Enter the job title you are applying for.");
  if (value.department.length < 2 || value.department.length > 80) errors.push("Enter a department name.");
  if (!value.qualification || value.qualification.length > 120) errors.push("Select a qualification.");
  if (value.message.length < 5 || value.message.length > 3000) errors.push("Add a short message about your experience.");
  return { value, errors };
}

async function findOrCreateDepartment(name) {
  const { data, error } = await supabase.from("departments").upsert({
    name,
    name_key: name.toLowerCase()
  }, { onConflict: "name_key" }).select("id").single();
  throwSupabase(error);
  return data.id;
}

async function saveCv(input) {
  if (!input || typeof input.name !== "string" || typeof input.data !== "string") {
    throw Object.assign(new Error("Choose a PDF, DOC, or DOCX CV."), { status: 400 });
  }
  const originalName = path.basename(input.name.replace(/\\/g, "/")).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
  const extension = path.extname(originalName).toLowerCase();
  const acceptedTypes = {
    ".pdf": ["application/pdf", "%PDF-"],
    ".doc": ["application/msword", null],
    ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "PK"]
  };
  const expected = acceptedTypes[extension];
  if (!expected) throw Object.assign(new Error("CV must be a PDF, DOC, or DOCX file."), { status: 400 });
  const encoded = input.data.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!encoded || (encoded[1] !== expected[0] && !(extension === ".docx" && encoded[1] === "application/zip"))) {
    throw Object.assign(new Error("The CV file type does not match its filename."), { status: 400 });
  }
  const bytes = Buffer.from(encoded[2], "base64");
  if (!bytes.length || bytes.length > MAX_CV_BYTES) {
    throw Object.assign(new Error("CV must be smaller than 5 MB."), { status: 400 });
  }
  if (expected[1] && !bytes.subarray(0, expected[1].length).toString().startsWith(expected[1])) {
    throw Object.assign(new Error("The uploaded CV file is not valid."), { status: 400 });
  }
  const objectPath = `${crypto.randomUUID()}${extension}`;
  const { error } = await supabase.storage.from(CV_BUCKET).upload(objectPath, bytes, {
    contentType: encoded[1],
    upsert: false
  });
  throwSupabase(error);
  return { objectPath, originalName };
}

async function saveWorkAttachment(input) {
  if (!input || typeof input.name !== "string" || typeof input.data !== "string") {
    throw Object.assign(new Error("Choose a supported work file."), { status: 400 });
  }
  const originalName = path.basename(input.name.replace(/\\/g, "/")).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
  const extension = path.extname(originalName).toLowerCase();
  const acceptedTypes = {
    ".pdf": { mime: "application/pdf", signature: Buffer.from("%PDF-") },
    ".doc": { mime: "application/msword", signature: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) },
    ".docx": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", signature: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
    ".jpg": { mime: "image/jpeg", signature: Buffer.from([0xff, 0xd8, 0xff]) },
    ".jpeg": { mime: "image/jpeg", signature: Buffer.from([0xff, 0xd8, 0xff]) },
    ".png": { mime: "image/png", signature: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    ".txt": { mime: "text/plain", signature: null }
  };
  const expected = acceptedTypes[extension];
  if (!expected) throw Object.assign(new Error("Work files must be PDF, DOC, DOCX, JPG, PNG, or TXT."), { status: 400 });
  const encoded = input.data.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!encoded || encoded[1] !== expected.mime) {
    throw Object.assign(new Error("The work file type does not match its filename."), { status: 400 });
  }
  const bytes = Buffer.from(encoded[2], "base64");
  if (!bytes.length || bytes.length > MAX_WORK_FILE_BYTES) {
    throw Object.assign(new Error("Work files must be smaller than 5 MB."), { status: 400 });
  }
  if (expected.signature && !bytes.subarray(0, expected.signature.length).equals(expected.signature)) {
    throw Object.assign(new Error("The uploaded work file is not valid."), { status: 400 });
  }
  if (extension === ".txt" && (bytes.includes(0) || !Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes))) {
    throw Object.assign(new Error("The uploaded work file is not valid."), { status: 400 });
  }
  const objectPath = `${crypto.randomUUID()}${extension}`;
  const { error } = await supabase.storage.from(WORK_BUCKET).upload(objectPath, bytes, {
    contentType: expected.mime,
    upsert: false
  });
  throwSupabase(error);
  return { objectPath, originalName };
}

function validateHttpsLink(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 2048) {
    throw Object.assign(new Error("Enter a valid HTTPS project link."), { status: 400 });
  }
  let link;
  try {
    link = new URL(value);
  } catch {
    throw Object.assign(new Error("Enter a valid HTTPS project link."), { status: 400 });
  }
  if (link.protocol !== "https:" || !link.hostname || link.username || link.password) {
    throw Object.assign(new Error("Project links must use HTTPS."), { status: 400 });
  }
  return link.toString();
}

async function addSignedWorkFileLinks(updates) {
  return Promise.all(updates.map(async update => {
    if (!update.attachment_object_path) return { ...update, file_url: null };
    const { data, error } = await supabase.storage.from(WORK_BUCKET)
      .createSignedUrl(update.attachment_object_path, 300);
    throwSupabase(error);
    return { ...update, file_url: data.signedUrl };
  }));
}

async function handleApi(request, response, url) {
  const { pathname } = url;
  const method = request.method;
  if (method !== "GET" && !validateSameOrigin(request)) {
    sendJson(response, 403, { error: "Request origin is not allowed." });
    return true;
  }

  if (method === "GET" && pathname === "/api/session") {
    const session = getSession(request);
    if (!session) {
      sendJson(response, 200, { authenticated: false });
      return true;
    }
    if (session.role === "admin") {
      sendJson(response, 200, { authenticated: true, role: "admin" });
      return true;
    }
    const { data: profile, error } = await supabase.from("profiles")
      .select("id,full_name,email,payment_approved,payment_approved_at")
      .eq("id", session.sub).maybeSingle();
    throwSupabase(error);
    if (!profile) {
      clearSession(response);
      sendJson(response, 200, { authenticated: false });
      return true;
    }
    const { data: latestPayment, error: paymentError } = await supabase.from("payments")
      .select("status").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    throwSupabase(paymentError);
    sendJson(response, 200, {
      authenticated: true,
      role: "user",
      user: {
        id: profile.id, name: profile.full_name, email: profile.email,
        paymentApproved: profile.payment_approved,
        paymentStatus: latestPayment ? latestPayment.status : "not_started",
        paidAt: profile.payment_approved_at
      }
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/register") {
    const body = await readJsonBody(request, 32 * 1024);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const token = typeof body.token === "string" ? body.token : "";
    if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.length > 254 || password.length < 10 || password.length > 128 || token.length < 32) {
      sendJson(response, 400, { error: "Use the invitation link and enter your name, invited email, and a password of at least 10 characters." });
      return true;
    }
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const { data: invite, error: inviteError } = await supabase.from("registration_invites")
      .select("id,email,application_id,expires_at,used_at,revoked_at")
      .eq("token_hash", tokenHash).maybeSingle();
    throwSupabase(inviteError);
    if (!invite || invite.used_at || invite.revoked_at || new Date(invite.expires_at) < new Date() || invite.email !== email) {
      sendJson(response, 400, { error: "This registration invitation is invalid, expired, already used, or belongs to a different email." });
      return true;
    }
    const { data: application, error: applicationError } = await supabase.from("applications")
      .select("id,email,status").eq("id", invite.application_id).maybeSingle();
    throwSupabase(applicationError);
    if (!application || application.status !== "accepted" || application.email.toLowerCase() !== email) {
      sendJson(response, 403, { error: "This application is not approved for registration." });
      return true;
    }
    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: name }
    });
    if (createError) {
      const emailAlreadyRegistered = createError.code === "user_already_exists"
        || createError.code === "email_exists"
        || /already(?: been)? registered|already exists/i.test(createError.message);
      if (!emailAlreadyRegistered) {
        console.error("Supabase account creation failed:", createError.status, createError.code || "unknown");
      }
      sendJson(response, 400, { error: emailAlreadyRegistered
        ? "This email already has an account. Please log in."
        : "Could not create the account. Check the invitation and try again." });
      return true;
    }
    const userId = created.user.id;
    const { error: profileError } = await supabase.from("profiles").upsert({
      id: userId, full_name: name, email, payment_approved: false
    });
    throwSupabase(profileError);
    const { error: attachError } = await supabase.from("applications")
      .update({ user_id: userId }).eq("id", application.id);
    throwSupabase(attachError);
    const { error: usedError } = await supabase.from("registration_invites")
      .update({ used_at: new Date().toISOString() }).eq("id", invite.id).is("used_at", null);
    throwSupabase(usedError);
    setSession(response, "user", userId);
    sendJson(response, 201, { next: "/payment" });
    return true;
  }

  if (method === "POST" && pathname === "/api/login") {
    const body = await readJsonBody(request, 32 * 1024);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const { data, error } = await supabaseAuth.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      sendJson(response, 401, { error: "Email or password is incorrect." });
      return true;
    }
    setSession(response, "user", data.user.id);
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("payment_approved").eq("id", data.user.id).maybeSingle();
    throwSupabase(profileError);
    sendJson(response, 200, { next: profile && profile.payment_approved ? "/dashboard" : "/payment" });
    return true;
  }

  if (method === "GET" && pathname === "/api/paystack/config") {
    const session = requireRole(request, response, "user");
    if (!session) return true;
    const { data: profile, error } = await supabase.from("profiles")
      .select("payment_approved").eq("id", session.sub).maybeSingle();
    throwSupabase(error);
    if (!profile) {
      sendJson(response, 404, { error: "Account not found." });
      return true;
    }
    if (profile.payment_approved) {
      sendJson(response, 200, { next: "/dashboard" });
      return true;
    }
    const { amountNgn } = getPaystackSettings();
    sendJson(response, 200, { amountNgn, currency: "NGN" });
    return true;
  }

  if (method === "POST" && pathname === "/api/paystack/checkout") {
    const session = requireRole(request, response, "user");
    if (!session) return true;
    const { data: profile, error } = await supabase.from("profiles")
      .select("id,email,payment_approved").eq("id", session.sub).maybeSingle();
    throwSupabase(error);
    if (!profile) {
      sendJson(response, 404, { error: "Account not found." });
      return true;
    }
    if (profile.payment_approved) {
      sendJson(response, 200, { next: "/dashboard" });
      return true;
    }
    const { amountNgn, amountMinor } = getPaystackSettings();
    let payment = await findActivePaystackPayment(session.sub);
    if (payment?.status === "pending_review") {
      sendJson(response, 409, { error: "Your payment is awaiting administrator approval." });
      return true;
    }
    if (payment?.paystack_authorization_url) {
      sendJson(response, 200, { url: payment.paystack_authorization_url });
      return true;
    }

    const reference = `CP-${crypto.randomBytes(12).toString("hex").toUpperCase()}`;
    const { data: createdPayment, error: createError } = await supabase.from("payments")
      .insert({
        user_id: profile.id,
        paystack_reference: reference,
        amount_minor: amountMinor,
        currency: "ngn",
        status: "checkout_pending"
      })
      .select("id,paystack_reference,status,amount_minor")
      .maybeSingle();
    if (createError?.code === "23505") {
      payment = await findActivePaystackPayment(profile.id);
      if (payment?.paystack_authorization_url) {
        sendJson(response, 200, { url: payment.paystack_authorization_url });
      } else {
        sendJson(response, 409, { error: "A payment attempt is already being prepared. Please try again shortly." });
      }
      return true;
    }
    throwSupabase(createError);
    if (!createdPayment) {
      throw Object.assign(new Error("Could not save the Paystack payment request."), { status: 500 });
    }

    let checkout;
    try {
      checkout = await requestPaystack("/transaction/initialize", {
        method: "POST",
        body: JSON.stringify({
          email: profile.email,
          amount: amountMinor,
          currency: "NGN",
          reference,
          callback_url: `${APP_URL}/payment`,
          channels: ["card"],
          metadata: { user_id: profile.id }
        })
      });
    } catch (error) {
      const { error: updateError } = await supabase.from("payments")
        .update({ status: "failed" }).eq("id", createdPayment.id).eq("status", "checkout_pending");
      throwSupabase(updateError);
      throw error;
    }

    let checkoutUrl;
    try {
      checkoutUrl = new URL(checkout.authorization_url);
    } catch {
      checkoutUrl = null;
    }
    if (checkout.reference !== reference || !checkoutUrl
        || checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.paystack.com") {
      const { error: updateError } = await supabase.from("payments")
        .update({ status: "failed" }).eq("id", createdPayment.id).eq("status", "checkout_pending");
      throwSupabase(updateError);
      console.error("Paystack returned an invalid checkout session.");
      sendJson(response, 502, { error: "Paystack did not return a valid checkout link. Please try again." });
      return true;
    }
    const { data: savedCheckout, error: saveCheckoutError } = await supabase.from("payments")
      .update({ paystack_authorization_url: checkoutUrl.toString() })
      .eq("id", createdPayment.id).eq("status", "checkout_pending").select("id").maybeSingle();
    throwSupabase(saveCheckoutError);
    if (!savedCheckout) {
      sendJson(response, 409, { error: "The Paystack checkout has changed. Please refresh and try again." });
      return true;
    }
    sendJson(response, 200, { url: checkoutUrl.toString(), amountNgn });
    return true;
  }

  if (method === "GET" && pathname === "/api/paystack/verify") {
    const session = requireRole(request, response, "user");
    if (!session) return true;
    const reference = url.searchParams.get("reference") || "";
    if (!/^CP-[A-F0-9]{24}$/.test(reference)) {
      sendJson(response, 400, { error: "Invalid Paystack payment reference." });
      return true;
    }
    const { data: payment, error } = await supabase.from("payments")
      .select("id,paystack_reference,amount_minor,status")
      .eq("user_id", session.sub).eq("paystack_reference", reference).maybeSingle();
    throwSupabase(error);
    if (!payment) {
      sendJson(response, 404, { error: "Payment reference not found." });
      return true;
    }
    if (payment.status !== "checkout_pending") {
      sendJson(response, 200, { status: payment.status });
      return true;
    }
    const transaction = await requestPaystack(`/transaction/verify/${encodeURIComponent(reference)}`, { method: "GET" });
    const status = await recordPaystackPayment(payment, transaction);
    sendJson(response, 200, { status });
    return true;
  }

  if (method === "POST" && pathname === "/api/paystack/webhook") {
    const secretKey = (process.env.PAYSTACK_SECRET_KEY || "").trim();
    if (!/^sk_(test|live)_/.test(secretKey)) {
      sendJson(response, 503, { error: "Paystack webhook processing is not configured." });
      return true;
    }
    const rawBody = await readBody(request, 1024 * 1024);
    const signature = request.headers["x-paystack-signature"];
    const expectedSignature = crypto.createHmac("sha512", secretKey).update(rawBody).digest();
    const providedSignature = typeof signature === "string" ? Buffer.from(signature, "hex") : Buffer.alloc(0);
    if (providedSignature.length !== expectedSignature.length
        || !crypto.timingSafeEqual(providedSignature, expectedSignature)) {
      sendJson(response, 400, { error: "Invalid Paystack webhook signature." });
      return true;
    }
    let event;
    try {
      event = JSON.parse(rawBody.toString("utf8"));
    } catch {
      sendJson(response, 400, { error: "Invalid Paystack webhook payload." });
      return true;
    }
    if (event.event === "charge.success" && event.data?.reference) {
      const { data: payment, error } = await supabase.from("payments")
        .select("id,paystack_reference,amount_minor,status")
        .eq("paystack_reference", event.data.reference).maybeSingle();
      throwSupabase(error);
      if (payment && payment.status === "checkout_pending") {
        await recordPaystackPayment(payment, event.data);
      }
    }
    sendJson(response, 200, { received: true });
    return true;
  }

  if (method === "POST" && pathname === "/api/stripe/webhook") {
    if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
      sendJson(response, 503, { error: "Stripe webhook processing is not configured." });
      return true;
    }
    const rawBody = await readBody(request, 1024 * 1024);
    const signature = request.headers["stripe-signature"];
    let event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (error) {
      sendJson(response, 400, { error: `Invalid Stripe webhook signature: ${error.message}` });
      return true;
    }
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const checkout = event.data.object;
      if (checkout.payment_status === "paid" && checkout.currency === "usd" && checkout.amount_total === PRICE_CENTS) {
        const { error } = await supabase.from("payments").update({
          status: "pending_review",
          stripe_payment_intent_id: typeof checkout.payment_intent === "string" ? checkout.payment_intent : null,
          paid_at: new Date().toISOString()
        }).eq("stripe_checkout_session_id", checkout.id).eq("status", "checkout_pending");
        throwSupabase(error);
      } else if (checkout.payment_status === "paid") {
        const { error } = await supabase.from("payments").update({ status: "failed" })
          .eq("stripe_checkout_session_id", checkout.id).eq("status", "checkout_pending");
        throwSupabase(error);
      }
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const { error } = await supabase.from("payments").update({ status: "failed" })
        .eq("stripe_checkout_session_id", event.data.object.id).eq("status", "checkout_pending");
      throwSupabase(error);
    }
    sendJson(response, 200, { received: true });
    return true;
  }

  if (method === "POST" && pathname === "/api/logout") {
    clearSession(response);
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (method === "GET" && pathname === "/api/dashboard") {
    const session = requireRole(request, response, "user");
    if (!session) return true;
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("id,full_name,email,payment_approved,payment_approved_at")
      .eq("id", session.sub).maybeSingle();
    throwSupabase(profileError);
    if (!profile) {
      sendJson(response, 404, { error: "Account not found." });
      return true;
    }
    if (!profile.payment_approved) {
      sendJson(response, 402, { error: "Your payment is awaiting administrator approval.", next: "/payment" });
      return true;
    }
    const { data: applications, error: applicationsError } = await supabase.from("applications")
      .select("id,department_id,job_title,qualification,status,created_at")
      .eq("user_id", profile.id).eq("status", "accepted").order("accepted_at", { ascending: false });
    throwSupabase(applicationsError);
    const { data: tasks, error: tasksError } = await supabase.from("work_tasks")
      .select("id,department_id,title,instructions,due_date,status,created_at,updated_at,completed_at")
      .eq("user_id", profile.id).order("created_at", { ascending: false });
    throwSupabase(tasksError);
    const departmentIds = [...new Set([...(applications || []), ...(tasks || [])]
      .map(record => record.department_id).filter(Boolean))];
    let departments = [];
    if (departmentIds.length) {
      const { data, error } = await supabase.from("departments").select("id,name").in("id", departmentIds);
      throwSupabase(error);
      departments = data || [];
    }
    const departmentById = new Map(departments.map(department => [department.id, department.name]));
    let updates = [];
    if (tasks?.length) {
      const { data, error } = await supabase.from("work_updates")
        .select("id,task_id,status,message,link_url,attachment_name,attachment_object_path,created_at")
        .in("task_id", tasks.map(task => task.id)).order("created_at", { ascending: false });
      throwSupabase(error);
      updates = await addSignedWorkFileLinks(data || []);
    }
    const updatesByTask = new Map();
    updates.forEach(update => {
      if (!updatesByTask.has(update.task_id)) updatesByTask.set(update.task_id, []);
      updatesByTask.get(update.task_id).push(update);
    });
    sendJson(response, 200, {
      user: {
        id: profile.id, name: profile.full_name, email: profile.email,
        paymentApproved: profile.payment_approved, paidAt: profile.payment_approved_at
      },
      applications: (applications || []).map(application => ({
        id: application.id,
        job: application.job_title,
        qualification: application.qualification,
        department: departmentById.get(application.department_id) || "Unassigned",
        status: application.status,
        submittedAt: application.created_at
      })),
      workTasks: (tasks || []).map(task => ({
        ...task,
        department: departmentById.get(task.department_id) || "Unassigned",
        updates: updatesByTask.get(task.id) || []
      }))
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/applications") {
    const body = await readJsonBody(request);
    const { value, errors } = validateApplication(body);
    if (errors.length) {
      sendJson(response, 400, { error: errors.join(" ") });
      return true;
    }
    const session = getSession(request);
    let userId = null;
    if (session && session.role === "user") {
      const { data: profile, error } = await supabase.from("profiles")
        .select("id,email").eq("id", session.sub).maybeSingle();
      throwSupabase(error);
      if (profile && profile.email.toLowerCase() === value.email) userId = profile.id;
    }
    const departmentId = await findOrCreateDepartment(value.department);
    const cv = await saveCv(body.cv);
    const { data: application, error } = await supabase.from("applications").insert({
      user_id: userId,
      department_id: departmentId,
      name: value.name,
      email: value.email,
      phone: value.phone,
      job_title: value.jobTitle,
      qualification: value.qualification,
      message: value.message,
      cv_object_path: cv.objectPath,
      status: "pending_review"
    }).select("id,name,email,job_title,status,created_at").single();
    if (error) {
      await supabase.storage.from(CV_BUCKET).remove([cv.objectPath]);
      throwSupabase(error);
    }
    sendJson(response, 201, { application, tracked: Boolean(userId) });
    return true;
  }

  if (method === "POST" && pathname === "/api/admin/login") {
    const body = await readJsonBody(request, 32 * 1024);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const expected = Buffer.from(ADMIN_PASSWORD);
    const provided = Buffer.from(password);
    const passwordMatches = expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
    if (email !== ADMIN_EMAIL || !passwordMatches) {
      sendJson(response, 401, { error: "Admin email or password is incorrect." });
      return true;
    }
    setSession(response, "admin", ADMIN_EMAIL);
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (method === "GET" && pathname === "/api/admin/data") {
    if (!requireRole(request, response, "admin")) return true;
    const [
      { data: profiles, error: profilesError },
      { data: applications, error: applicationsError },
      { data: payments, error: paymentsError },
      { data: departments, error: departmentsError },
      { data: workTasks, error: workTasksError },
      { data: workUpdates, error: workUpdatesError }
    ] = await Promise.all([
      supabase.from("profiles").select("id,full_name,email,payment_approved,payment_approved_at,created_at").order("created_at", { ascending: false }),
      supabase.from("applications").select("id,user_id,department_id,name,email,phone,job_title,qualification,status,registration_email_status,created_at,cv_object_path").order("created_at", { ascending: false }),
      supabase.from("payments").select("id,user_id,stripe_checkout_session_id,paystack_reference,paystack_transaction_id,wire_reference,wire_submitted_at,amount_cents,amount_minor,currency,status,paid_at,reviewed_at,created_at").order("created_at", { ascending: false }),
      supabase.from("departments").select("id,name").order("name"),
      supabase.from("work_tasks").select("id,user_id,application_id,department_id,title,instructions,due_date,status,assignment_email_status,created_at,updated_at,completed_at").order("created_at", { ascending: false }),
      supabase.from("work_updates").select("id,task_id,user_id,status,message,link_url,attachment_name,attachment_object_path,created_at").order("created_at", { ascending: false })
    ]);
    throwSupabase(profilesError);
    throwSupabase(applicationsError);
    throwSupabase(paymentsError);
    throwSupabase(departmentsError);
    throwSupabase(workTasksError);
    throwSupabase(workUpdatesError);
    const profileById = new Map((profiles || []).map(profile => [profile.id, profile]));
    const departmentById = new Map((departments || []).map(department => [department.id, department]));
    const signedWorkUpdates = await addSignedWorkFileLinks(workUpdates || []);
    const updatesByTask = new Map();
    signedWorkUpdates.forEach(update => {
      if (!updatesByTask.has(update.task_id)) updatesByTask.set(update.task_id, []);
      updatesByTask.get(update.task_id).push(update);
    });
    const applicationById = new Map((applications || []).map(application => [application.id, application]));
    sendJson(response, 200, {
      users: (profiles || []).map(profile => ({ ...profile, createdAt: profile.created_at })),
      applications: (applications || []).map(application => ({
        ...application,
        department: departmentById.get(application.department_id)?.name || "",
        job: application.job_title,
        submittedAt: application.created_at,
        hasCv: Boolean(application.cv_object_path)
      })),
      departments: departments || [],
      workers: (applications || []).filter(application =>
        application.status === "accepted" && application.user_id && profileById.has(application.user_id)
      ).map(application => {
        const profile = profileById.get(application.user_id);
        return {
          applicationId: application.id,
          userId: profile.id,
          name: profile.full_name || application.name,
          email: profile.email || application.email,
          job: application.job_title,
          department: departmentById.get(application.department_id)?.name || "Unassigned",
          paymentApproved: profile.payment_approved
        };
      }),
      workTasks: (workTasks || []).map(task => {
        const profile = profileById.get(task.user_id);
        const application = applicationById.get(task.application_id);
        return {
          ...task,
          name: profile?.full_name || "",
          email: profile?.email || "",
          job: application?.job_title || "",
          department: departmentById.get(task.department_id)?.name || "Unassigned",
          updates: updatesByTask.get(task.id) || []
        };
      }),
      payments: (payments || []).map(payment => ({
        ...payment,
        email: profileById.get(payment.user_id)?.email || "",
        name: profileById.get(payment.user_id)?.full_name || "",
        reference: payment.paystack_reference || payment.wire_reference || payment.stripe_checkout_session_id || payment.id,
        mode: payment.paystack_reference ? "Paystack card" : payment.wire_reference ? "Manual international wire" : "Stripe",
        amountMinor: payment.amount_minor,
        amountCents: payment.amount_cents,
        createdAt: payment.created_at
      }))
    });
    return true;
  }

  const workTaskEmail = pathname.match(/^\/api\/admin\/work\/tasks\/([0-9a-f-]{36})\/email$/i);
  if (method === "POST" && pathname === "/api/admin/work/tasks") {
    if (!requireRole(request, response, "admin")) return true;
    const body = await readJsonBody(request, 32 * 1024);
    const applicationId = typeof body.applicationId === "string" ? body.applicationId : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
    const dueDate = typeof body.dueDate === "string" && body.dueDate ? body.dueDate : null;
    const invalidDueDateType = body.dueDate != null && typeof body.dueDate !== "string";
    const parsedDueDate = dueDate ? new Date(`${dueDate}T00:00:00Z`) : null;
    const validDueDate = !dueDate || (
      /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
      && !Number.isNaN(parsedDueDate.getTime())
      && parsedDueDate.toISOString().slice(0, 10) === dueDate
    );
    if (!/^[0-9a-f-]{36}$/i.test(applicationId)
      || title.length < 3 || title.length > 120
      || instructions.length < 5 || instructions.length > 4000
      || invalidDueDateType || !validDueDate) {
      sendJson(response, 400, { error: "Choose an eligible worker and enter a task title, instructions, and valid due date." });
      return true;
    }
    const { data: application, error: applicationError } = await supabase.from("applications")
      .select("id,user_id,department_id,name,job_title,status").eq("id", applicationId).maybeSingle();
    throwSupabase(applicationError);
    if (!application || application.status !== "accepted" || !application.user_id) {
      sendJson(response, 409, { error: "Work can only be assigned to an accepted applicant with a registered account." });
      return true;
    }
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("id,full_name,email,payment_approved").eq("id", application.user_id).maybeSingle();
    throwSupabase(profileError);
    if (!profile || !profile.payment_approved) {
      sendJson(response, 409, { error: "This worker must have approved dashboard access before receiving work." });
      return true;
    }
    const { data: task, error: insertError } = await supabase.from("work_tasks").insert({
      user_id: profile.id,
      application_id: application.id,
      department_id: application.department_id,
      title,
      instructions,
      due_date: dueDate
    }).select("*").single();
    throwSupabase(insertError);
    try {
      const dueLine = dueDate ? `<p><strong>Due date:</strong> ${escapeHtml(dueDate)}</p>` : "";
      await sendBrevoEmail({
        to: profile.email,
        subject: `New CareerPath work assigned: ${title}`,
        htmlContent: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#19211d;line-height:1.6"><h1 style="color:#2f6b50">New work has been assigned</h1><p>Hello ${escapeHtml(profile.full_name || application.name)},</p><p>Your CareerPath administrator assigned work in <strong>${escapeHtml(title)}</strong>.</p><p>${escapeHtml(instructions).replace(/\n/g, "<br>")}</p>${dueLine}<p><a href="${APP_URL}/dashboard#work" style="display:inline-block;background:#2f6b50;color:white;text-decoration:none;padding:13px 20px;border-radius:7px">Open your work dashboard</a></p></div>`
      });
    } catch (error) {
      const { error: statusError } = await supabase.from("work_tasks")
        .update({ assignment_email_status: "failed" }).eq("id", task.id);
      throwSupabase(statusError);
      console.error("Task assignment email failed for task:", task.id, error.message);
      sendJson(response, 201, { task: { ...task, assignment_email_status: "failed" }, emailSent: false });
      return true;
    }
    const { error: emailStatusError } = await supabase.from("work_tasks")
      .update({ assignment_email_status: "sent" }).eq("id", task.id);
    throwSupabase(emailStatusError);
    sendJson(response, 201, { task: { ...task, assignment_email_status: "sent" }, emailSent: true });
    return true;
  }

  if (method === "POST" && workTaskEmail) {
    if (!requireRole(request, response, "admin")) return true;
    const { data: task, error: taskError } = await supabase.from("work_tasks")
      .select("id,user_id,title,instructions,due_date").eq("id", workTaskEmail[1]).maybeSingle();
    throwSupabase(taskError);
    if (!task) {
      sendJson(response, 404, { error: "Work task not found." });
      return true;
    }
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("full_name,email").eq("id", task.user_id).maybeSingle();
    throwSupabase(profileError);
    if (!profile) {
      sendJson(response, 404, { error: "Worker account not found." });
      return true;
    }
    try {
      await sendBrevoEmail({
        to: profile.email,
        subject: `CareerPath work reminder: ${task.title}`,
        htmlContent: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#19211d;line-height:1.6"><h1 style="color:#2f6b50">Your assigned work</h1><p>Hello ${escapeHtml(profile.full_name)},</p><p><strong>${escapeHtml(task.title)}</strong></p><p>${escapeHtml(task.instructions).replace(/\n/g, "<br>")}</p>${task.due_date ? `<p><strong>Due date:</strong> ${escapeHtml(task.due_date)}</p>` : ""}<p><a href="${APP_URL}/dashboard#work" style="display:inline-block;background:#2f6b50;color:white;text-decoration:none;padding:13px 20px;border-radius:7px">Open your work dashboard</a></p></div>`
      });
    } catch (error) {
      const { error: statusError } = await supabase.from("work_tasks")
        .update({ assignment_email_status: "failed" }).eq("id", task.id);
      throwSupabase(statusError);
      throw error;
    }
    const { error: emailStatusError } = await supabase.from("work_tasks")
      .update({ assignment_email_status: "sent" }).eq("id", task.id);
    throwSupabase(emailStatusError);
    sendJson(response, 200, { ok: true, emailSent: true });
    return true;
  }

  const completeWorkTask = pathname.match(/^\/api\/admin\/work\/tasks\/([0-9a-f-]{36})\/complete$/i);
  if (method === "POST" && completeWorkTask) {
    if (!requireRole(request, response, "admin")) return true;
    const completedAt = new Date().toISOString();
    const { data: task, error } = await supabase.from("work_tasks").update({
      status: "completed",
      updated_at: completedAt,
      completed_at: completedAt
    }).eq("id", completeWorkTask[1]).neq("status", "completed").select("id,status").maybeSingle();
    throwSupabase(error);
    if (!task) {
      sendJson(response, 409, { error: "Task not found or already completed." });
      return true;
    }
    sendJson(response, 200, { ok: true, task });
    return true;
  }

  const workerWorkUpdate = pathname.match(/^\/api\/work\/tasks\/([0-9a-f-]{36})\/updates$/i);
  if (method === "POST" && workerWorkUpdate) {
    const session = requireRole(request, response, "user");
    if (!session) return true;
    const { data: workerProfile, error: workerProfileError } = await supabase.from("profiles")
      .select("payment_approved").eq("id", session.sub).maybeSingle();
    throwSupabase(workerProfileError);
    if (!workerProfile) {
      sendJson(response, 404, { error: "Account not found." });
      return true;
    }
    if (!workerProfile.payment_approved) {
      sendJson(response, 402, { error: "Your payment is awaiting administrator approval.", next: "/payment" });
      return true;
    }
    const body = await readJsonBody(request);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    const status = body.status;
    if (message.length < 2 || message.length > 3000 || !["in_progress", "submitted"].includes(status)) {
      sendJson(response, 400, { error: "Add a progress note and choose a valid update status." });
      return true;
    }
    const linkUrl = validateHttpsLink(body.linkUrl);
    const { data: task, error: taskError } = await supabase.from("work_tasks")
      .select("id,status").eq("id", workerWorkUpdate[1]).eq("user_id", session.sub).maybeSingle();
    throwSupabase(taskError);
    if (!task) {
      sendJson(response, 404, { error: "Work task not found." });
      return true;
    }
    if (task.status === "completed") {
      sendJson(response, 409, { error: "This task has already been completed." });
      return true;
    }
    const attachment = body.attachment ? await saveWorkAttachment(body.attachment) : null;
    const { data: update, error: insertError } = await supabase.from("work_updates").insert({
      task_id: task.id,
      user_id: session.sub,
      status,
      message,
      link_url: linkUrl,
      attachment_name: attachment?.originalName || null,
      attachment_object_path: attachment?.objectPath || null
    }).select("*").single();
    if (insertError) {
      if (attachment) {
        const { error: storageRollbackError } = await supabase.storage.from(WORK_BUCKET).remove([attachment.objectPath]);
        if (storageRollbackError) console.error("Could not remove failed work attachment:", storageRollbackError.message);
      }
      throwSupabase(insertError);
    }
    const { data: updatedTask, error: taskUpdateError } = await supabase.from("work_tasks").update({
      status,
      updated_at: new Date().toISOString()
    }).eq("id", task.id).eq("user_id", session.sub).neq("status", "completed").select("id").maybeSingle();
    if (taskUpdateError || !updatedTask) {
      const { error: rollbackError } = await supabase.from("work_updates").delete().eq("id", update.id);
      if (rollbackError) console.error("Could not roll back failed work update:", rollbackError.message);
      if (attachment) {
        const { error: storageRollbackError } = await supabase.storage.from(WORK_BUCKET).remove([attachment.objectPath]);
        if (storageRollbackError) console.error("Could not remove failed work attachment:", storageRollbackError.message);
      }
      if (taskUpdateError) throwSupabase(taskUpdateError);
      sendJson(response, 409, { error: "This task has already been completed." });
      return true;
    }
    const [signedUpdate] = await addSignedWorkFileLinks([update]);
    sendJson(response, 201, { update: signedUpdate });
    return true;
  }

  const applicationReview = pathname.match(/^\/api\/admin\/applications\/([0-9a-f-]{36})\/(accept|reject|resend-invite)$/i);
  if (method === "POST" && applicationReview) {
    if (!requireRole(request, response, "admin")) return true;
    const [, id, action] = applicationReview;
    const { data: application, error: loadError } = await supabase.from("applications")
      .select("*").eq("id", id).maybeSingle();
    throwSupabase(loadError);
    if (!application) {
      sendJson(response, 404, { error: "Application not found." });
      return true;
    }
    if (action === "reject") {
      const { error } = await supabase.from("applications")
        .update({ status: "rejected", accepted_at: null }).eq("id", id);
      throwSupabase(error);
      sendJson(response, 200, { ok: true, status: "rejected" });
      return true;
    }
    if (action === "accept") {
      const { error } = await supabase.from("applications")
        .update({ status: "accepted", accepted_at: new Date().toISOString() }).eq("id", id);
      throwSupabase(error);
    } else if (application.status !== "accepted") {
      sendJson(response, 409, { error: "Accept this application before resending an invitation." });
      return true;
    }
    const { data: currentInvite, error: currentInviteError } = await supabase.from("registration_invites")
      .select("id").eq("application_id", id).is("used_at", null).is("revoked_at", null).maybeSingle();
    throwSupabase(currentInviteError);
    await issueRegistrationInvite({ ...application, status: "accepted" }, currentInvite?.id || null);
    sendJson(response, 200, { ok: true, status: "accepted", emailSent: true });
    return true;
  }

  const paymentReview = pathname.match(/^\/api\/admin\/payments\/([0-9a-f-]{36})\/(approve|reject)$/i);
  if (method === "POST" && paymentReview) {
    if (!requireRole(request, response, "admin")) return true;
    const [, id, action] = paymentReview;
    const status = action === "approve" ? "approved" : "rejected";
    const { data: payment, error: paymentError } = await supabase.from("payments")
      .select("id,user_id,status,wire_reference,paid_at").eq("id", id).maybeSingle();
    throwSupabase(paymentError);
    if (!payment || payment.status !== "pending_review") {
      sendJson(response, 409, { error: "Only completed payments can be reviewed." });
      return true;
    }
    const reviewedAt = new Date().toISOString();
    const paymentUpdate = { status, reviewed_at: reviewedAt };
    if (action === "approve" && payment.wire_reference && !payment.paid_at) {
      paymentUpdate.paid_at = reviewedAt;
    }
    const { data: updatedPayment, error: updatePaymentError } = await supabase.from("payments")
      .update(paymentUpdate).eq("id", id).eq("status", "pending_review")
      .select("id").maybeSingle();
    throwSupabase(updatePaymentError);
    if (!updatedPayment) {
      sendJson(response, 409, { error: "This payment has already been reviewed." });
      return true;
    }
    const { data: approvedPayment, error: approvedPaymentError } = await supabase.from("payments")
      .select("reviewed_at").eq("user_id", payment.user_id).eq("status", "approved")
      .order("reviewed_at", { ascending: false }).limit(1).maybeSingle();
    throwSupabase(approvedPaymentError);
    const { error: updateProfileError } = await supabase.from("profiles")
      .update({
        payment_approved: Boolean(approvedPayment),
        payment_approved_at: approvedPayment ? approvedPayment.reviewed_at : null
      })
      .eq("id", payment.user_id);
    throwSupabase(updateProfileError);
    sendJson(response, 200, { ok: true, status });
    return true;
  }

  const cvMatch = pathname.match(/^\/api\/admin\/cv\/([0-9a-f-]{36})$/i);
  if (method === "GET" && cvMatch) {
    if (!requireRole(request, response, "admin")) return true;
    const { data: application, error } = await supabase.from("applications")
      .select("cv_object_path").eq("id", cvMatch[1]).maybeSingle();
    throwSupabase(error);
    if (!application?.cv_object_path) {
      sendJson(response, 404, { error: "CV not found." });
      return true;
    }
    const { data: signed, error: signedError } = await supabase.storage.from(CV_BUCKET)
      .createSignedUrl(application.cv_object_path, 60);
    throwSupabase(signedError);
    response.writeHead(302, { Location: signed.signedUrl, "Cache-Control": "no-store" });
    response.end();
    return true;
  }

  return false;
}

function serveStatic(response, pathname) {
  const oldRoute = LEGACY_PAGE_ROUTES.get(pathname);
  if (oldRoute) {
    response.writeHead(301, { Location: oldRoute, "Cache-Control": "no-cache" });
    response.end();
    return true;
  }
  const requested = PAGE_ROUTES.get(pathname) || decodeURIComponent(pathname.slice(1));
  if (!PUBLIC_FILES.has(requested)) return false;
  const filePath = path.join(ROOT, requested);
  if (!fs.existsSync(filePath)) return false;
  response.writeHead(200, {
    "Content-Type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; img-src 'self' data:; connect-src 'self' https://api.stripe.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  });
  fs.createReadStream(filePath).pipe(response);
  return true;
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const handled = await handleApi(request, response, url);
      if (!handled) sendJson(response, 404, { error: "API endpoint not found." });
      return;
    }
    if (request.method !== "GET" || !serveStatic(response, url.pathname)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
      response.end("Not found");
    }
  } catch (error) {
    console.error("Request failed:", error);
    if (!response.headersSent) sendJson(response, error.status || 500, {
      error: error.status ? error.message : "An unexpected server error occurred."
    });
    else response.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`CareerPath listening on port ${PORT}`);
});
