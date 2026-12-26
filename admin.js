const loginForm = document.getElementById("adminLoginForm");
const loginWrap = document.getElementById("adminLoginWrap");
const adminLayout = document.getElementById("adminLayout");
const loginMessage = document.getElementById("adminLoginMessage");
const dataMessage = document.getElementById("adminDataMessage");
const assignWorkForm = document.getElementById("assignWorkForm");
let adminData = { users: [], applications: [], payments: [], workers: [], workTasks: [], departments: [] };

function escapeHtml(value) {
  const element = document.createElement("div");
  element.textContent = value == null ? "" : String(value);
  return element.innerHTML;
}

function formatDate(value) {
  return value ? new Date(value).toLocaleString() : "—";
}

function formatPaymentAmount(payment) {
  const currency = String(payment.currency || "NGN").toUpperCase();
  const amountMinor = Number(payment.amountMinor ?? payment.amountCents ?? 0);
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "NGN" ? 0 : 2
  }).format(amountMinor / 100);
}

function renderTable(headers, rows) {
  if (!rows.length) return '<p class="table-empty">Nothing to show yet.</p>';
  return `<div class="table-scroll"><table><thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead><tbody>${rows.map(row =>
    `<tr>${row.map(value => `<td>${value}</td>`).join("")}</tr>`
  ).join("")}</tbody></table></div>`;
}

