const checkoutButton = document.getElementById("checkoutButton");
const paymentMessage = document.getElementById("paymentMessage");
const checkoutState = new URLSearchParams(window.location.search).get("checkout");
let paymentPollAttempts = 0;

async function checkPaymentAccess() {
  try {
    const response = await fetch("/api/session");
    const session = await response.json();
    if (!session.authenticated || session.role !== "user") {
      window.location.replace("/register");
      return;
    }
    if (session.user.paymentApproved) {
      window.location.replace("/dashboard");
      return;
    }
    if (session.user.paymentStatus === "pending_review") {
      checkoutButton.disabled = true;
      checkoutButton.textContent = "Payment awaiting review";
      paymentMessage.textContent = "Stripe confirmed your payment. Your dashboard will open after an administrator approves it.";
      if (paymentPollAttempts < 120) {
        paymentPollAttempts += 1;
        window.setTimeout(checkPaymentAccess, 5000);
      } else {
        paymentMessage.textContent += " Refresh this page later to check again.";
      }
      return;
    }
    if (session.user.paymentStatus === "rejected") {
      checkoutButton.disabled = true;
      checkoutButton.textContent = "Payment not approved";
      paymentMessage.textContent = "Your payment was not approved. Contact CareerPath support for help; please do not pay again.";
      return;
    }
    if (checkoutState === "success") {
      if (session.user.paymentStatus === "checkout_pending" && paymentPollAttempts < 12) {
        checkoutButton.disabled = true;
        checkoutButton.textContent = "Confirming payment...";
        paymentMessage.textContent = "Stripe is confirming your payment. This page will update automatically.";
        paymentPollAttempts += 1;
        window.setTimeout(checkPaymentAccess, 5000);
        return;
      }
      checkoutButton.disabled = false;
      checkoutButton.textContent = "Continue to secure payment";
      paymentMessage.textContent = "Payment is not confirmed yet. You can refresh this page or try checkout again.";
    } else if (checkoutState === "cancelled") {
      paymentMessage.textContent = "Checkout was cancelled. You can try again when ready.";
    }
  } catch {
    paymentMessage.textContent = "Unable to check your account. Please try again.";
  }
}

checkoutButton.addEventListener("click", async () => {
  checkoutButton.disabled = true;
  paymentMessage.textContent = "Preparing secure Stripe checkout...";
  try {
    const response = await fetch("/api/checkout", { method: "POST" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not start payment.");
    if (result.next) {
      window.location.assign(result.next);
      return;
    }
    if (!result.url) throw new Error("Stripe did not return a checkout link.");
    window.location.assign(result.url);
  } catch (error) {
    paymentMessage.textContent = error.message;
    paymentMessage.classList.add("error");
    checkoutButton.disabled = false;
  }
});

checkPaymentAccess();
