const dashboardMessage = document.getElementById("dashboardMessage");
let userApplications = [];
let userWorkTasks = [];

function escapeHtml(value) {
  const element = document.createElement("div");
  element.textContent = value == null ? "" : String(value);
  return element.innerHTML;
}

function applicationMarkup(application) {
  const submitted = new Date(application.submittedAt);
  const submittedDate = Number.isNaN(submitted.getTime()) ? "" : submitted.toLocaleDateString();
  return `
    <article class="application-row">
      <div>
        <strong>${escapeHtml(application.job)}</strong>
        <span>${escapeHtml(application.department || "Unassigned")} · ${escapeHtml(application.qualification)}${submittedDate ? ` · Applied ${escapeHtml(submittedDate)}` : ""}</span>
      </div>
      <span class="status-badge">${escapeHtml(application.status)}</span>
    </article>`;
}

function renderApplicationLists() {
  document.getElementById("applicationCount").textContent = String(userApplications.length);
  const emptyMessage = "<p>You have not applied for any jobs yet. Your submitted applications will appear here.</p>";
  const allApplications = userApplications.length
    ? `<div class="application-list">${userApplications.slice().reverse().map(applicationMarkup).join("")}</div>`
    : emptyMessage;
  document.getElementById("applicationsList").innerHTML = allApplications;
  const recent = userApplications.length
    ? `<div class="application-list">${userApplications.slice(-3).reverse().map(applicationMarkup).join("")}</div>`
    : emptyMessage;
  document.getElementById("recentApplications").innerHTML = recent;
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function renderWorkTasks() {
  document.getElementById("workTaskCount").textContent = String(userWorkTasks.length);
  if (!userWorkTasks.length) {
    document.getElementById("workTasksList").innerHTML = '<div class="dashboard-card"><p>No work has been assigned to you yet.</p></div>';
    return;
  }
  document.getElementById("workTasksList").innerHTML = userWorkTasks.map(task => {
    const updatesMarkup = task.updates.length
      ? `<div class="work-update-history"><h3>Progress history</h3>${task.updates.map(update => {
        const projectUrl = safeHttpsUrl(update.link_url);
        const fileUrl = safeHttpsUrl(update.file_url);
        return `<article class="work-update-row"><span class="status-badge">${escapeHtml(update.status.replaceAll("_", " "))} · ${escapeHtml(new Date(update.created_at).toLocaleString())}</span><p>${escapeHtml(update.message)}</p>${projectUrl ? `<a href="${escapeHtml(projectUrl)}" target="_blank" rel="noopener noreferrer">Open project link</a>` : ""}${fileUrl ? `<a href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(update.attachment_name || "Download attachment")}</a>` : ""}</article>`;
      }).join("")}</div>`
      : '<p class="work-empty-updates">No progress updates yet.</p>';
    const statusText = task.status.replaceAll("_", " ");
    const updateForm = task.status === "completed" ? "" : `
      <form class="account-form work-update-form" data-work-task="${escapeHtml(task.id)}">
        <label>Progress note
          <textarea name="message" rows="3" maxlength="3000" required placeholder="Describe what you have completed or what you are working on."></textarea>
        </label>
        <label>Project or GitHub link (optional)
          <input type="url" name="linkUrl" maxlength="2048" placeholder="https://…">
        </label>
        <label>Attach a file (optional, max 5 MB)
          <input type="file" name="attachment" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.txt">
        </label>
        <div class="work-update-actions">
          <button class="outline-button" type="submit" value="in_progress">Save progress</button>
          <button class="primary-button" type="submit" value="submitted">Submit work</button>
        </div>
      </form>`;
    return `<article class="dashboard-card work-task-card">
      <div class="work-task-heading"><div><p class="eyebrow">${escapeHtml(task.department || "CareerPath project")}</p><h2>${escapeHtml(task.title)}</h2></div><span class="status-badge ${task.status === "completed" ? "status-paid" : ""}">${escapeHtml(statusText)}</span></div>
      <p class="work-task-instructions">${escapeHtml(task.instructions).replace(/\n/g, "<br>")}</p>
      <p class="work-task-due">${task.due_date ? `Due ${escapeHtml(new Date(`${task.due_date}T00:00:00`).toLocaleDateString())}` : "No due date"}</p>
      ${updatesMarkup}${updateForm}
    </article>`;
  }).join("");
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read the selected file."));
    reader.readAsDataURL(file);
  });
}