function renderAdminData() {
  const paidPayments = adminData.payments.filter(payment => payment.paid_at);
  const totalsByCurrency = paidPayments.reduce((totals, payment) => {
    const currency = String(payment.currency || "NGN").toUpperCase();
    totals.set(currency, (totals.get(currency) || 0) + Number(payment.amountMinor ?? payment.amountCents ?? 0));
    return totals;
  }, new Map());
  const paymentTotal = [...totalsByCurrency].map(([currency, amountMinor]) =>
    new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      maximumFractionDigits: currency === "NGN" ? 0 : 2
    }).format(amountMinor / 100)
  ).join(" / ") || "—";
  document.getElementById("statsGrid").innerHTML = [
    ["Registered users", adminData.users.length],
    ["Applications", adminData.applications.length],
    ["Payments received", paidPayments.length],
    ["Payment total", paymentTotal]
  ].map(([label, value]) => `<article class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`).join("");

  const applicationRows = adminData.applications;
  const paymentRows = adminData.payments;
  document.getElementById("recentApplications").innerHTML = renderTable(
    ["Applicant", "Job", "Submitted", "Status"],
    applicationRows.slice(0, 5).map(application => [
      escapeHtml(application.name),
      escapeHtml(application.job),
      escapeHtml(formatDate(application.submittedAt)),
      `<span class="status-badge">${escapeHtml(application.status)}</span>`
    ])
  );
  document.getElementById("recentPayments").innerHTML = renderTable(
    ["User", "Amount", "Mode", "Date"],
    paymentRows.slice(0, 5).map(payment => [
      escapeHtml(payment.email),
      escapeHtml(formatPaymentAmount(payment)),
      escapeHtml(payment.mode),
      escapeHtml(formatDate(payment.createdAt))
    ])
  );
  document.getElementById("usersTable").innerHTML = renderTable(
    ["Name", "Email", "Joined", "Payment access"],
    adminData.users.map(user => [
      escapeHtml(user.full_name), escapeHtml(user.email),
      escapeHtml(formatDate(user.createdAt)),
      `<span class="status-badge ${user.payment_approved ? "status-paid" : ""}">${user.payment_approved ? "approved" : "not approved"}</span>`
    ])
  );
  document.getElementById("applicationsTable").innerHTML = renderTable(
    ["Applicant", "Email", "Phone", "Job", "Department", "Qualification", "CV", "Submitted", "Status", "Review"],
    applicationRows.map(application => [
      escapeHtml(application.name), escapeHtml(application.email), escapeHtml(application.phone),
      escapeHtml(application.job), escapeHtml(application.department || "Unassigned"), escapeHtml(application.qualification),
      application.hasCv ? `<a href="/api/admin/cv/${encodeURIComponent(application.id)}">Download CV</a>` : "—",
      escapeHtml(formatDate(application.submittedAt)),
      `<span class="status-badge">${escapeHtml(application.status.replaceAll("_", " "))}</span>`,
      application.status === "pending_review"
        ? `<div class="review-actions"><button class="review-button approve" data-review-application="${escapeHtml(application.id)}" data-action="accept">Accept &amp; email</button><button class="review-button reject" data-review-application="${escapeHtml(application.id)}" data-action="reject">Reject</button></div>`
        : application.status === "accepted" && application.registration_email_status !== "sent"
          ? `<button class="review-button approve" data-review-application="${escapeHtml(application.id)}" data-action="resend-invite">${application.registration_email_status === "failed" ? "Resend invitation" : "Send invitation"}</button>`
          : escapeHtml(application.registration_email_status === "sent" ? "Invitation sent" : "—")
    ])
  );
  const eligibleWorkers = adminData.workers.filter(worker => worker.paymentApproved);
  const workerSelect = document.getElementById("workWorkerSelect");
  const selectedWorker = workerSelect.value;
  workerSelect.innerHTML = `<option value="">Select an eligible worker</option>${eligibleWorkers.map(worker =>
    `<option value="${escapeHtml(worker.applicationId)}">${escapeHtml(worker.name)} — ${escapeHtml(worker.department)} (${escapeHtml(worker.job)})</option>`
  ).join("")}`;
  if (eligibleWorkers.some(worker => worker.applicationId === selectedWorker)) workerSelect.value = selectedWorker;
  const workersByDepartment = new Map();
  adminData.workers.forEach(worker => {
    if (!workersByDepartment.has(worker.department)) workersByDepartment.set(worker.department, []);
    workersByDepartment.get(worker.department).push(worker);
  });
  const workerRows = [...workersByDepartment.entries()].sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([department, workers]) => workers.map(worker => [
      escapeHtml(department), escapeHtml(worker.name), escapeHtml(worker.email), escapeHtml(worker.job),
      `<span class="status-badge ${worker.paymentApproved ? "status-paid" : ""}">${worker.paymentApproved ? "eligible" : "dashboard locked"}</span>`
    ]));
  document.getElementById("workWorkersTable").innerHTML = renderTable(
    ["Department", "Worker", "Email", "Accepted role", "Work access"], workerRows
  );
  document.getElementById("workTasksTable").innerHTML = renderTable(
    ["Department", "Worker", "Task", "Due", "Status", "Worker updates", "Email", "Actions"],
    adminData.workTasks.map(task => {
      const updates = task.updates || [];
      const updateHistory = updates.length
        ? updates.map(update => `<article class="work-admin-update"><small>${escapeHtml(update.status.replaceAll("_", " "))} · ${escapeHtml(formatDate(update.created_at))}</small><p>${escapeHtml(update.message)}</p>${update.link_url ? `<a href="${escapeHtml(update.link_url)}" target="_blank" rel="noopener noreferrer">Project link</a>` : ""}${update.file_url ? `<a href="${escapeHtml(update.file_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(update.attachment_name || "Download attachment")}</a>` : ""}</article>`).join("")
        : "No updates yet";
      const emailStatus = task.assignment_email_status === "sent"
        ? "Sent"
        : `<span class="status-badge ${task.assignment_email_status === "failed" ? "status-failed" : ""}">${escapeHtml(task.assignment_email_status)}</span>`;
      return [
        escapeHtml(task.department), escapeHtml(`${task.name}${task.email ? ` · ${task.email}` : ""}`),
        `<strong>${escapeHtml(task.title)}</strong><br><small>${escapeHtml(task.instructions)}</small>`,
        escapeHtml(task.due_date || "—"),
        `<span class="status-badge ${task.status === "completed" ? "status-paid" : ""}">${escapeHtml(task.status.replaceAll("_", " "))}</span>`,
        updateHistory,
        emailStatus,
        `<div class="review-actions"><button class="review-button approve" data-resend-work-email="${escapeHtml(task.id)}">Resend email</button>${task.status !== "completed" ? `<button class="review-button approve" data-complete-task="${escapeHtml(task.id)}">Mark complete</button>` : ""}</div>`
      ];
    })
  );
  document.getElementById("paymentsTable").innerHTML = renderTable(
    ["Reference", "User", "Name", "Amount", "Method / verification", "Reported sent", "Status", "Date", "Review"],
    paymentRows.map(payment => [
      escapeHtml(payment.reference), escapeHtml(payment.email), escapeHtml(payment.name),
      escapeHtml(formatPaymentAmount(payment)),
      payment.wire_reference
        ? `<strong>Manual bank wire</strong><br><small>Confirm the funds arrived in the bank account before approving.</small>`
        : escapeHtml(payment.mode),
      payment.wire_reference
        ? escapeHtml(payment.wire_submitted_at ? formatDate(payment.wire_submitted_at) : "Not reported")
        : "—",
      `<span class="status-badge ${payment.status === "approved" ? "status-paid" : ""}">${escapeHtml(payment.status.replaceAll("_", " "))}</span>`,
      escapeHtml(formatDate(payment.createdAt)),
      payment.status === "pending_review"
        ? `<div class="review-actions"><button class="review-button approve" data-review-payment="${escapeHtml(payment.id)}" data-wire-payment="${payment.wire_reference ? "true" : "false"}" data-action="approve">${payment.wire_reference ? "Confirm funds &amp; unlock" : "Approve access"}</button><button class="review-button reject" data-review-payment="${escapeHtml(payment.id)}" data-action="reject">Reject</button></div>`
        : "—"
    ])
  );
}

