const dashboardMessage = document.getElementById("dashboardMessage");
let userApplications = [];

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
        <span>${escapeHtml(application.qualification)}${submittedDate ? ` · Applied ${escapeHtml(submittedDate)}` : ""}</span>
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

function showSection(name) {
  const sectionNames = ["overview", "workspace", "profile", "membership"];
  const sectionTitles = {
    overview: "Overview",
    workspace: "Workspace",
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
  } catch (error) {
    dashboardMessage.textContent = error.message;
    dashboardMessage.classList.add("error");
  }
}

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

showSection(window.location.hash === "#workspace" ? "workspace" : "overview");
loadDashboard();
