const startTransferButton = document.getElementById("startTransferButton");
const markTransferSentButton = document.getElementById("markTransferSentButton");
const wireDetails = document.getElementById("wireDetails");
const paymentMessage = document.getElementById("paymentMessage");
let activePayment = null;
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

function renderTransfer(result) {
  if (result.next) {
    window.location.replace(result.next);
    return;
  }

  activePayment = result.payment;
  if (!activePayment) {
    wireDetails.hidden = true;
    startTransferButton.hidden = false;
    startTransferButton.disabled = false;
    markTransferSentButton.hidden = true;
    showMessage("Generate a transfer reference before sending money.");
    return;
  }

  const instructions = result.instructions;
  document.getElementById("wireReference").textContent = activePayment.wire_reference;
  document.getElementById("wireBankName").textContent = instructions.bankName;
  document.getElementById("wireAccountName").textContent = instructions.accountName;
  document.getElementById("wireAccountNumber").textContent = instructions.accountNumber;
  document.getElementById("wireSwiftBic").textContent = instructions.swiftBic;
  document.getElementById("wireBankAddress").textContent = instructions.bankAddress;
  const intermediaryRow = document.getElementById("wireIntermediaryRow");
  intermediaryRow.hidden = !instructions.intermediaryBank;
  document.getElementById("wireIntermediaryBank").textContent = instructions.intermediaryBank;
  wireDetails.hidden = false;
  startTransferButton.hidden = true;

  if (activePayment.status === "pending_review") {
    markTransferSentButton.hidden = true;
    showMessage("Transfer reported as sent. An administrator will verify the receiving bank account before unlocking your dashboard.");
    pollForPaymentReview();
    return;
  }

  markTransferSentButton.hidden = false;
  markTransferSentButton.disabled = false;
  showMessage("Send exactly $100 USD and include the reference shown above.");
}

async function loadTransfer() {
  const result = await requestJson("/api/wire-transfer");
  renderTransfer(result);
}

async function pollForPaymentReview() {
  if (paymentPollAttempts >= 120) {
    showMessage("Your transfer is awaiting verification. Refresh this page later to check for approval.");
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
      const result = await requestJson("/api/wire-transfer");
      renderTransfer(result);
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
    await loadTransfer();
  } catch (error) {
    showMessage(error.message, true);
  }
}

startTransferButton.addEventListener("click", async () => {
  startTransferButton.disabled = true;
  showMessage("Preparing your transfer reference...");
  try {
    const result = await requestJson("/api/wire-transfer", { method: "POST" });
    renderTransfer(result);
  } catch (error) {
    showMessage(error.message, true);
    startTransferButton.disabled = false;
  }
});

markTransferSentButton.addEventListener("click", async () => {
  if (!activePayment) return;
  markTransferSentButton.disabled = true;
  showMessage("Submitting your transfer notification...");
  try {
    const result = await requestJson(`/api/wire-transfer/${encodeURIComponent(activePayment.id)}/submit`, {
      method: "POST"
    });
    activePayment.status = result.status;
    renderTransfer({ payment: activePayment, instructions: {
      bankName: document.getElementById("wireBankName").textContent,
      accountName: document.getElementById("wireAccountName").textContent,
      accountNumber: document.getElementById("wireAccountNumber").textContent,
      swiftBic: document.getElementById("wireSwiftBic").textContent,
      bankAddress: document.getElementById("wireBankAddress").textContent,
      intermediaryBank: document.getElementById("wireIntermediaryBank").textContent
    } });
  } catch (error) {
    showMessage(error.message, true);
    markTransferSentButton.disabled = false;
  }
});

checkPaymentAccess();