async function loadAdminData() {
  dataMessage.textContent = "";
  try {
    const response = await fetch("/api/admin/data");
    const result = await response.json();
    if (response.status === 401) {
      loginWrap.hidden = false;
      adminLayout.hidden = true;
      return false;
    }
    if (!response.ok) throw new Error(result.error || "Could not load admin data.");
    adminData = result;
    loginWrap.hidden = true;
    adminLayout.hidden = false;
    renderAdminData();
    return true;
  } catch (error) {
    dataMessage.textContent = error.message;
    dataMessage.classList.add("error");
    return false;
  }
}

assignWorkForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = assignWorkForm.querySelector("button[type=submit]");
  button.disabled = true;
  dataMessage.textContent = "";
  dataMessage.classList.remove("error");
  try {
    const response = await fetch("/api/admin/work/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(assignWorkForm)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not assign work.");
    assignWorkForm.reset();
    const refreshed = await loadAdminData();
    if (!refreshed) {
      dataMessage.textContent = "Work was assigned, but the admin view could not refresh. Try Refresh data.";
      dataMessage.classList.add("error");
      return;
    }
    dataMessage.textContent = result.emailSent
      ? "Work assigned and the worker was emailed."
      : "Work was saved, but the assignment email failed. Check Brevo and use Resend email.";
    if (!result.emailSent) dataMessage.classList.add("error");
  } catch (error) {
    dataMessage.textContent = error.message;
    dataMessage.classList.add("error");
  } finally {
    button.disabled = false;
  }
});

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = loginForm.querySelector("button[type=submit]");
  button.disabled = true;
  loginMessage.textContent = "";
  try {
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(loginForm)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Admin login failed.");
    loginForm.reset();
    await loadAdminData();
  } catch (error) {
    loginMessage.textContent = error.message;
    loginMessage.classList.add("error");
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll(".admin-nav-item").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".admin-nav-item").forEach(item => item.classList.toggle("active", item === button));
    document.querySelectorAll(".admin-section").forEach(section => {
      section.hidden = section.id !== `section-${button.dataset.section}`;
    });
    document.getElementById("adminSectionTitle").textContent = button.textContent;
  });
});

document.getElementById("refreshAdmin").addEventListener("click", loadAdminData);

document.addEventListener("click", async event => {
  const button = event.target.closest("[data-review-application], [data-review-payment], [data-complete-task], [data-resend-work-email]");
  if (!button) return;
  button.disabled = true;
  dataMessage.textContent = "";
  dataMessage.classList.remove("error");
  try {
    let endpoint;
    if (button.dataset.reviewApplication) {
      endpoint = `/api/admin/applications/${encodeURIComponent(button.dataset.reviewApplication)}/${button.dataset.action}`;
    } else if (button.dataset.reviewPayment) {
      endpoint = `/api/admin/payments/${encodeURIComponent(button.dataset.reviewPayment)}/${button.dataset.action}`;
    } else if (button.dataset.completeTask) {
      endpoint = `/api/admin/work/tasks/${encodeURIComponent(button.dataset.completeTask)}/complete`;
    } else {
      endpoint = `/api/admin/work/tasks/${encodeURIComponent(button.dataset.resendWorkEmail)}/email`;
    }
    const response = await fetch(endpoint, { method: "POST" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not update this review.");
    const successMessage = button.dataset.reviewApplication && button.dataset.action !== "reject"
      ? "Application accepted and registration invitation emailed."
      : button.dataset.reviewPayment && button.dataset.action === "approve"
        ? button.dataset.wirePayment === "true"
          ? "Funds confirmed. The user's dashboard is now unlocked."
          : "Payment approved. The user's dashboard is now unlocked."
        : button.dataset.completeTask
          ? "Task marked as complete."
          : button.dataset.resendWorkEmail
            ? "Work assignment email sent."
            : "Review updated.";
    await loadAdminData();
    dataMessage.textContent = successMessage;
  } catch (error) {
    await loadAdminData();
    dataMessage.textContent = error.message;
    dataMessage.classList.add("error");
    button.disabled = false;
  }
});

document.getElementById("adminLogout").addEventListener("click", async () => {
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("Could not log out.");
    window.location.reload();
  } catch (error) {
    dataMessage.textContent = error.message;
    dataMessage.classList.add("error");
  }
});

fetch("/api/session").then(response => response.json()).then(session => {
  if (session.authenticated && session.role === "admin") {
    loginWrap.hidden = true;
    loadAdminData();
  }
}).catch(() => {
  loginMessage.textContent = "Could not check admin sign-in.";
  loginMessage.classList.add("error");
});
