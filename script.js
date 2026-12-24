(() => {
  "use strict";

  const STORAGE_KEY = "pulsespend_suite_v2";
  const SCHEMA_VERSION = 2;
  const CURRENCIES = {
    INR: { locale: "en-IN" }, USD: { locale: "en-US" },
    EUR: { locale: "de-DE" }, GBP: { locale: "en-GB" }, JPY: { locale: "ja-JP" }
  };
  const CATEGORIES = {
    Food: { icon: "🍔", color: "#f97316" }, Travel: { icon: "✈️", color: "#38bdf8" },
    Bills: { icon: "⚡", color: "#eab308" }, Shopping: { icon: "🛍️", color: "#ec4899" },
    Salary: { icon: "💼", color: "#10b981" }, Freelance: { icon: "💻", color: "#8b5cf6" },
    Entertainment: { icon: "🎬", color: "#f43f5e" }, Transfer: { icon: "🔁", color: "#38bdf8" },
    Other: { icon: "📦", color: "#94a3b8" }
  };
  const BUDGET_CATS = ["Food", "Travel", "Bills", "Shopping", "Entertainment", "Other"];
  const DEFAULT_ACCOUNTS = () => [
    { id: "acc_upi", name: "UPI / Bank", icon: "🏦", openingBalance: 0 },
    { id: "acc_cash", name: "Cash", icon: "💵", openingBalance: 0 },
    { id: "acc_card", name: "Credit Card", icon: "💳", openingBalance: 0 },
    { id: "acc_savings", name: "Savings", icon: "🏛️", openingBalance: 0 }
  ];
  const MOBILE_Q = window.matchMedia("(max-width: 639px)");
  const FOCUSABLE = 'button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled])';

  const state = {
    activeView: "overview",
    accounts: DEFAULT_ACCOUNTS(),
    transactions: [],
    monthlyBudget: 0,
    categoryBudgets: {},
    bills: [],
    udhaar: [],
    currency: "INR",
    privacyMode: false,
    filters: { search: "", type: "all", account: "all", category: "all", month: "all", sort: "date-desc" },
    charts: { category: null, overview: null },
    activeModal: null,
    lastFocus: null,
    pendingConfirm: null
  };

  const $ = (id) => document.getElementById(id);
  const round = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const uid = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const curMonth = () => todayStr().slice(0, 7);
  const activeMonth = () => (state.filters.month !== "all" ? state.filters.month : curMonth());
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const getAcc = (id) => state.accounts.find((a) => a.id === id) || state.accounts[0];
  const debounce = (fn, ms = 180) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  function fmt(amount, compact = false) {
    const cfg = CURRENCIES[state.currency] || CURRENCIES.INR;
    const zero = state.currency === "JPY";
    const opts = { style: "currency", currency: state.currency, minimumFractionDigits: compact || zero ? 0 : 2, maximumFractionDigits: compact ? 1 : zero ? 0 : 2 };
    if (compact) opts.notation = "compact";
    return new Intl.NumberFormat(cfg.locale, opts).format(amount);
  }

  function fmtDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return s || "";
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
  }

  function fmtMonth(k) {
    if (!/^\d{4}-\d{2}$/.test(k || "")) return k;
    const [y, m] = k.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
  }

  function toast(msg, type = "info") {
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    $("toastContainer").appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        schemaVersion: SCHEMA_VERSION, accounts: state.accounts, transactions: state.transactions,
        monthlyBudget: state.monthlyBudget, categoryBudgets: state.categoryBudgets,
        bills: state.bills, udhaar: state.udhaar, currency: state.currency, privacyMode: state.privacyMode
      }));
    } catch { toast("Storage full. Please export a JSON backup.", "error"); }
  }

  function applyData(d) {
    state.accounts = Array.isArray(d.accounts) && d.accounts.length ? d.accounts.map((a) => ({
      id: String(a.id), name: String(a.name).slice(0, 40), icon: String(a.icon || "🏦"), openingBalance: round(a.openingBalance || 0)
    })) : DEFAULT_ACCOUNTS();
    const ids = new Set(state.accounts.map((a) => a.id));
    const fb = state.accounts[0].id;

    state.transactions = Array.isArray(d.transactions) ? d.transactions.filter((t) => t && Number(t.amount) > 0).map((t) => ({
      id: String(t.id || uid("tx")), type: ["income", "expense", "transfer"].includes(t.type) ? t.type : "expense",
      description: String(t.description || "Entry").slice(0, 80), amount: round(t.amount),
      date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayStr(),
      category: t.type === "transfer" ? "Transfer" : (CATEGORIES[t.category] ? t.category : "Other"),
      accountId: ids.has(t.accountId) ? t.accountId : fb,
      toAccountId: t.type === "transfer" && ids.has(t.toAccountId) ? t.toAccountId : null,
      note: String(t.note || "").slice(0, 200), createdAt: Number(t.createdAt) || Date.now()
    })) : [];

    state.monthlyBudget = Number(d.monthlyBudget) > 0 ? round(d.monthlyBudget) : 0;
    state.categoryBudgets = {};
    if (d.categoryBudgets && typeof d.categoryBudgets === "object") {
      BUDGET_CATS.forEach((c) => { const v = Number(d.categoryBudgets[c]); if (v > 0) state.categoryBudgets[c] = round(v); });
    }
    state.bills = Array.isArray(d.bills) ? d.bills.filter((b) => b && b.title && Number(b.amount) > 0).map((b) => ({
      id: String(b.id || uid("bill")), title: String(b.title).slice(0, 60), amount: round(b.amount),
      category: CATEGORIES[b.category] ? b.category : "Bills", accountId: ids.has(b.accountId) ? b.accountId : fb,
      frequency: ["monthly", "weekly", "yearly"].includes(b.frequency) ? b.frequency : "monthly",
      dueDay: Math.min(31, Math.max(1, parseInt(b.dueDay, 10) || 1)), lastPaidCycle: b.lastPaidCycle || null
    })) : [];
    state.udhaar = Array.isArray(d.udhaar) ? d.udhaar.filter((u) => u && u.person && Number(u.originalAmount) > 0).map((u) => {
      const orig = round(u.originalAmount);
      const rem = typeof u.remainingAmount === "number" ? round(Math.max(0, Math.min(orig, u.remainingAmount))) : orig;
      return {
        id: String(u.id || uid("ud")), person: String(u.person).slice(0, 60), type: u.type === "pay" ? "pay" : "receive",
        originalAmount: orig, remainingAmount: u.settled ? 0 : rem, settled: Boolean(u.settled) || rem <= 0,
        accountId: ids.has(u.accountId) ? u.accountId : fb, date: /^\d{4}-\d{2}-\d{2}$/.test(u.date) ? u.date : todayStr(),
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(u.dueDate || "") ? u.dueDate : "", note: String(u.note || "").slice(0, 180)
      };
    }) : [];
    state.currency = CURRENCIES[d.currency] ? d.currency : "INR";
    state.privacyMode = Boolean(d.privacyMode);
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) applyData(JSON.parse(raw));
    } catch { toast("Could not read saved data.", "error"); }
    $("currencySelect").value = state.currency;
    syncPrivacyUI();
  }

  function syncPrivacyUI() {
    document.body.classList.toggle("privacy-mode", state.privacyMode);
    $("privacyToggleBtn").setAttribute("aria-pressed", String(state.privacyMode));
    $("privacyIcon").textContent = state.privacyMode ? "🙈" : "👁️";
    $("privacyBtnLabel").textContent = state.privacyMode ? "Hidden" : "Privacy";
  }

  function updateEnvStatus() {
    const off = !navigator.onLine, noChart = typeof Chart === "undefined";
    $("statusBanner").classList.toggle("hidden", !off && !noChart);
    if (off) $("statusBannerText").textContent = "Offline mode — all tracking and local storage work normally.";
    else if (noChart) $("statusBannerText").textContent = "Chart.js CDN unavailable — core tracking works normally.";
  }

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll(".nav-tab").forEach((t) => {
      const on = t.dataset.view === view;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", String(on));
    });
    ["overview", "transactions", "accounts", "bills"].forEach((v) => {
      const p = $(`panel-${v}`);
      p.classList.toggle("is-active", v === view);
      p.hidden = v !== view;
    });
    if (view === "overview") requestAnimationFrame(renderCharts);
  }

  function computeBalances() {
    const map = {};
    state.accounts.forEach((a) => { map[a.id] = round(a.openingBalance); });
    state.transactions.forEach((t) => {
      if (t.type === "income" && map[t.accountId] !== undefined) map[t.accountId] = round(map[t.accountId] + t.amount);
      else if (t.type === "expense" && map[t.accountId] !== undefined) map[t.accountId] = round(map[t.accountId] - t.amount);
      else if (t.type === "transfer") {
        if (map[t.accountId] !== undefined) map[t.accountId] = round(map[t.accountId] - t.amount);
        if (t.toAccountId && map[t.toAccountId] !== undefined) map[t.toAccountId] = round(map[t.toAccountId] + t.amount);
      }
    });
    return map;
  }

  function getBillStatus(bill) {
    const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let cycle = "", due = today;
    if (bill.frequency === "weekly") {
      const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
      d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
      const wk = Math.ceil(((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
      cycle = `${d.getUTCFullYear()}-W${String(wk).padStart(2, "0")}`;
      const diff = (((bill.dueDay - 1) % 7) + 1) - (today.getDay() || 7);
      due = new Date(today); due.setDate(today.getDate() + diff);
    } else {
      cycle = bill.frequency === "yearly" ? String(today.getFullYear()) : curMonth();
      const maxD = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
      due = new Date(today.getFullYear(), today.getMonth(), Math.min(bill.dueDay, maxD));
    }
    const dueLbl = due.toLocaleDateString("en-US", { day: "2-digit", month: "short" });
    if (bill.lastPaidCycle === cycle) return { cycle, status: "paid", label: "Paid This Cycle", cls: "badge-paid", dueLbl, alert: false };
    const days = Math.round((due - today) / 86400000);
    if (days < 0) return { cycle, status: "overdue", label: `Overdue (${Math.abs(days)}d)`, cls: "badge-overdue", dueLbl, alert: true };
    if (days <= 3) return { cycle, status: "due-soon", label: days === 0 ? "Due Today" : `Due in ${days}d`, cls: "badge-due-soon", dueLbl, alert: true };
    return { cycle, status: "upcoming", label: `Upcoming (${dueLbl})`, cls: "badge-upcoming", dueLbl, alert: false };
  }

  function populateSelects() {
    ["txAccount", "txToAccount", "billAccount", "udhaarAccount", "settleAccount"].forEach((id) => {
      const el = $(id), prev = el.value;
      el.innerHTML = state.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.icon)} ${esc(a.name)}</option>`).join("");
      if (prev && state.accounts.some((a) => a.id === prev)) el.value = prev;
    });
    const fa = $("filterAccount"), prevA = state.filters.account;
    fa.innerHTML = `<option value="all">All Accounts</option>` + state.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.icon)} ${esc(a.name)}</option>`).join("");
    fa.value = state.accounts.some((a) => a.id === prevA) ? prevA : "all";

    const months = new Set([curMonth()]);
    state.transactions.forEach((t) => { if (t.date?.length >= 7) months.add(t.date.slice(0, 7)); });
    const fm = $("filterMonth"), prevM = state.filters.month;
    fm.innerHTML = `<option value="all">All Months</option>` + [...months].sort((a, b) => b.localeCompare(a)).map((m) => `<option value="${m}">${fmtMonth(m)}</option>`).join("");
    fm.value = months.has(prevM) ? prevM : "all";
  }

  function buildTxLi(tx, compact = false) {
    const cat = CATEGORIES[tx.category] || CATEGORIES.Other;
    const from = getAcc(tx.accountId), to = tx.toAccountId ? getAcc(tx.toAccountId) : null;
    const accText = tx.type === "transfer" && to ? `${from.icon} ${from.name} → ${to.icon} ${to.name}` : `${from.icon} ${from.name}`;
    const sign = tx.type === "income" ? "+" : tx.type === "expense" ? "-" : "⇄ ";
    const li = document.createElement("li");
    li.className = "record-item";
    li.innerHTML = `
      <div class="tx-left">
        <div class="tx-icon">${cat.icon}</div>
        <div class="tx-info">
          <div class="tx-title-row">
            <span class="tx-desc">${esc(tx.description)}</span>
            <span class="badge badge-upcoming">${esc(tx.category)}</span>
            <span class="badge badge-account">${esc(accText)}</span>
          </div>
          <div class="tx-meta"><span>${fmtDate(tx.date)}</span>${tx.note ? `<span>• ${esc(tx.note)}</span>` : ""}</div>
        </div>
      </div>
      <div class="tx-right">
        <span class="tx-amount ${tx.type} sensitive-value">${sign}${fmt(tx.amount)}</span>
        ${compact ? "" : `<div class="tx-actions">
          <button type="button" class="icon-btn" data-act="edit-tx" data-id="${esc(tx.id)}" title="Edit">✏️</button>
          <button type="button" class="icon-btn delete-btn" data-act="del-tx" data-id="${esc(tx.id)}" title="Delete">🗑️</button>
        </div>`}
      </div>`;
    return li;
  }

  function renderAll() {
    populateSelects();
    const balances = computeBalances();
    const netBal = Object.values(balances).reduce((a, b) => a + b, 0);
    let inc = 0, exp = 0, incC = 0, expC = 0;
    state.transactions.forEach((t) => {
      if (t.type === "income") { inc += t.amount; incC++; }
      else if (t.type === "expense") { exp += t.amount; expC++; }
    });

    $("totalBalance").textContent = fmt(netBal);
    $("totalIncome").textContent = fmt(inc);
    $("totalExpense").textContent = fmt(exp);
    $("incomeCount").textContent = `${incC} income entries`;
    $("expenseCount").textContent = `${expC} expense entries`;
    $("balanceMeta").textContent = inc > 0
      ? `Across ${state.accounts.length} accounts • Savings rate: ${Math.round(((inc - exp) / inc) * 100)}%`
      : `Across ${state.accounts.length} active accounts`;

    // Overall Budget
    const mKey = activeMonth();
    $("budgetMonthBadge").textContent = fmtMonth(mKey);
    const mSpent = state.transactions.filter((t) => t.type === "expense" && t.date.slice(0, 7) === mKey).reduce((s, t) => s + t.amount, 0);
    $("budgetSpent").textContent = fmt(mSpent);
    $("budgetLimit").textContent = state.monthlyBudget > 0 ? fmt(state.monthlyBudget) : "Not set";
    const bar = $("budgetProgressBar"), remEl = $("budgetRemaining");
    bar.classList.remove("status-safe", "status-warning", "status-danger");
    remEl.classList.remove("over-budget");
    if (state.monthlyBudget <= 0) {
      bar.style.width = "0%"; bar.classList.add("status-safe"); $("budgetPercent").textContent = "0%";
      remEl.textContent = "Set a monthly spending limit to monitor your pace.";
    } else {
      const pct = (mSpent / state.monthlyBudget) * 100, rem = state.monthlyBudget - mSpent;
      bar.style.width = `${Math.min(pct, 100)}%`;
      bar.classList.add(pct > 90 ? "status-danger" : pct >= 70 ? "status-warning" : "status-safe");
      $("budgetPercent").textContent = `${Math.round(pct)}%`;
      if (rem >= 0) remEl.innerHTML = `<span class="sensitive-value">${esc(fmt(rem))}</span> remaining for ${fmtMonth(mKey)}.`;
      else { remEl.classList.add("over-budget"); remEl.innerHTML = `Over budget by <span class="sensitive-value">${esc(fmt(Math.abs(rem)))}</span>!`; }
    }

    // Recent Transactions
    const recent = [...state.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 5);
    $("recentTransactionList").innerHTML = "";
    $("overviewDemoBtn").classList.toggle("hidden", state.transactions.length > 0);
    $("recentEmptyState").classList.toggle("hidden", recent.length > 0);
    recent.forEach((t) => $("recentTransactionList").appendChild(buildTxLi(t, true)));

    renderTxList();
    renderAccounts(balances);
    renderCatBudgets(mKey);
    renderBills();
    renderUdhaar();
    renderCharts();
  }

  function renderTxList() {
    const q = state.filters.search.trim().toLowerCase();
    const list = state.transactions.filter((t) => {
      if (state.filters.type !== "all" && t.type !== state.filters.type) return false;
      if (state.filters.account !== "all" && t.accountId !== state.filters.account && t.toAccountId !== state.filters.account) return false;
      if (state.filters.category !== "all" && t.category !== state.filters.category) return false;
      if (state.filters.month !== "all" && t.date.slice(0, 7) !== state.filters.month) return false;
      if (q) {
        const hay = `${t.description} ${t.note} ${t.category} ${getAcc(t.accountId).name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      if (state.filters.sort === "date-asc") return a.date.localeCompare(b.date);
      if (state.filters.sort === "amount-desc") return b.amount - a.amount;
      if (state.filters.sort === "amount-asc") return a.amount - b.amount;
      return b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
    });

    const fCount = [state.filters.type !== "all", state.filters.account !== "all", state.filters.category !== "all", state.filters.month !== "all", state.filters.sort !== "date-desc"].filter(Boolean).length;
    $("activeFilterBadge").textContent = String(fCount);
    $("activeFilterBadge").classList.toggle("hidden", fCount === 0);
    const anyF = fCount > 0 || q !== "";
    $("clearFiltersBtn").classList.toggle("hidden", !anyF);
    $("transactionCount").textContent = `Showing ${list.length} of ${state.transactions.length} entries`;

    const ul = $("transactionList");
    ul.innerHTML = "";
    $("emptyState").classList.toggle("hidden", list.length > 0);
    if (list.length === 0) {
      $("emptyStateTitle").textContent = state.transactions.length && anyF ? "No matching transactions" : "No transactions yet";
      $("loadDemoBtn").classList.toggle("hidden", state.transactions.length > 0);
      return;
    }
    list.forEach((t) => ul.appendChild(buildTxLi(t)));
  }

  function renderAccounts(balances) {
    $("accountsGrid").innerHTML = state.accounts.map((a) => {
      const bal = balances[a.id] || 0;
      return `<article class="account-card">
        <div class="section-header-bar" style="margin-bottom:0">
          <strong>${esc(a.icon)} ${esc(a.name)}</strong>
          <div class="tx-actions">
            <button type="button" class="icon-btn" data-act="edit-acc" data-id="${esc(a.id)}" title="Edit">✏️</button>
            ${state.accounts.length > 1 ? `<button type="button" class="icon-btn delete-btn" data-act="del-acc" data-id="${esc(a.id)}" title="Delete">🗑️</button>` : ""}
          </div>
        </div>
        <p class="account-balance ${bal < 0 ? "negative" : ""} sensitive-value">${esc(fmt(bal))}</p>
        <span class="section-subtitle">Opening: <span class="sensitive-value">${esc(fmt(a.openingBalance))}</span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="filter-acc" data-id="${esc(a.id)}">View Entries</button>
      </article>`;
    }).join("");
  }

  function renderCatBudgets(mKey) {
    $("catBudgetMonthBadge").textContent = fmtMonth(mKey);
    const spentMap = {};
    state.transactions.filter((t) => t.type === "expense" && t.date.slice(0, 7) === mKey).forEach((t) => {
      spentMap[t.category] = (spentMap[t.category] || 0) + t.amount;
    });
    $("categoryBudgetsGrid").innerHTML = BUDGET_CATS.map((c) => {
      const cap = state.categoryBudgets[c] || 0, sp = round(spentMap[c] || 0);
      const pct = cap > 0 ? (sp / cap) * 100 : 0, rem = cap - sp;
      const cls = pct > 90 ? "status-danger" : pct >= 70 ? "status-warning" : "status-safe";
      return `<article class="cat-budget-card">
        <div class="budget-stats"><strong>${CATEGORIES[c].icon} ${c}</strong><span>${cap > 0 ? `${Math.round(pct)}%` : "—"}</span></div>
        <div class="progress-track"><div class="progress-fill ${cls}" style="width:${cap > 0 ? Math.min(pct, 100) : 0}%"></div></div>
        <div class="budget-stats">
          <span>Spent: <strong class="sensitive-value">${esc(fmt(sp))}</strong></span>
          <span>Cap: <strong class="sensitive-value">${cap > 0 ? esc(fmt(cap)) : "None"}</strong></span>
        </div>
        <span class="section-subtitle ${cap > 0 && rem < 0 ? "over-budget" : ""}">
          ${cap > 0 ? (rem >= 0 ? `<span class="sensitive-value">${esc(fmt(rem))}</span> left` : `Over by <span class="sensitive-value">${esc(fmt(Math.abs(rem)))}</span>`) : "No monthly cap"}
        </span>
      </article>`;
    }).join("");
  }

  function renderBills() {
    $("billsSummaryPill").textContent = `${state.bills.length} Active`;
    $("billsEmptyState").classList.toggle("hidden", state.bills.length > 0);
    let alerts = 0;
    $("billsList").innerHTML = state.bills.map((b) => {
      const st = getBillStatus(b);
      if (st.alert) alerts++;
      const acc = getAcc(b.accountId);
      return `<li class="record-item">
        <div class="tx-left">
          <div class="tx-icon">${(CATEGORIES[b.category] || CATEGORIES.Bills).icon}</div>
          <div class="tx-info">
            <div class="tx-title-row">
              <span class="tx-desc">${esc(b.title)}</span>
              <span class="badge ${st.cls}">${esc(st.label)}</span>
              <span class="badge badge-account">${esc(acc.icon)} ${esc(acc.name)}</span>
            </div>
            <div class="tx-meta"><span>${b.frequency}</span><span>• Due Day ${b.dueDay} (${st.dueLbl})</span></div>
          </div>
        </div>
        <div class="tx-right">
          <span class="tx-amount expense sensitive-value">${esc(fmt(b.amount))}</span>
          <div class="tx-actions">
            ${st.status !== "paid" ? `<button type="button" class="btn btn-success btn-sm" data-act="pay-bill" data-id="${esc(b.id)}">Mark Paid</button>` : ""}
            <button type="button" class="icon-btn" data-act="edit-bill" data-id="${esc(b.id)}">✏️</button>
            <button type="button" class="icon-btn delete-btn" data-act="del-bill" data-id="${esc(b.id)}">🗑️</button>
          </div>
        </div>
      </li>`;
    }).join("");

    $("navBillsBadge").textContent = String(alerts);
    $("navBillsBadge").classList.toggle("hidden", alerts === 0);
    $("overviewBillsAlert").classList.toggle("hidden", alerts === 0);
    if (alerts > 0) $("overviewBillsAlertText").textContent = `${alerts} recurring bill${alerts > 1 ? "s need" : " needs"} attention.`;
  }

  function renderUdhaar() {
    let rec = 0, pay = 0;
    state.udhaar.forEach((u) => { if (!u.settled) { if (u.type === "receive") rec += u.remainingAmount; else pay += u.remainingAmount; } });
    const net = round(rec - pay);
    $("udhaarReceivable").textContent = fmt(rec);
    $("udhaarPayable").textContent = fmt(pay);
    $("udhaarNet").textContent = `${net >= 0 ? "+" : ""}${fmt(net)}`;
    $("udhaarNet").className = `mini-kpi-value sensitive-value ${net > 0 ? "value-income" : net < 0 ? "value-expense" : ""}`;
    $("udhaarEmptyState").classList.toggle("hidden", state.udhaar.length > 0);

    const sorted = [...state.udhaar].sort((a, b) => Number(a.settled) - Number(b.settled) || b.date.localeCompare(a.date));
    $("udhaarList").innerHTML = sorted.map((u) => {
      const acc = getAcc(u.accountId), isRec = u.type === "receive";
      return `<li class="record-item">
        <div class="tx-left">
          <div class="tx-icon">${isRec ? "🤝" : "💸"}</div>
          <div class="tx-info">
            <div class="tx-title-row">
              <span class="tx-desc">${esc(u.person)}</span>
              <span class="badge ${u.settled ? "badge-paid" : isRec ? "badge-upcoming" : "badge-overdue"}">${u.settled ? "Settled" : isRec ? "To Receive" : "To Pay"}</span>
              <span class="badge badge-account">${esc(acc.icon)} ${esc(acc.name)}</span>
            </div>
            <div class="tx-meta">
              <span>${fmtDate(u.date)}</span>
              ${u.dueDate ? `<span>• Due ${fmtDate(u.dueDate)}</span>` : ""}
              ${u.note ? `<span>• ${esc(u.note)}</span>` : ""}
            </div>
          </div>
        </div>
        <div class="tx-right">
          <span class="tx-amount ${isRec ? "income" : "expense"} sensitive-value">${esc(fmt(u.settled ? u.originalAmount : u.remainingAmount))}</span>
          <div class="tx-actions">
            ${!u.settled ? `<button type="button" class="btn btn-success btn-sm" data-act="settle-ud" data-id="${esc(u.id)}">Settle</button>` : ""}
            <button type="button" class="icon-btn" data-act="edit-ud" data-id="${esc(u.id)}">✏️</button>
            <button type="button" class="icon-btn delete-btn" data-act="del-ud" data-id="${esc(u.id)}">🗑️</button>
          </div>
        </div>
      </li>`;
    }).join("");
  }

  function renderCharts() {
    if (typeof Chart === "undefined") return;
    const mob = MOBILE_Q.matches;
    const mF = state.filters.month;

    // Donut
    const expScope = state.transactions.filter((t) => t.type === "expense" && (mF === "all" || t.date.slice(0, 7) === mF));
    const catTotals = {};
    expScope.forEach((t) => { catTotals[t.category] = (catTotals[t.category] || 0) + t.amount; });
    const cLabels = Object.keys(catTotals);
    if (state.charts.category) { state.charts.category.destroy(); state.charts.category = null; }
    $("categoryChartEmpty").classList.toggle("hidden", cLabels.length > 0);
    if (cLabels.length) {
      state.charts.category = new Chart($("categoryChart"), {
        type: "doughnut",
        data: { labels: cLabels, datasets: [{ data: Object.values(catTotals), backgroundColor: cLabels.map((c) => CATEGORIES[c]?.color || "#94a3b8"), borderColor: "#111827", borderWidth: 3 }] },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "64%",
          plugins: {
            legend: { position: mob ? "bottom" : "right", labels: { color: "#cbd5e1", usePointStyle: true } },
            tooltip: { callbacks: { label: (ctx) => state.privacyMode ? ` ${ctx.label}: ••••••` : ` ${ctx.label}: ${fmt(ctx.raw)}` } }
          }
        }
      });
    }

    // Bar
    const cashScope = state.transactions.filter((t) => t.type !== "transfer" && (mF === "all" || t.date.slice(0, 7) === mF));
    const mMap = {};
    cashScope.forEach((t) => {
      const k = t.date.slice(0, 7);
      if (!mMap[k]) mMap[k] = { inc: 0, exp: 0 };
      if (t.type === "income") mMap[k].inc += t.amount; else mMap[k].exp += t.amount;
    });
    const keys = Object.keys(mMap).sort().slice(-(mob ? 4 : 6));
    if (state.charts.overview) { state.charts.overview.destroy(); state.charts.overview = null; }
    $("overviewChartEmpty").classList.toggle("hidden", keys.length > 0);
    if (keys.length) {
      state.charts.overview = new Chart($("overviewChart"), {
        type: "bar",
        data: {
          labels: keys.map(fmtMonth),
          datasets: [
            { label: "Income", data: keys.map((k) => mMap[k].inc), backgroundColor: "rgba(16,185,129,.85)", borderRadius: 6 },
            { label: "Expense", data: keys.map((k) => mMap[k].exp), backgroundColor: "rgba(244,63,94,.85)", borderRadius: 6 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: {
            x: { grid: { display: false }, ticks: { color: "#cbd5e1" } },
            y: { beginAtZero: true, grid: { color: "rgba(148,163,184,.12)" }, ticks: { color: "#94a3b8", callback: (v) => state.privacyMode ? "••••" : fmt(v, mob) } }
          },
          plugins: {
            legend: { position: mob ? "bottom" : "top", labels: { color: "#cbd5e1", usePointStyle: true } },
            tooltip: { callbacks: { label: (ctx) => state.privacyMode ? ` ${ctx.dataset.label}: ••••••` : ` ${ctx.dataset.label}: ${fmt(ctx.raw)}` } }
          }
        }
      });
    }
  }

  // Modal Engine with Focus Trapping
  function openModal(id, focusEl) {
    const m = $(id);
    state.lastFocus = document.activeElement;
    state.activeModal = m;
    m.classList.add("open");
    m.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => (focusEl || m.querySelector(FOCUSABLE))?.focus());
  }

  function closeModal(m) {
    if (!m || !m.classList.contains("open")) return;
    m.classList.remove("open");
    m.setAttribute("aria-hidden", "true");
    if (!document.querySelector(".modal-backdrop.open")) {
      document.body.style.overflow = "";
      state.activeModal = null;
      state.lastFocus?.focus();
    }
  }

  function confirmDialog(title, msg, btnText, onYes) {
    $("confirmTitle").textContent = title;
    $("confirmMessage").textContent = msg;
    $("confirmActionBtn").textContent = btnText;
    state.pendingConfirm = onYes;
    openModal("confirmModal", $("confirmActionBtn"));
  }

  function syncTxFields() {
    const tr = $("typeTransfer").checked;
    $("txAccountLabel").textContent = tr ? "From Account *" : "Account / Mode *";
    $("txToAccountGroup").classList.toggle("hidden", !tr);
    $("txCategoryGroup").classList.toggle("hidden", tr);
  }

  function openTxModal(type = "expense", editId = null) {
    $("transactionForm").reset();
    $("formError").classList.add("hidden");
    if (editId) {
      const t = state.transactions.find((x) => x.id === editId);
      if (!t) return;
      $("transactionId").value = t.id; $("modalTitle").textContent = "Edit Entry";
      $("typeExpense").checked = t.type === "expense"; $("typeIncome").checked = t.type === "income"; $("typeTransfer").checked = t.type === "transfer";
      $("txDescription").value = t.description; $("txAmount").value = t.amount; $("txDate").value = t.date;
      $("txAccount").value = t.accountId; if (t.toAccountId) $("txToAccount").value = t.toAccountId;
      if (t.category !== "Transfer") $("txCategory").value = t.category;
      $("txNote").value = t.note || "";
    } else {
      $("transactionId").value = ""; $("modalTitle").textContent = type === "transfer" ? "Account Transfer" : "Add Entry";
      $("typeExpense").checked = type === "expense"; $("typeIncome").checked = type === "income"; $("typeTransfer").checked = type === "transfer";
      $("txDate").value = todayStr(); $("txAccount").value = state.accounts[0]?.id || "";
      if (state.accounts[1]) $("txToAccount").value = state.accounts[1].id;
    }
    syncTxFields();
    openModal("transactionModal", $("txDescription"));
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  function loadDemoData() {
    const ym = curMonth();
    state.accounts = [
      { id: "acc_upi", name: "UPI / Bank", icon: "🏦", openingBalance: 15000 },
      { id: "acc_cash", name: "Cash", icon: "💵", openingBalance: 3500 },
      { id: "acc_card", name: "Credit Card", icon: "💳", openingBalance: 0 },
      { id: "acc_savings", name: "Savings", icon: "🏛️", openingBalance: 40000 }
    ];
    state.transactions = [
      { id: uid("tx"), type: "income", description: "Monthly Salary", amount: 65000, date: `${ym}-01`, category: "Salary", accountId: "acc_upi", toAccountId: null, note: "Bank credit", createdAt: Date.now() - 5000 },
      { id: uid("tx"), type: "transfer", description: "Move to Savings", amount: 15000, date: `${ym}-02`, category: "Transfer", accountId: "acc_upi", toAccountId: "acc_savings", note: "Monthly saving", createdAt: Date.now() - 4000 },
      { id: uid("tx"), type: "expense", description: "Supermarket Groceries", amount: 4800, date: `${ym}-05`, category: "Food", accountId: "acc_upi", toAccountId: null, note: "Essentials", createdAt: Date.now() - 3000 },
      { id: uid("tx"), type: "expense", description: "Fuel & Commute", amount: 2200, date: `${ym}-08`, category: "Travel", accountId: "acc_cash", toAccountId: null, note: "", createdAt: Date.now() - 2000 },
      { id: uid("tx"), type: "expense", description: "Headphones", amount: 5499, date: `${ym}-12`, category: "Shopping", accountId: "acc_card", toAccountId: null, note: "Work setup", createdAt: Date.now() - 1000 }
    ];
    state.monthlyBudget = 25000;
    state.categoryBudgets = { Food: 6000, Travel: 3500, Bills: 5000, Shopping: 6000, Entertainment: 2500 };
    const d = new Date().getDate();
    state.bills = [
      { id: uid("bill"), title: "Fiber Broadband", amount: 999, category: "Bills", accountId: "acc_upi", frequency: "monthly", dueDay: Math.min(28, d + 1), lastPaidCycle: null },
      { id: uid("bill"), title: "House Rent", amount: 12000, category: "Bills", accountId: "acc_upi", frequency: "monthly", dueDay: Math.max(1, d - 2), lastPaidCycle: null }
    ];
    state.udhaar = [
      { id: uid("ud"), person: "Rahul", type: "receive", originalAmount: 2500, remainingAmount: 2500, settled: false, accountId: "acc_upi", date: todayStr(), dueDate: "", note: "Trip split" },
      { id: uid("ud"), person: "Amit", type: "pay", originalAmount: 1200, remainingAmount: 1200, settled: false, accountId: "acc_cash", date: todayStr(), dueDate: "", note: "Dinner bill" }
    ];
    saveState(); renderAll(); toast("Sample data loaded.", "success");
  }

  function bindEvents() {
    document.querySelectorAll(".nav-tab").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));
    $("goToBillsBtn").addEventListener("click", () => switchView("bills"));
    $("viewAllTxBtn").addEventListener("click", () => switchView("transactions"));
    $("overviewCatBudgetsBtn").addEventListener("click", () => switchView("accounts"));

    $("currencySelect").addEventListener("change", (e) => { state.currency = e.target.value; saveState(); renderAll(); });
    $("privacyToggleBtn").addEventListener("click", () => { state.privacyMode = !state.privacyMode; syncPrivacyUI(); saveState(); renderCharts(); });
    $("addTransactionBtn").addEventListener("click", () => openTxModal("expense"));
    $("mobileFabBtn").addEventListener("click", () => openTxModal("expense"));
    $("recentAddBtn").addEventListener("click", () => openTxModal("expense"));
    $("emptyAddBtn").addEventListener("click", () => openTxModal("expense"));
    $("quickTransferBtn").addEventListener("click", () => openTxModal("transfer"));
    ["overviewDemoBtn", "recentDemoBtn", "loadDemoBtn"].forEach((id) => $(id).addEventListener("click", loadDemoData));

    ["typeExpense", "typeIncome", "typeTransfer"].forEach((id) => $(id).addEventListener("change", syncTxFields));

    // Transaction Submit
    $("transactionForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("transactionId").value.trim();
      const type = $("typeTransfer").checked ? "transfer" : $("typeIncome").checked ? "income" : "expense";
      const description = $("txDescription").value.trim(), amount = parseFloat($("txAmount").value), date = $("txDate").value;
      const accountId = $("txAccount").value, toAccountId = type === "transfer" ? $("txToAccount").value : null;
      const category = type === "transfer" ? "Transfer" : $("txCategory").value, note = $("txNote").value.trim();
      const err = $("formError");
      if (!description || Number.isNaN(amount) || amount <= 0 || !date) { err.textContent = "Fill all required fields with a positive amount."; err.classList.remove("hidden"); return; }
      if (type === "transfer" && (!toAccountId || toAccountId === accountId)) { err.textContent = "Choose two different accounts for transfer."; err.classList.remove("hidden"); return; }

      if (id) {
        const i = state.transactions.findIndex((t) => t.id === id);
        if (i !== -1) state.transactions[i] = { ...state.transactions[i], type, description, amount: round(amount), date, accountId, toAccountId, category, note };
      } else {
        state.transactions.unshift({ id: uid("tx"), type, description, amount: round(amount), date, accountId, toAccountId, category, note, createdAt: Date.now() });
      }
      saveState(); renderAll(); closeModal($("transactionModal")); toast(id ? "Entry updated." : "Entry saved.", "success");
    });

    // Budgets
    $("editBudgetBtn").addEventListener("click", () => { $("budgetError").classList.add("hidden"); $("budgetInput").value = state.monthlyBudget || ""; openModal("budgetModal", $("budgetInput")); });
    $("budgetForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = parseFloat($("budgetInput").value || "0");
      if (Number.isNaN(v) || v < 0) { $("budgetError").textContent = "Enter a valid number."; $("budgetError").classList.remove("hidden"); return; }
      state.monthlyBudget = round(v); saveState(); renderAll(); closeModal($("budgetModal")); toast("Monthly budget saved.", "success");
    });

    $("editCategoryBudgetsBtn").addEventListener("click", () => {
      $("catBudgetError").classList.add("hidden");
      $("categoryBudgetInputs").innerHTML = BUDGET_CATS.map((c) => `
        <div class="form-group"><label for="cap_${c}">${CATEGORIES[c].icon} ${c}</label>
        <input type="number" id="cap_${c}" data-cat="${c}" class="input-control" placeholder="No limit" step="0.01" min="0" value="${state.categoryBudgets[c] || ""}"></div>`).join("");
      openModal("categoryBudgetsModal");
    });
    $("categoryBudgetsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const next = {};
      $("categoryBudgetInputs").querySelectorAll("input[data-cat]").forEach((inp) => {
        const v = parseFloat(inp.value);
        if (!Number.isNaN(v) && v > 0) next[inp.dataset.cat] = round(v);
      });
      state.categoryBudgets = next; saveState(); renderAll(); closeModal($("categoryBudgetsModal")); toast("Category caps updated.", "success");
    });

    // Accounts
    $("addAccountBtn").addEventListener("click", () => {
      $("accountForm").reset(); $("accountId").value = ""; $("accountModalTitle").textContent = "Add Account"; $("accountError").classList.add("hidden");
      openModal("accountModal", $("accountName"));
    });
    $("accountForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("accountId").value, name = $("accountName").value.trim(), icon = $("accountIcon").value, openingBalance = parseFloat($("accountOpeningBalance").value || "0");
      if (!name || Number.isNaN(openingBalance)) { $("accountError").textContent = "Enter valid account details."; $("accountError").classList.remove("hidden"); return; }
      if (id) { const i = state.accounts.findIndex((a) => a.id === id); if (i !== -1) state.accounts[i] = { ...state.accounts[i], name, icon, openingBalance: round(openingBalance) }; }
      else state.accounts.push({ id: uid("acc"), name, icon, openingBalance: round(openingBalance) });
      saveState(); renderAll(); closeModal($("accountModal")); toast("Account saved.", "success");
    });

    // Bills
    const openBill = (editId = null) => {
      $("billForm").reset(); $("billError").classList.add("hidden");
      if (editId) {
        const b = state.bills.find((x) => x.id === editId); if (!b) return;
        $("billId").value = b.id; $("billModalTitle").textContent = "Edit Bill"; $("billTitle").value = b.title; $("billAmount").value = b.amount;
        $("billDueDay").value = b.dueDay; $("billFrequency").value = b.frequency; $("billCategory").value = b.category; $("billAccount").value = b.accountId;
      } else {
        $("billId").value = ""; $("billModalTitle").textContent = "Add Recurring Bill"; $("billDueDay").value = new Date().getDate();
      }
      openModal("billModal", $("billTitle"));
    };
    $("addBillBtn").addEventListener("click", () => openBill());
    $("emptyAddBillBtn").addEventListener("click", () => openBill());
    $("billForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("billId").value, title = $("billTitle").value.trim(), amount = parseFloat($("billAmount").value), dueDay = parseInt($("billDueDay").value, 10);
      if (!title || Number.isNaN(amount) || amount <= 0 || Number.isNaN(dueDay) || dueDay < 1 || dueDay > 31) {
        $("billError").textContent = "Enter valid title, amount, and due day (1–31)."; $("billError").classList.remove("hidden"); return;
      }
      const data = { title, amount: round(amount), dueDay, frequency: $("billFrequency").value, category: $("billCategory").value, accountId: $("billAccount").value };
      if (id) { const i = state.bills.findIndex((b) => b.id === id); if (i !== -1) state.bills[i] = { ...state.bills[i], ...data }; }
      else state.bills.unshift({ id: uid("bill"), ...data, lastPaidCycle: null });
      saveState(); renderAll(); closeModal($("billModal")); toast("Recurring bill saved.", "success");
    });

    // Udhaar
    const openUdhaar = (editId = null) => {
      $("udhaarForm").reset(); $("udhaarError").classList.add("hidden");
      if (editId) {
        const u = state.udhaar.find((x) => x.id === editId); if (!u) return;
        $("udhaarId").value = u.id; $("udhaarModalTitle").textContent = "Edit Udhaar";
        $("udhaarReceive").checked = u.type === "receive"; $("udhaarPay").checked = u.type === "pay";
        $("udhaarPerson").value = u.person; $("udhaarAmount").value = u.originalAmount; $("udhaarDate").value = u.date;
        $("udhaarDueDate").value = u.dueDate || ""; $("udhaarAccount").value = u.accountId; $("udhaarNote").value = u.note || "";
      } else {
        $("udhaarId").value = ""; $("udhaarModalTitle").textContent = "Add Udhaar"; $("udhaarDate").value = todayStr();
      }
      openModal("udhaarModal", $("udhaarPerson"));
    };
    $("addUdhaarBtn").addEventListener("click", () => openUdhaar());
    $("emptyAddUdhaarBtn").addEventListener("click", () => openUdhaar());
    $("udhaarForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = $("udhaarId").value, person = $("udhaarPerson").value.trim(), amount = parseFloat($("udhaarAmount").value), date = $("udhaarDate").value;
      if (!person || Number.isNaN(amount) || amount <= 0 || !date) { $("udhaarError").textContent = "Enter valid person, amount, and date."; $("udhaarError").classList.remove("hidden"); return; }
      const type = $("udhaarPay").checked ? "pay" : "receive", accountId = $("udhaarAccount").value, dueDate = $("udhaarDueDate").value, note = $("udhaarNote").value.trim();
      if (id) {
        const i = state.udhaar.findIndex((u) => u.id === id);
        if (i !== -1) {
          const paid = round(state.udhaar[i].originalAmount - state.udhaar[i].remainingAmount);
          const rem = Math.max(0, round(amount - paid));
          state.udhaar[i] = { ...state.udhaar[i], type, person, originalAmount: round(amount), remainingAmount: rem, settled: rem <= 0, date, dueDate, accountId, note };
        }
      } else {
        state.udhaar.unshift({ id: uid("ud"), type, person, originalAmount: round(amount), remainingAmount: round(amount), settled: false, date, dueDate, accountId, note });
      }
      saveState(); renderAll(); closeModal($("udhaarModal")); toast("Udhaar saved.", "success");
    });

    // Settle Udhaar
    $("settleUdhaarForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const u = state.udhaar.find((x) => x.id === $("settleUdhaarId").value);
      const amt = parseFloat($("settleAmount").value);
      if (!u || Number.isNaN(amt) || amt <= 0 || amt > u.remainingAmount + 0.01) {
        $("settleError").textContent = "Enter a valid amount up to remaining balance."; $("settleError").classList.remove("hidden"); return;
      }
      const val = round(Math.min(amt, u.remainingAmount));
      u.remainingAmount = round(u.remainingAmount - val);
      if (u.remainingAmount <= 0.01) { u.remainingAmount = 0; u.settled = true; }
      if ($("settleRecordTx").checked) {
        state.transactions.unshift({
          id: uid("tx"), type: u.type === "receive" ? "income" : "expense",
          description: u.type === "receive" ? `Udhaar received from ${u.person}` : `Udhaar paid to ${u.person}`,
          amount: val, date: todayStr(), category: "Other", accountId: $("settleAccount").value, toAccountId: null,
          note: u.settled ? "Full Udhaar settlement" : "Partial Udhaar repayment", createdAt: Date.now()
        });
      }
      saveState(); renderAll(); closeModal($("settleUdhaarModal")); toast("Settlement recorded.", "success");
    });

    // Delegated Actions (Edit / Delete / Pay / Settle / Filter)
    document.addEventListener("click", (e) => {
      const closeId = e.target.closest("[data-close-modal]")?.dataset.closeModal;
      if (closeId) { closeModal($(closeId)); return; }
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const { act, id } = btn.dataset;
      if (act === "edit-tx") openTxModal("expense", id);
      else if (act === "del-tx") { state.transactions = state.transactions.filter((t) => t.id !== id); saveState(); renderAll(); toast("Transaction deleted."); }
      else if (act === "edit-acc") {
        const a = state.accounts.find((x) => x.id === id); if (!a) return;
        $("accountId").value = a.id; $("accountModalTitle").textContent = "Edit Account"; $("accountName").value = a.name;
        $("accountIcon").value = a.icon; $("accountOpeningBalance").value = a.openingBalance; $("accountError").classList.add("hidden");
        openModal("accountModal", $("accountName"));
      } else if (act === "del-acc") {
        const acc = state.accounts.find((x) => x.id === id), fb = state.accounts.find((x) => x.id !== id);
        if (!acc || !fb) return;
        confirmDialog(`Delete ${acc.name}?`, `Linked entries will move to ${fb.name}.`, "Delete", () => {
          state.accounts = state.accounts.filter((x) => x.id !== id);
          state.transactions.forEach((t) => { if (t.accountId === id) t.accountId = fb.id; if (t.toAccountId === id) t.toAccountId = fb.id; });
          state.bills.forEach((b) => { if (b.accountId === id) b.accountId = fb.id; });
          state.udhaar.forEach((u) => { if (u.accountId === id) u.accountId = fb.id; });
          saveState(); renderAll(); toast("Account deleted.");
        });
      } else if (act === "filter-acc") { state.filters.account = id; $("filterAccount").value = id; switchView("transactions"); renderTxList(); }
      else if (act === "pay-bill") {
        const b = state.bills.find((x) => x.id === id); if (!b) return;
        const st = getBillStatus(b); b.lastPaidCycle = st.cycle;
        state.transactions.unshift({ id: uid("tx"), type: "expense", description: b.title, amount: b.amount, date: todayStr(), category: b.category, accountId: b.accountId, toAccountId: null, note: `Recurring bill (${st.cycle})`, createdAt: Date.now() });
        saveState(); renderAll(); toast(`"${b.title}" marked paid.`, "success");
      } else if (act === "edit-bill") openBill(id);
      else if (act === "del-bill") { state.bills = state.bills.filter((b) => b.id !== id); saveState(); renderAll(); toast("Bill deleted."); }
      else if (act === "settle-ud") {
        const u = state.udhaar.find((x) => x.id === id); if (!u || u.settled) return;
        $("settleUdhaarId").value = u.id; $("settleAmount").value = u.remainingAmount; $("settleAccount").value = u.accountId;
        $("settleError").classList.add("hidden"); $("settleSummaryText").textContent = `Pending with ${u.person}: ${fmt(u.remainingAmount)}`;
        openModal("settleUdhaarModal", $("settleAmount"));
      } else if (act === "edit-ud") openUdhaar(id);
      else if (act === "del-ud") { state.udhaar = state.udhaar.filter((u) => u.id !== id); saveState(); renderAll(); toast("Udhaar deleted."); }
    });

    // Filters & Debounced Search
    $("filterToggleBtn").addEventListener("click", () => {
      const open = $("filterPanel").classList.toggle("is-open");
      $("filterToggleBtn").setAttribute("aria-expanded", String(open));
    });
    $("searchInput").addEventListener("input", debounce((e) => { state.filters.search = e.target.value; renderTxList(); }, 180));
    ["filterType", "filterAccount", "filterCategory", "sortBy"].forEach((id) => {
      $(id).addEventListener("change", (e) => {
        const key = id === "sortBy" ? "sort" : id.replace("filter", "").toLowerCase();
        state.filters[key] = e.target.value; renderTxList();
      });
    });
    $("filterMonth").addEventListener("change", (e) => { state.filters.month = e.target.value; renderAll(); });
    $("clearFiltersBtn").addEventListener("click", () => {
      state.filters = { search: "", type: "all", account: "all", category: "all", month: "all", sort: "date-desc" };
      $("searchInput").value = ""; $("filterType").value = "all"; $("filterAccount").value = "all";
      $("filterCategory").value = "all"; $("filterMonth").value = "all"; $("sortBy").value = "date-desc";
      renderAll();
    });

    // CSV Export, JSON Backup/Restore & Reset
    $("exportCsvBtn").addEventListener("click", () => {
      if (!state.transactions.length) return toast("No transactions to export.", "error");
      const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = ["Date,Description,Type,Category,Account,Amount,Currency,Note", ...state.transactions.map((t) =>
        [t.date, t.description, t.type, t.category, getAcc(t.accountId).name, t.amount.toFixed(2), state.currency, t.note].map(escCsv).join(",")
      )];
      downloadBlob(new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" }), `pulsespend-${todayStr()}.csv`);
      toast("CSV exported.", "success");
    });

    $("exportBackupBtn").addEventListener("click", () => {
      const snap = { app: "PulseSpend", schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data: {
        accounts: state.accounts, transactions: state.transactions, monthlyBudget: state.monthlyBudget,
        categoryBudgets: state.categoryBudgets, bills: state.bills, udhaar: state.udhaar, currency: state.currency, privacyMode: state.privacyMode
      }};
      downloadBlob(new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" }), `pulsespend-backup-${todayStr()}.json`);
      toast("JSON backup downloaded.", "success");
    });

    $("importBackupBtn").addEventListener("click", () => $("importJsonInput").click());
    $("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const p = JSON.parse(String(reader.result));
          if (!p || p.app !== "PulseSpend" || !p.data || !Array.isArray(p.data.accounts) || !Array.isArray(p.data.transactions)) {
            return toast("Invalid PulseSpend backup file.", "error");
          }
          confirmDialog("Restore Backup?", `Replace current data with ${p.data.transactions.length} transactions and ${p.data.accounts.length} accounts?`, "Restore", () => {
            applyData(p.data); $("currencySelect").value = state.currency; syncPrivacyUI(); saveState(); renderAll(); toast("Backup restored.", "success");
          });
        } catch { toast("Could not parse JSON file.", "error"); }
      };
      reader.readAsText(file);
    });

    $("resetDataBtn").addEventListener("click", () => {
      confirmDialog("Reset All Data?", "This permanently clears all accounts, transactions, budgets, bills, and Udhaar.", "Reset Everything", () => {
        state.accounts = DEFAULT_ACCOUNTS(); state.transactions = []; state.monthlyBudget = 0;
        state.categoryBudgets = {}; state.bills = []; state.udhaar = [];
        localStorage.removeItem(STORAGE_KEY); renderAll(); toast("All data reset.");
      });
    });

    $("confirmActionBtn").addEventListener("click", () => {
      if (typeof state.pendingConfirm === "function") { state.pendingConfirm(); state.pendingConfirm = null; }
      closeModal($("confirmModal"));
    });

    document.querySelectorAll(".modal-backdrop").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) closeModal(m); }));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.activeModal) closeModal(state.activeModal);
      else if (e.key === "Tab" && state.activeModal) {
        const list = [...state.activeModal.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        if (!list.length) return;
        if (e.shiftKey && document.activeElement === list[0]) { e.preventDefault(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === list[list.length - 1]) { e.preventDefault(); list[0].focus(); }
      }
    });

    window.addEventListener("resize", debounce(renderCharts, 220));
    window.addEventListener("online", updateEnvStatus);
    window.addEventListener("offline", updateEnvStatus);
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadState();
    bindEvents();
    updateEnvStatus();
    renderAll();
  });
})();