function showSection(name) {
  const sectionNames = ["overview", "workspace", "work", "profile", "membership"];
  const sectionTitles = {
    overview: "Overview",
    workspace: "Workspace",
    work: "My work",
    profile: "My profile",
    membership: "Membership"
  };
  if (!sectionNames.includes(name)) return;
  document.querySelectorAll(".job-dashboard-section").forEach(section => {
    section.hidden = section.id !== `section-${name}`;
  });
  document.querySelectorAll(".job-nav-item").forEach(button => {
    const active = button.dataset.section === name;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.getElementById("dashboardTitle").textContent = sectionTitles[name];
}

document.querySelectorAll(".job-nav-item").forEach(button => {
  button.addEventListener("click", () => showSection(button.dataset.section));
});
document.querySelectorAll("[data-open-section]").forEach(button => {
  button.addEventListener("click", () => showSection(button.dataset.openSection));
});

async function loadDashboard() {
  try {
    const response = await fetch("/api/dashboard");
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace("/register");
      return;
    }
    if (response.status === 402) {
      window.location.replace(result.next);
      return;
    }
    if (!response.ok) throw new Error(result.error || "Could not load dashboard.");

    const user = result.user;
    userApplications = result.applications;
    userWorkTasks = result.workTasks || [];
    document.getElementById("welcomeHeading").textContent = `Welcome, ${user.name}`;
    document.getElementById("userShortName").textContent = user.name;
    document.getElementById("userInitials").textContent = user.name
      .split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join("");
    document.getElementById("profileName").textContent = user.name;
    document.getElementById("emailValue").textContent = user.email;
    document.getElementById("paidAtValue").textContent = user.paidAt
      ? `Confirmed ${new Date(user.paidAt).toLocaleDateString()}`
      : "";
    renderApplicationLists();
    renderWorkTasks();
  } catch (error) {
    dashboardMessage.textContent = error.message;
    dashboardMessage.classList.add("error");
  }
}

document.addEventListener("submit", async event => {
  const form = event.target.closest(".work-update-form");
  if (!form) return;
  event.preventDefault();
  const buttons = [...form.querySelectorAll('button[type="submit"]')];
  buttons.forEach(button => { button.disabled = true; });
  dashboardMessage.textContent = "";
  dashboardMessage.classList.remove("error");
  try {
    const selectedFile = form.elements.attachment.files[0];
    const attachment = selectedFile
      ? { name: selectedFile.name, data: await readFileAsDataUrl(selectedFile) }
      : null;
    const response = await fetch(`/api/work/tasks/${encodeURIComponent(form.dataset.workTask)}/updates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: form.elements.message.value,
        linkUrl: form.elements.linkUrl.value,
        status: event.submitter?.value || "in_progress",
        attachment
      })
    });
    const result = await response.json();
    if (response.status === 402) {
      window.location.assign(result.next);
      return;
    }
    if (!response.ok) throw new Error(result.error || "Could not save your update.");
    await loadDashboard();
    showSection("work");
    dashboardMessage.textContent = "Your progress update was shared with the CareerPath admin.";
  } catch (error) {
    dashboardMessage.textContent = error.message;
    dashboardMessage.classList.add("error");
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});

document.getElementById("logoutButton").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (!response.ok) throw new Error("Could not log out. Please try again.");
    window.location.replace("/");
  } catch (error) {
    dashboardMessage.textContent = error.message;
    dashboardMessage.classList.add("error");
    button.disabled = false;
  }
});

showSection(window.location.hash === "#work" ? "work" : window.location.hash === "#workspace" ? "workspace" : "overview");
loadDashboard();
