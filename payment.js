const checkoutButton = document.getElementById("checkoutButton");
const paymentMessage = document.getElementById("paymentMessage");
const callbackReference = new URLSearchParams(window.location.search).get("reference");
let paymentPollAttempts = 0;

function showMessage(message, isError = false) {
  paymentMessage.textContent = message;
  paymentMessage.classList.toggle("error", isError);
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The server returned an invalid response. Please try again.");
  }
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

function pollForApproval() {
  if (paymentPollAttempts >= 120) {
    showMessage("Your payment is awaiting review. Refresh this page later to check again.");
    return;
  }
  paymentPollAttempts += 1;
  window.setTimeout(async () => {
    try {
      const session = await requestJson("/api/session");
      if (session.user && session.user.paymentApproved) {
        window.location.replace("/dashboard");
        return;
      }
      if (session.user && session.user.paymentStatus === "rejected") {
        checkoutButton.disabled = true;
        checkoutButton.textContent = "Payment not approved";
        showMessage("Your payment was not approved. Contact CareerPath support; please do not pay again.");
        return;
      }
      if (session.user && session.user.paymentStatus === "pending_review") {
        pollForApproval();
      } else {
        checkoutButton.disabled = false;
        checkoutButton.textContent = "Continue to Paystack";
        showMessage("Payment is no longer awaiting review. Contact support if you believe this is an error.");
      }
    } catch (error) {
      showMessage(error.message, true);
    }
  }, 5000);
}

async function checkPaymentAccess() {
  try {
    const session = await requestJson("/api/session");
    if (!session.authenticated || session.role !== "user") {
      window.location.replace("/register");
      return;
    }
    if (session.user.paymentApproved) {
      window.location.replace("/dashboard");
      return;
    }
    const config = await requestJson("/api/paystack/config");
    document.getElementById("membershipPrice").textContent =
      `₦${Number(config.amountNgn).toLocaleString("en-NG")}`;

    if (callbackReference) {
      checkoutButton.disabled = true;
      checkoutButton.textContent = "Verifying payment...";
      showMessage("Checking the payment securely with Paystack...");
      const result = await requestJson(`/api/paystack/verify?reference=${encodeURIComponent(callbackReference)}`);
      window.history.replaceState({}, "", "/payment");
      if (result.status === "pending_review") {
        checkoutButton.textContent = "Payment awaiting review";
        showMessage("Paystack confirmed your payment. An administrator must approve it before your dashboard is unlocked.");
        pollForApproval();
      } else if (result.status === "approved") {
        window.location.replace("/dashboard");
      } else if (result.status === "rejected") {
        checkoutButton.textContent = "Payment not approved";
        showMessage("Your payment was not approved. Contact CareerPath support; please do not pay again.");
      } else if (result.status === "failed") {
        checkoutButton.disabled = false;
        checkoutButton.textContent = "Try Paystack checkout again";
        showMessage("Paystack did not confirm an approved payment. You can try checkout again or contact support.");
      } else {
        checkoutButton.disabled = false;
        checkoutButton.textContent = "Try Paystack checkout again";
        showMessage("The payment is not confirmed yet. Check your bank or card before trying again.");
      }
      return;
    }

    if (session.user.paymentStatus === "pending_review") {
      checkoutButton.disabled = true;
      checkoutButton.textContent = "Payment awaiting review";
      showMessage("Your payment is awaiting administrator approval.");
      pollForApproval();
    } else if (session.user.paymentStatus === "rejected") {
      checkoutButton.disabled = true;
      checkoutButton.textContent = "Payment not approved";
      showMessage("Your payment was not approved. Contact CareerPath support for help; please do not pay again.");
    } else {
      checkoutButton.disabled = false;
      checkoutButton.textContent = "Continue to Paystack";
    }
  } catch (error) {
    checkoutButton.disabled = true;
    showMessage(error.message, true);
  }
}

checkoutButton.addEventListener("click", async () => {
  checkoutButton.disabled = true;
  showMessage("Preparing secure Paystack checkout...");
  try {
    const result = await requestJson("/api/paystack/checkout", { method: "POST" });
    if (result.next) {
      window.location.replace(result.next);
      return;
    }
    if (!result.url) throw new Error("Paystack did not return a checkout link.");
    window.location.assign(result.url);
  } catch (error) {
    showMessage(error.message, true);
    checkoutButton.disabled = false;
  }
});

checkPaymentAccess();
