const registerForm = document.getElementById("registerForm");
const loginForm = document.getElementById("loginForm");
const message = document.getElementById("formMessage");
const showLogin = document.getElementById("showLogin");
const token = new URLSearchParams(window.location.search).get("token") || "";
const inviteToken = document.getElementById("inviteToken");
const registerSubmit = document.getElementById("registerSubmit");
inviteToken.value = token;

if (!token) {
  registerSubmit.disabled = true;
  setMessage("Use the registration link in your application acceptance email to create an account.");
}

function setMessage(text, isError = true) {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

async function submitAccountForm(form, endpoint) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  setMessage("");
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not complete your request.");
    window.location.assign(result.next);
  } catch (error) {
    setMessage(error.message);
  } finally {
    button.disabled = false;
  }
}

registerForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!token) {
    setMessage("A valid application invitation is required to register.");
    return;
  }
  submitAccountForm(registerForm, "/api/register");
});

loginForm.addEventListener("submit", event => {
  event.preventDefault();
  submitAccountForm(loginForm, "/api/login");
});

showLogin.addEventListener("click", event => {
  event.preventDefault();
  registerForm.hidden = !registerForm.hidden;
  loginForm.hidden = !loginForm.hidden;
  showLogin.textContent = loginForm.hidden ? "Log in" : "Create an account";
  setMessage("");
});

if (new URLSearchParams(window.location.search).get("login") === "1") {
  registerForm.hidden = true;
  loginForm.hidden = false;
  showLogin.textContent = "Create an account";
  setMessage("");
}

fetch("/api/session").then(response => response.json()).then(result => {
  if (result.authenticated && !token) {
    window.location.replace(result.role === "admin" ? "/admin" :
      result.user.paymentStatus === "paid" ? "/dashboard" : "/payment");
  }
}).catch(() => setMessage("CareerPath server is unavailable. Start it with node server.js."));
