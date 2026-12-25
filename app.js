(() => {
  "use strict";

  const cfg = window.GPB_CONFIG || {};
  const $ = id => document.getElementById(id);
  const say = (id, message, isError = false) => {
    const node = $(id);
    if (!node) return;
    node.textContent = message || "";
    node.classList.toggle("error", Boolean(isError));
  };
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const money = (amount, currency = "USD") => new Intl.NumberFormat(undefined, {
    style: "currency", currency
  }).format(Number(amount || 0));
  const formatDate = value => {
    const date = value ? new Date(value) : new Date();
    return Number.isNaN(date.getTime()) ? new Date().toLocaleString() : date.toLocaleString();
  };

  function displayTransactionType(value) {
    const type = String(value || "").trim().toLowerCase();
    if (type === "simulated_credit") return "Deposit";
    if (!type) return "Account transaction";
    return type.replace(/_/g, " ").replace(/\b\w/g, char => char.toUpperCase());
  }

  $("year").textContent = new Date().getFullYear();

  if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    say("auth-message", "The account portal is not configured. Check config.js and reload the page.", true);
    return;
  }

  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let currentUser = null;
  let currentProfile = null;
  let currentAccount = null;
  let ledgerCache = [];
  let handlingSession = false;
  let recoveryMode = false;
  let withdrawalAccessEnabled = false;

  function showApp(isSignedIn) {
    $("auth-view").classList.toggle("hidden", isSignedIn);
    $("app-view").classList.toggle("hidden", !isSignedIn);
    $("logout").classList.toggle("hidden", !isSignedIn);
  }

  function calculateBalance(entries) {
    return (entries || []).reduce((total, entry) =>
      total + (String(entry.direction).toLowerCase() === "credit" ? 1 : -1) * Number(entry.amount || 0), 0);
  }

  function makeReference(prefix, id) {
    const compact = String(id || crypto.randomUUID()).replace(/-/g, "").slice(0, 12).toUpperCase();
    return `${prefix}-${compact}`;
  }

  function renderLedger(entries) {
    ledgerCache = entries || [];
    const list = $("ledger-list");
    if (!ledgerCache.length) {
      list.innerHTML = '<div class="empty-state">No transactions have been recorded yet.</div>';
      return;
    }
    list.innerHTML = ledgerCache.map((entry, index) => {
      const credit = String(entry.direction).toLowerCase() === "credit";
      const ref = makeReference(credit ? "GPB-CR" : "GPB-DR", entry.id);
      return `<div class="activity-row">
        <div class="activity-main">
          <div class="activity-title">${escapeHtml(entry.description || (credit ? "Credit entry" : "Debit entry"))}</div>
          <div class="activity-sub">${escapeHtml(formatDate(entry.created_at))} · ${escapeHtml(displayTransactionType(entry.entry_type || "Account entry"))}</div>
          <button class="receipt-link" type="button" data-receipt-index="${index}">View receipt</button>
        </div>
        <div class="activity-amount ${credit ? "credit-text" : "debit-text"}">${credit ? "+" : "−"}${escapeHtml(money(entry.amount, entry.currency))}</div>
      </div>`;
    }).join("");
  }

  function showReceipt(details) {
    $("app-view").classList.add("hidden");
    $("auth-view").classList.add("hidden");
    $("receipt-view").classList.remove("hidden");
    $("receipt-amount").textContent = money(details.amount, details.currency);
    $("receipt-type").textContent = details.type || "Account transaction";
    $("receipt-reference").textContent = details.reference || makeReference("GPB-TXN", details.id);
    $("receipt-account").textContent = details.accountRef || currentAccount?.account_ref || "—";
    $("receipt-balance").textContent = details.balance == null
      ? $("balance").textContent
      : money(details.balance, details.currency);
    $("receipt-date").textContent = formatDate(details.createdAt);
    $("receipt-description").textContent = details.description || "Account transaction";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeReceipt() {
    $("receipt-view").classList.add("hidden");
    if (currentUser) $("app-view").classList.remove("hidden");
    else $("auth-view").classList.remove("hidden");
  }

  function setWithdrawalAccess(enabled, message = "") {
    withdrawalAccessEnabled = Boolean(enabled);
    const form = $("withdraw-form");
    if (form) form.classList.toggle("hidden", !withdrawalAccessEnabled);
    const messageNode = $("withdraw-message");
    if (messageNode) {
      messageNode.textContent = message || "";
      messageNode.classList.remove("error");
    }
  }

  async function refreshWithdrawalAccess() {
    setWithdrawalAccess(false, "Checking withdrawal access…");
    if (!currentAccount) {
      setWithdrawalAccess(false, "Withdrawal access is not enabled for this account. Please contact customer support.");
      return;
    }
    const { data, error } = await client
      .from("withdrawal_access")
      .select("enabled")
      .eq("account_id", currentAccount.id)
      .maybeSingle();

    if (error) {
      setWithdrawalAccess(false, "Withdrawal access could not be verified. Please contact customer support.");
      console.error("Withdrawal access lookup failed:", error.message);
      return;
    }
    if (data?.enabled === true) setWithdrawalAccess(true);
    else setWithdrawalAccess(false, "Withdrawal access is not enabled for this account. Please contact customer support.");
  }

  async function refreshAccount() {
    if (!currentUser) return;

    const { data: profile, error: profileError } = await client
      .from("profiles").select("id,full_name,role").eq("id", currentUser.id).single();

    if (profileError) {
      say("global-message", `Could not load your profile: ${profileError.message}`, true);
      return;
    }

    currentProfile = profile;
    $("welcome").textContent = `Welcome, ${profile.full_name || "Customer"}`;
    $("profile-email").textContent = currentUser.email || "";
    $("admin-panel").classList.toggle("hidden", profile.role !== "admin");

    const { data: accounts, error: accountError } = await client
      .from("accounts").select("id,owner_id,account_ref,currency,status,created_at")
      .eq("owner_id", currentUser.id).order("created_at", { ascending: false }).limit(1);

    if (accountError) {
      say("global-message", `Could not load your account: ${accountError.message}`, true);
      return;
    }

    currentAccount = accounts?.[0] || null;

    if (!currentAccount) {
      $("account-number").textContent = "Not assigned";
      $("account-status").textContent = "—";
      $("account-currency").textContent = "USD";
      $("balance").textContent = money(0, "USD");
      $("ledger-list").innerHTML = '<div class="empty-state">No account has been assigned to this login yet.</div>';
      ledgerCache = [];
      setWithdrawalAccess(false, "Withdrawal access is not enabled for this account. Please contact customer support.");
      say("global-message", "Your login is active, but an account has not yet been assigned.", false);
      if (profile.role === "admin") await loadAdmin();
      return;
    }

    await refreshWithdrawalAccess();
    $("account-number").textContent = currentAccount.account_ref;
    $("account-status").textContent = currentAccount.status;
    $("account-currency").textContent = currentAccount.currency;

    const { data: ledger, error: ledgerError } = await client
      .from("ledger_entries").select("id,account_id,entry_type,direction,amount,currency,description,created_at,simulation_only")
      .eq("account_id", currentAccount.id).order("created_at", { ascending: false }).limit(100);

    if (ledgerError) {
      say("global-message", `Could not load account activity: ${ledgerError.message}`, true);
      return;
    }

    const balance = calculateBalance(ledger || []);
    $("balance").textContent = money(balance, currentAccount.currency);
    renderLedger(ledger || []);

    const { data: requests, error: requestsError } = await client
      .from("transfer_requests").select("id,beneficiary_name,amount,currency,status,created_at")
      .eq("account_id", currentAccount.id).order("created_at", { ascending: false }).limit(20);

    if (requestsError) {
      $("transfer-list").innerHTML = `<div class="empty-state">Could not load transfer requests: ${escapeHtml(requestsError.message)}</div>`;
    } else if (!requests?.length) {
      $("transfer-list").innerHTML = '<div class="empty-state">You have no transfer requests.</div>';
    } else {
      $("transfer-list").innerHTML = requests.map(request => `<div class="activity-row">
        <div class="activity-main"><div class="activity-title">${escapeHtml(request.beneficiary_name)}</div>
        <div class="activity-sub">${escapeHtml(formatDate(request.created_at))} · ${escapeHtml(money(request.amount, request.currency))}</div></div>
        <span class="pill">${escapeHtml(request.status || "submitted")}</span>
      </div>`).join("");
    }

    if (profile.role === "admin") await loadAdmin();
    say("global-message", "");
  }

  async function loadAdmin() {
    const { data: accounts, error } = await client
      .from("admin_account_directory").select("*").order("created_at", { ascending: false });

    if (error) {
      $("customer-list").innerHTML = `<div class="empty-state">Could not load customer directory: ${escapeHtml(error.message)}</div>`;
      return;
    }

    const { data: permissions, error: permissionError } = await client
      .from("withdrawal_access").select("account_id,enabled");
    const permissionMap = new Map((permissions || []).map(row => [row.account_id, row.enabled === true]));

    $("credit-account").innerHTML = '<option value="">Choose an account</option>' +
      (accounts || []).map(account =>
        `<option value="${escapeHtml(account.account_id)}">${escapeHtml(account.full_name)} · ${escapeHtml(account.account_ref)}</option>`
      ).join("");

    const permissionWarning = permissionError
      ? `<div class="error">Could not read withdrawal permissions: ${escapeHtml(permissionError.message)}</div>`
      : "";

    $("customer-list").innerHTML = permissionWarning + (accounts?.length ? accounts.map(account => {
      const enabled = permissionMap.get(account.account_id) === true;
      return `
        <div class="activity-row">
          <div class="activity-main">
            <div class="activity-title">${escapeHtml(account.full_name)}</div>
            <div class="activity-sub">${escapeHtml(account.email || "")} · ${escapeHtml(account.account_ref)}</div>
            <div class="activity-sub">Withdrawal access: <strong>${enabled ? "Enabled" : "Disabled"}</strong></div>
          </div>
          <div class="activity-actions">
            <span class="pill">${escapeHtml(account.status || "active")}</span>
            <button type="button" class="secondary-button" data-withdrawal-account="${escapeHtml(account.account_id)}" data-withdrawal-enabled="${enabled ? "true" : "false"}" ${permissionError ? "disabled" : ""}>
              ${enabled ? "Revoke access" : "Grant access"}
            </button>
          </div>
        </div>`;
    }).join("") : '<div class="empty-state">No customer accounts are listed yet.</div>');
  }

  async function handleSession(session) {
    if (handlingSession) return;
    handlingSession = true;
    try {
      currentUser = session?.user || null;
      if (!currentUser) {
        currentProfile = null;
        currentAccount = null;
        withdrawalAccessEnabled = false;
        $("withdraw-form").classList.add("hidden");
        ledgerCache = [];
        $("session-label").textContent = "Secure account portal";
        showApp(false);
        return;
      }
      $("session-label").textContent = currentUser.email || "Signed in";
      if (currentUser.app_metadata?.must_change_password === true) {
        showApp(true);
        $("app-view").classList.add("force-password-only");
        $("force-password-change-panel").classList.remove("hidden");
        return;
      }
      $("app-view").classList.remove("force-password-only");
      $("force-password-change-panel").classList.add("hidden");
      if (recoveryMode) {
        showApp(false);
        $("password-reset-panel").classList.remove("hidden");
        $("login-form").classList.add("hidden");
        $("forgot-password-button").classList.add("hidden");
        say("auth-message", "");
        return;
      }
      showApp(true);
      await refreshAccount();
    } finally {
      handlingSession = false;
    }
  }

  $("login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("login-button");
    button.disabled = true;
    say("auth-message", "Signing in securely…");
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: $("email").value.trim(),
        password: $("password").value
      });
      if (error) {
        say("auth-message", error.message, true);
        return;
      }
      say("auth-message", "");
      await handleSession(data.session);
    } catch (error) {
      say("auth-message", error.message || "Sign-in failed. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("forgot-password-button").addEventListener("click", async () => {
    const email = $("email").value.trim();
    if (!email || !email.includes("@")) {
      say("auth-message", "Enter your account email address first.", true);
      $("email").focus();
      return;
    }
    const button = $("forgot-password-button");
    button.disabled = true;
    say("auth-message", "Sending password-reset email…");
    try {
      const redirectTo = window.location.origin + window.location.pathname;
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) {
        say("auth-message", error.message, true);
        return;
      }
      say("auth-message", "If an account exists for that email, a password-reset link has been sent. Check your inbox and spam folder.");
    } catch (error) {
      say("auth-message", error.message || "Could not send the password-reset email.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("password-reset-form").addEventListener("submit", async event => {
    event.preventDefault();
    const password = $("new-account-password").value;
    const confirmation = $("confirm-account-password").value;
    if (password.length < 12) {
      say("password-reset-message", "Use a password with at least 12 characters.", true);
      return;
    }
    if (password !== confirmation) {
      say("password-reset-message", "The passwords do not match.", true);
      return;
    }
    const button = $("save-new-password-button");
    button.disabled = true;
    say("password-reset-message", "Updating your password…");
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) {
        say("password-reset-message", error.message, true);
        return;
      }
      await client.auth.signOut();
      recoveryMode = false;
      $("password-reset-panel").classList.add("hidden");
      $("login-form").classList.remove("hidden");
      $("forgot-password-button").classList.remove("hidden");
      $("password-reset-form").reset();
      say("auth-message", "Your password has been changed. You can now sign in with your new password.");
      await handleSession(null);
    } catch (error) {
      say("password-reset-message", error.message || "Could not update the password.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("logout").addEventListener("click", async () => {
    const { error } = await client.auth.signOut();
    if (error) say("global-message", error.message, true);
    else await handleSession(null);
  });

  $("deposit-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentAccount) {
      say("deposit-message", "An active account is required before submitting a deposit request.", true);
      return;
    }
    const amount = Number($("deposit-amount").value);
    const currency = $("deposit-currency").value;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      say("deposit-message", "Enter a valid amount up to 1,000,000.", true);
      return;
    }
    if (currency !== currentAccount.currency) {
      say("deposit-message", `Your account uses ${currentAccount.currency}. Select the matching currency.`, true);
      return;
    }
    const button = $("deposit-button");
    button.disabled = true;
    say("deposit-message", "Processing deposit request…");
    try {
      const depositDescription = $("deposit-note").value.trim() || "Customer deposit";
      const { data, error } = await client.rpc("customer_simulated_deposit", {
        p_account_id: currentAccount.id,
        p_amount: amount,
        p_currency: currency,
        p_description: depositDescription
      });
      if (error) {
        say("deposit-message", error.message, true);
        return;
      }
      if (!data?.success) {
        say("deposit-message", data?.message || "Deposit could not be recorded.", true);
        return;
      }
      await refreshAccount();
      say("deposit-message", "Deposit record saved successfully.");
      $("deposit-form").reset();
      showReceipt({
        id: data.ledger_entry_id,
        type: "Deposit",
        amount,
        currency,
        reference: data.reference || makeReference("GPB-DEP", data.ledger_entry_id),
        balance: data.balance,
        createdAt: data.created_at,
        description: depositDescription,
        accountRef: currentAccount.account_ref
      });
    } catch (error) {
      say("deposit-message", error.message || "Could not record deposit.", true);
    } finally {
      button.disabled = false;
    }
  });

  function updateWithdrawalMethod() {
    const method = $("withdraw-method").value;
    const bankFields = $("withdraw-bank-fields");
    const mobileFields = $("withdraw-mobile-fields");
    bankFields.classList.toggle("hidden", method !== "bank");
    mobileFields.classList.toggle("hidden", method !== "mobile");
    ["withdraw-bank-name", "withdraw-bank", "withdraw-bank-account"].forEach(id => {
      $(id).required = method === "bank";
    });
    ["withdraw-mobile-name", "withdraw-mobile-number"].forEach(id => {
      $(id).required = method === "mobile";
    });
  }

  $("withdraw-method").addEventListener("change", updateWithdrawalMethod);
  $("withdraw-form").classList.add("hidden");
  setWithdrawalAccess(false, "Withdrawal access is not enabled for this account. Please contact customer support.");
  updateWithdrawalMethod();

  $("withdraw-form").addEventListener("submit", event => {
    event.preventDefault();
    if (!currentAccount || withdrawalAccessEnabled !== true) {
      setWithdrawalAccess(false, "Withdrawal access is not enabled for this account. Please contact customer support.");
      return;
    }

    const amount = Number($("withdraw-amount").value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      say("withdraw-message", "Enter a valid withdrawal amount.", true);
      $("withdraw-amount").focus();
      return;
    }

    // Estimate only. No fee is collected, no withdrawal is processed,
    // and no account balance or ledger entry is changed.
    const withdrawalAccountBalance = calculateBalance(ledgerCache);
    const withdrawalFee = Math.max(0, withdrawalAccountBalance) * 0.05;
    const feeLabel = money(withdrawalFee, currentAccount.currency);

    $("withdraw-message").innerHTML =
      '<strong>Withdrawal Not Activated</strong>' +
      '<p>Your withdrawal request cannot currently be processed. Please contact the bank for more information.</p>' +
      `<p><strong>Withdrawal Fee: ${escapeHtml(feeLabel)}</strong></p>` +
      '<p>Thank you.</p>' +
      '<p><strong>Customer Support</strong><br>' +
      '<a href="mailto:privatebankglobal@gmail.com">privatebankglobal@gmail.com</a></p>' +
      '<p><small>This is an estimate only, calculated at 5% of your account balance. No fee has been charged or deducted from your account.</small></p>' +
      '<p>Withdrawal services remain subject to bank authorization and processing.</p>';
    $("withdraw-message").classList.remove("error");
    $("withdraw-form").reset();
    updateWithdrawalMethod();
  });

  $("transfer-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentAccount) {
      say("transfer-message", "No account is assigned to this login.", true);
      return;
    }
    const amount = Number($("transfer-amount").value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      say("transfer-message", "Enter a valid amount.", true);
      return;
    }
    if ($("currency").value !== currentAccount.currency) {
      say("transfer-message", `Your account uses ${currentAccount.currency}. Select the matching currency.`, true);
      return;
    }
    const payload = {
      account_id: currentAccount.id,
      beneficiary_name: $("beneficiary").value.trim(),
      beneficiary_reference: $("beneficiary-ref").value.trim(),
      amount,
      currency: $("currency").value,
      note: $("transfer-note").value.trim()
    };
    const button = event.submitter;
    if (button) button.disabled = true;
    say("transfer-message", "Submitting request…");
    try {
      const { error } = await client.from("transfer_requests").insert(payload);
      if (error) {
        say("transfer-message", error.message, true);
        return;
      }
      say("transfer-message", "Transfer request received and saved for review. No funds have been transferred.");
      $("transfer-form").reset();
      await refreshAccount();
    } finally {
      if (button) button.disabled = false;
    }
  });

  $("customer-list").addEventListener("click", async event => {
    const button = event.target.closest("[data-withdrawal-account]");
    if (!button) return;
    if (currentProfile?.role !== "admin") {
      say("global-message", "Administrator access is required to change withdrawal permissions.", true);
      return;
    }

    const accountId = button.dataset.withdrawalAccount;
    const nextEnabled = button.dataset.withdrawalEnabled !== "true";
    button.disabled = true;
    try {
      const { data, error } = await client.rpc("admin_set_withdrawal_access", {
        p_account_id: accountId,
        p_enabled: nextEnabled
      });
      if (error) {
        say("global-message", error.message || "Could not update withdrawal access.", true);
        return;
      }
      if (!data?.success) {
        say("global-message", data?.message || "Could not update withdrawal access.", true);
        return;
      }
      say("global-message", nextEnabled
        ? "Withdrawal access granted for the selected account."
        : "Withdrawal access revoked for the selected account.");
      await loadAdmin();
      if (currentAccount?.id === accountId) await refreshWithdrawalAccess();
    } catch (error) {
      say("global-message", error.message || "Could not update withdrawal access.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("create-customer-form").addEventListener("submit", async event => {
    event.preventDefault();
    say("create-message", "Creating customer access…");
    const button = event.submitter;
    if (button) button.disabled = true;
    try {
      const { error } = await client.functions.invoke("admin-create-customer", {
        body: {
          email: $("new-email").value.trim(),
          password: $("new-password").value,
          full_name: $("new-name").value.trim()
        }
      });
      if (error) {
        say("create-message", error.message, true);
        return;
      }
      say("create-message", "Customer account created. Arrange a secure password change.");
      $("create-customer-form").reset();
      await loadAdmin();
    } finally {
      if (button) button.disabled = false;
    }
  });

  $("admin-reset-password-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (currentProfile?.role !== "admin") {
      say("admin-reset-message", "Administrator access is required.", true);
      return;
    }
    const email = $("reset-customer-email").value.trim().toLowerCase();
    const newPassword = $("reset-customer-password").value;
    if (!email || !email.includes("@") || newPassword.length < 12) {
      say("admin-reset-message", "Enter a valid customer email and a temporary password of at least 12 characters.", true);
      return;
    }
    const button = event.submitter;
    if (button) button.disabled = true;
    say("admin-reset-message", "Verifying administrator access and resetting the password…");
    try {
      const { data, error } = await client.functions.invoke("admin-reset-customer-password", {
        body: { email, new_password: newPassword }
      });
      if (error) {
        say("admin-reset-message", error.message || "Password reset failed.", true);
        return;
      }
      if (!data?.success) {
        say("admin-reset-message", data?.error || "Password reset failed.", true);
        return;
      }
      $("admin-reset-password-form").reset();
      say("admin-reset-message", "Customer password reset successfully. Share the temporary password through a trusted private channel. The customer should change it immediately after signing in.");
    } catch (error) {
      say("admin-reset-message", error.message || "Password reset failed.", true);
    } finally {
      if (button) button.disabled = false;
    }
  });

  $("force-password-change-form").addEventListener("submit", async event => {
    event.preventDefault();
    const password = $("force-password-new").value;
    const confirmation = $("force-password-confirm").value;
    if (password.length < 12) {
      say("force-password-message", "Use a password with at least 12 characters.", true);
      return;
    }
    if (password !== confirmation) {
      say("force-password-message", "The passwords do not match.", true);
      return;
    }
    const button = event.submitter;
    if (button) button.disabled = true;
    say("force-password-message", "Updating your password securely…");
    try {
      const { data: completion, error: completionError } = await client.functions.invoke("customer-complete-password-change", {
        body: { new_password: password }
      });
      if (completionError || !completion?.success) {
        say("force-password-message", completionError?.message || completion?.error || "Your password was updated, but account setup could not be completed. Please contact support.", true);
        return;
      }
      $("force-password-change-form").reset();
      const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
      if (refreshError) {
        say("force-password-message", "Your password was updated. Please sign in again with your new password.", true);
        await client.auth.signOut();
        return;
      }
      $("app-view").classList.remove("force-password-only");
      $("force-password-change-panel").classList.add("hidden");
      await handleSession(refreshed.session);
    } catch (error) {
      say("force-password-message", error.message || "Could not complete the password change.", true);
    } finally {
      if (button) button.disabled = false;
    }
  });

  $("credit-form").addEventListener("submit", async event => {
    event.preventDefault();
    const amount = Number($("credit-amount").value);
    if (!Number.isFinite(amount) || amount <= 0) {
      say("credit-message", "Enter a valid amount.", true);
      return;
    }
    const button = event.submitter;
    if (button) button.disabled = true;
    say("credit-message", "Recording administrator entry…");
    try {
      const { data, error } = await client.rpc("admin_add_simulated_credit", {
        p_account_id: $("credit-account").value,
        p_amount: amount,
        p_currency: $("credit-currency").value,
        p_description: $("credit-note").value.trim()
      });
      if (error) {
        say("credit-message", error.message, true);
        return;
      }
      if (!data?.success) {
        say("credit-message", data?.message || "The entry could not be recorded.", true);
        return;
      }
      const description = $("credit-note").value.trim();
      const currency = $("credit-currency").value;
      const accountId = $("credit-account").value;
      $("credit-form").reset();
      await refreshAccount();
      say("credit-message", "Administrator entry recorded successfully.");
      const { data: targetAccount } = await client.from("accounts")
        .select("id,account_ref,currency").eq("id", accountId).maybeSingle();
      const { data: targetLedger } = await client.from("ledger_entries")
        .select("direction,amount").eq("account_id", accountId);
      const targetBalance = calculateBalance(targetLedger || []);
      showReceipt({
        id: data.ledger_entry_id,
        type: "Administrator credit",
        amount,
        currency,
        reference: makeReference("GPB-CR", data.ledger_entry_id),
        createdAt: new Date().toISOString(),
        description: description || "Administrator account entry",
        accountRef: targetAccount?.account_ref || "—",
        balance: targetBalance
      });
    } finally {
      if (button) button.disabled = false;
    }
  });

  $("ledger-list").addEventListener("click", event => {
    const button = event.target.closest("[data-receipt-index]");
    if (!button) return;
    const entry = ledgerCache[Number(button.dataset.receiptIndex)];
    if (!entry) return;
    showReceipt({
      id: entry.id,
      type: displayTransactionType(entry.entry_type),
      amount: entry.amount,
      currency: entry.currency,
      reference: makeReference("GPB-TXN", entry.id),
      createdAt: entry.created_at,
      description: entry.description
    });
  });

  $("download-statement").addEventListener("click", () => {
    if (!currentAccount) {
      say("global-message", "There is no account statement to download.", true);
      return;
    }
    const rows = [["Date and time", "Reference", "Type", "Description", "Direction", "Amount", "Currency"]];
    ledgerCache.forEach(entry => rows.push([
      formatDate(entry.created_at),
      makeReference("GPB-TXN", entry.id),
      displayTransactionType(entry.entry_type),
      entry.description || "",
      entry.direction || "",
      Number(entry.amount || 0).toFixed(2),
      entry.currency || currentAccount.currency
    ]));
    const csv = rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `GPB-statement-${currentAccount.account_ref}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });

  document.querySelectorAll("[data-scroll]").forEach(button => {
    button.addEventListener("click", () => {
      $(button.dataset.scroll)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  $("print-receipt").addEventListener("click", () => window.print());
  $("close-receipt").addEventListener("click", closeReceipt);

  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveryMode = true;
      $("password-reset-panel").classList.remove("hidden");
      $("login-form").classList.add("hidden");
      $("forgot-password-button").classList.add("hidden");
    }
    setTimeout(() => handleSession(session), 0);
  });

  client.auth.getSession().then(({ data, error }) => {
    if (error) say("auth-message", error.message, true);
    else handleSession(data.session);
  }).catch(error => say("auth-message", error.message || "Could not restore session.", true));
})();
