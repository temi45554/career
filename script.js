const applicationForm = document.getElementById("applicationForm");
const toast = document.getElementById("toast");
const applyModal = document.getElementById("applyModal");
const closeApplyModal = document.getElementById("closeApplyModal");
const menuToggle = document.getElementById("menuToggle");
const mainNavigation = document.getElementById("mainNavigation");

function closeNavigation() {
  mainNavigation.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open navigation");
}

menuToggle.addEventListener("click", () => {
  const isOpen = mainNavigation.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(isOpen));
  menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
});

mainNavigation.querySelectorAll("a").forEach(link => {
  link.addEventListener("click", () => {
    mainNavigation.querySelectorAll("a").forEach(item => item.classList.toggle("active", item === link));
    closeNavigation();
  });
});

function openApplyModal() {
  applyModal.hidden = false;
  document.body.style.overflow = "hidden";
  applicationForm.elements.name.focus();
}

function closeApplyForm() {
  applyModal.hidden = true;
  document.body.style.overflow = "";
}

document.querySelectorAll("[data-apply]").forEach(button => {
  button.addEventListener("click", openApplyModal);
});

closeApplyModal.addEventListener("click", closeApplyForm);
applyModal.addEventListener("click", event => {
  if (event.target === applyModal) closeApplyForm();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !applyModal.hidden) closeApplyForm();
});

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 3000);
}

applicationForm.addEventListener("submit", event => {
  event.preventDefault();
  submitApplication();
});

async function submitApplication() {
  const button = applicationForm.querySelector("button[type=submit]");
  const cv = applicationForm.elements.cv.files[0];
  if (!cv || cv.size > 5 * 1024 * 1024) {
    showToast("Your CV must be 5 MB or smaller");
    return;
  }
  button.disabled = true;
  try {
    const cvData = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read your CV file."));
      reader.readAsDataURL(cv);
    });
    const data = Object.fromEntries(new FormData(applicationForm));
    data.cv = { name: cv.name, data: cvData };
    delete data.consent;
    const response = await fetch("/api/applications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your application could not be sent.");
    applicationForm.reset();
    closeApplyForm();
    if (result.tracked) {
      window.location.assign("/dashboard#workspace");
      return;
    }
    showToast("Application sent successfully");
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
}
