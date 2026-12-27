import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#finance-loading");
const content = document.querySelector("#finance-content");
const errorPanel = document.querySelector("#finance-error");
const errorMessage = document.querySelector("#finance-error-message");
const message = document.querySelector("#finance-message");
const entryForm = document.querySelector("#finance-entry-form");
const paymentForm = document.querySelector("#finance-payment-form");
const paymentDialog = document.querySelector("#finance-payment-dialog");
const costTypeField = document.querySelector("#cost-type-field");
const accountRows = document.querySelector("#account-rows");
const ledgerRows = document.querySelector("#ledger-rows");
const accountFilter = document.querySelector("#account-filter");
const periodStart = document.querySelector("#period-start");
const periodEnd = document.querySelector("#period-end");
const stopListeners = [];

const PAYMENT_METHODS = {
  cash: "Dinheiro",
  pix: "PIX",
  credit_card: "Cartão de crédito",
  debit_card: "Cartão de débito",
  transfer: "Transferência",
  other: "Outros",
};
let companyId;
let currentUser;
let financeEntries = [];
let sales = [];
let paymentEvents = [];
let refreshSequence = 0;
const loadedSources = new Set();
let hasFatalError = false;

function setMessage(text, type = "info") {
  message.textContent = text;
  message.dataset.type = type;
}

function showError(text) {
  hasFatalError = true;
  stopDataListeners();
  loading.hidden = true;
  content.hidden = true;
  errorPanel.hidden = false;
  errorMessage.textContent = text;
}

function stopDataListeners() {
  while (stopListeners.length > 0) {
    stopListeners.pop()();
  }
}

function markSourceLoaded(source) {
  loadedSources.add(source);
  if (loadedSources.size === 2 && !hasFatalError) {
    loading.hidden = true;
    content.hidden = false;
  }
}

function collectionRef(name) {
  return collection(db, "companies", companyId, name);
}

function documentRef(name, id) {
  return doc(db, "companies", companyId, name, id);
}

function paymentCollection(entryId) {
  return collection(db, "companies", companyId, "financeEntries", entryId, "payments");
}

function salePaymentCollection(saleId) {
  return collection(db, "companies", companyId, "sales", saleId, "payments");
}

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((cents || 0) / 100);
}

function currencyToCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : NaN;
}

function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDate(value) {
  if (!value) {
    return "—";
  }
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR");
}

function textCell(text) {
  const cell = document.createElement("td");
  cell.textContent = text;
  return cell;
}

function button(label, className, handler) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = label;
  element.addEventListener("click", handler);
  return element;
}

function inPeriod(date) {
  return date >= periodStart.value && date <= periodEnd.value;
}

function allOutstandingAccounts() {
  const manualAccounts = financeEntries
    .filter((entry) => entry.balanceCents > 0)
    .map((entry) => ({
      ...entry,
      accountType: entry.kind,
      overdue: entry.dueDate < localDateString(),
      overdueCents: entry.dueDate < localDateString() ? entry.balanceCents : 0,
    }));
  const saleAccounts = sales
    .filter((sale) => sale.balanceCents > 0)
    .map((sale) => {
      const unpaidInstallments = sale.installments.filter(
        (installment) => installment.paidCents < installment.amountCents,
      );
      const nextDueDate = unpaidInstallments
        .map((installment) => installment.dueDate)
        .sort()[0] || sale.saleDate;
      const overdueCents = unpaidInstallments
        .filter((installment) => installment.dueDate < localDateString())
        .reduce((sum, installment) => sum + installment.amountCents - installment.paidCents, 0);
      return {
        id: sale.id,
        kind: "receivable",
        origin: "sale",
        sourceId: sale.id,
        sourceName: sale.customerName,
        category: "Vendas",
        description: `Venda para ${sale.customerName}`,
        amountCents: sale.totalCents,
        paidCents: sale.paidCents,
        balanceCents: sale.balanceCents,
        dueDate: nextDueDate,
        status: sale.status,
        overdue: overdueCents > 0,
        overdueCents,
      };
    });
  return [...manualAccounts, ...saleAccounts].sort(
    (first, second) => first.dueDate.localeCompare(second.dueDate),
  );
}

async function loadPaymentEvents() {
  const currentSequence = ++refreshSequence;
  try {
    const entryPaymentGroups = await Promise.all(financeEntries.map(async (entry) => {
      const snapshot = await getDocs(paymentCollection(entry.id));
      return snapshot.docs.map((paymentDoc) => ({
        id: paymentDoc.id,
        parentId: entry.id,
        kind: entry.kind,
        description: entry.description,
        category: entry.category,
        costType: entry.costType || "",
        sourceName: entry.sourceName || "",
        ...paymentDoc.data(),
      }));
    }));
    const salePaymentGroups = await Promise.all(sales.map(async (sale) => {
      const snapshot = await getDocs(salePaymentCollection(sale.id));
      return snapshot.docs.map((paymentDoc) => ({
        id: paymentDoc.id,
        parentId: sale.id,
        kind: "receivable",
        description: `Venda para ${sale.customerName}`,
        category: "Vendas",
        costType: "",
        sourceName: sale.customerName,
        ...paymentDoc.data(),
      }));
    }));
    if (currentSequence !== refreshSequence || hasFatalError) {
      return;
    }
    paymentEvents = [...entryPaymentGroups.flat(), ...salePaymentGroups.flat()];
    renderFinance();
  } catch (error) {
    if (currentSequence === refreshSequence) {
      showError(`Falha ao carregar o histórico de recebimentos e pagamentos: ${error.message}`);
    }
  }
}

function filteredPaymentEvents() {
  return paymentEvents.filter((event) => inPeriod(event.receivedAt));
}

function renderSummary(events, accounts) {
  const inflows = events
    .filter((event) => event.kind === "receivable")
    .reduce((sum, event) => sum + event.amountCents, 0);
  const outflows = events
    .filter((event) => event.kind === "payable")
    .reduce((sum, event) => sum + event.amountCents, 0);
  const receivables = accounts.filter((account) => account.accountType === "receivable");
  const payables = accounts.filter((account) => account.accountType === "payable");
  const totalReceivable = receivables.reduce((sum, account) => sum + account.balanceCents, 0);
  const overdueReceivable = receivables
    .reduce((sum, account) => sum + account.overdueCents, 0);
  const totalPayable = payables.reduce((sum, account) => sum + account.balanceCents, 0);
  const overduePayable = payables
    .reduce((sum, account) => sum + account.overdueCents, 0);

  document.querySelector("#summary-inflows").textContent = money(inflows);
  document.querySelector("#summary-outflows").textContent = money(outflows);
  document.querySelector("#summary-balance").textContent = money(inflows - outflows);
  document.querySelector("#summary-receivable").textContent = money(totalReceivable);
  document.querySelector("#summary-overdue-receivable").textContent = `Vencidas: ${money(overdueReceivable)}`;
  document.querySelector("#summary-payable").textContent = money(totalPayable);
  document.querySelector("#summary-overdue-payable").textContent = `Vencidas: ${money(overduePayable)}`;
}

function renderAccounts(accounts) {
  const selectedKind = accountFilter.value;
  const visible = accounts.filter(
    (account) => !selectedKind || account.accountType === selectedKind,
  );
  accountRows.replaceChildren();
  document.querySelector("#accounts-empty").hidden = visible.length > 0;

  for (const account of visible) {
    const kindLabel = account.accountType === "payable" ? "A pagar" : "A receber";
    const originLabel = account.origin === "purchase"
      ? `Compra de ${account.sourceName}`
      : account.origin === "sale"
        ? `Venda · ${account.sourceName}`
        : "Lançamento manual";
    const statusCell = document.createElement("td");
    const statusBadge = document.createElement("span");
    statusBadge.className = account.overdue
      ? "stock-badge stock-badge-low"
      : account.status === "partial"
        ? "stock-badge stock-badge-pending"
        : "stock-badge stock-badge-pending";
    statusBadge.textContent = account.overdue
      ? "Vencida"
      : account.status === "partial"
        ? "Parcial"
        : "Pendente";
    statusCell.append(statusBadge);
    const actions = document.createElement("div");
    actions.className = "table-actions";
    if (account.origin !== "sale") {
      actions.append(button("Pagar / receber", "text-button", () => openPaymentDialog(account)));
    } else {
      const link = document.createElement("a");
      link.className = "text-button";
      link.href = "sales.html";
      link.textContent = "Abrir venda";
      actions.append(link);
    }
    const actionsCell = document.createElement("td");
    actionsCell.append(actions);
    const row = document.createElement("tr");
    const descriptionCell = document.createElement("td");
    const description = document.createElement("strong");
    description.className = "table-product-name";
    description.textContent = account.description;
    const origin = document.createElement("span");
    origin.className = "table-secondary-text";
    origin.textContent = originLabel;
    descriptionCell.append(description, origin);
    row.append(
      textCell(formatDate(account.dueDate)),
      textCell(kindLabel),
      descriptionCell,
      textCell(money(account.amountCents)),
      textCell(money(account.paidCents)),
      textCell(money(account.balanceCents)),
      statusCell,
      actionsCell,
    );
    accountRows.append(row);
  }
}

function renderLedger(events) {
  const rows = [...events].sort((first, second) => second.receivedAt.localeCompare(first.receivedAt));
  ledgerRows.replaceChildren();
  document.querySelector("#ledger-count").textContent =
    `${rows.length} ${rows.length === 1 ? "movimentação" : "movimentações"}`;
  document.querySelector("#ledger-empty").hidden = rows.length > 0;

  for (const event of rows) {
    const row = document.createElement("tr");
    const direction = event.kind === "receivable" ? "Entrada" : "Saída";
    const category = event.costType
      ? `${event.category} · despesa ${event.costType === "fixed" ? "fixa" : "variável"}`
      : event.category || "—";
    row.append(
      textCell(formatDate(event.receivedAt)),
      textCell(direction),
      textCell(event.description),
      textCell(category),
      textCell(PAYMENT_METHODS[event.method] || event.method || "—"),
      textCell(money(event.amountCents)),
    );
    ledgerRows.append(row);
  }
}

function renderChart(events) {
  const chart = document.querySelector("#cashflow-chart");
  chart.replaceChildren();
  const start = new Date(`${periodStart.value}T12:00:00`);
  const end = new Date(`${periodEnd.value}T12:00:00`);
  const totalDays = Math.max(1, Math.floor((end - start) / 86400000) + 1);
  const bucketCount = Math.min(7, totalDays);
  const buckets = Array.from({ length: bucketCount }, (_, index) => {
    const bucketStartOffset = Math.floor(index * totalDays / bucketCount);
    const bucketEndOffset = Math.floor((index + 1) * totalDays / bucketCount) - 1;
    const date = new Date(start);
    date.setDate(start.getDate() + bucketStartOffset);
    const bucketEnd = new Date(start);
    bucketEnd.setDate(start.getDate() + bucketEndOffset);
    const toKey = (value) => localDateString(value);
    return {
      from: toKey(date),
      to: toKey(bucketEnd),
      label: date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
      inflows: 0,
      outflows: 0,
    };
  });
  for (const event of events) {
    const bucket = buckets.find((entry) => event.receivedAt >= entry.from && event.receivedAt <= entry.to);
    if (bucket) {
      if (event.kind === "receivable") {
        bucket.inflows += event.amountCents;
      } else {
        bucket.outflows += event.amountCents;
      }
    }
  }
  const maxValue = Math.max(1, ...buckets.flatMap((bucket) => [bucket.inflows, bucket.outflows]));
  const hasEvents = events.length > 0;
  document.querySelector("#cashflow-empty").hidden = hasEvents;
  chart.hidden = !hasEvents;
  for (const bucket of buckets) {
    const group = document.createElement("div");
    group.className = "cashflow-day";
    const bars = document.createElement("div");
    bars.className = "cashflow-bars";
    for (const [type, value] of [["in", bucket.inflows], ["out", bucket.outflows]]) {
      const bar = document.createElement("span");
      bar.className = `cashflow-bar cashflow-bar-${type}`;
      bar.style.height = `${Math.max(value ? 5 : 0, value / maxValue * 100)}%`;
      bar.title = `${type === "in" ? "Entradas" : "Saídas"}: ${money(value)}`;
      bars.append(bar);
    }
    const label = document.createElement("span");
    label.className = "cashflow-day-label";
    label.textContent = bucket.label;
    group.append(bars, label);
    chart.append(group);
  }
}

function renderFinance() {
  if (!periodStart.value || !periodEnd.value || periodStart.value > periodEnd.value) {
    return;
  }
  const events = filteredPaymentEvents();
  const accounts = allOutstandingAccounts();
  renderSummary(events, accounts);
  renderAccounts(accounts);
  renderLedger(events);
  renderChart(events);
}

function updateCostTypeField() {
  const isExpense = entryForm.elements.kind.value === "payable";
  costTypeField.hidden = !isExpense;
  entryForm.elements.costType.disabled = !isExpense;
}

function openPaymentDialog(account) {
  paymentForm.reset();
  paymentForm.elements.entryId.value = account.id;
  document.querySelector("#finance-payment-title").textContent =
    account.accountType === "payable" ? "Registrar pagamento" : "Registrar recebimento";
  document.querySelector("#finance-payment-summary").textContent =
    `${account.description} · saldo ${money(account.balanceCents)}`;
  const amount = document.querySelector("#finance-payment-amount");
  amount.max = String(account.balanceCents / 100);
  amount.value = account.balanceCents / 100;
  const receivedDate = document.querySelector("#finance-payment-date");
  receivedDate.value = localDateString();
  receivedDate.max = localDateString();
  paymentDialog.showModal();
}

entryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(entryForm);
  const kind = String(values.get("kind"));
  const costType = kind === "payable" ? String(values.get("costType")) : "";
  const amountCents = currencyToCents(values.get("amount"));
  const description = String(values.get("description")).trim();
  const category = String(values.get("category")).trim();
  const dueDate = String(values.get("dueDate"));
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || !description || !category || !dueDate) {
    setMessage("Informe descrição, categoria, vencimento e um valor maior que zero.", "error");
    return;
  }
  const button = document.querySelector("#save-finance-entry");
  button.disabled = true;
  try {
    await setDoc(doc(collectionRef("financeEntries")), {
      kind,
      origin: "manual",
      sourceId: "",
      sourceName: "",
      category,
      costType,
      description,
      amountCents,
      paidCents: 0,
      balanceCents: amountCents,
      dueDate,
      status: "pending",
      lastPaymentId: "",
      notes: String(values.get("notes")).trim(),
      createdAt: serverTimestamp(),
      createdBy: currentUser.uid,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.uid,
    });
    entryForm.reset();
    document.querySelector("#finance-entry-form").elements.dueDate.value = localDateString();
    updateCostTypeField();
    setMessage("Conta registrada. Ela permanece pendente até que o pagamento ou recebimento seja lançado.", "success");
  } catch (error) {
    setMessage(`Não foi possível registrar a conta: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
});

paymentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(paymentForm);
  const entryId = String(values.get("entryId"));
  const amountCents = currencyToCents(values.get("amount"));
  const receivedAt = String(values.get("receivedAt"));
  if (receivedAt > localDateString()) {
    setMessage("A data do movimento não pode estar no futuro.", "error");
    return;
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    setMessage("Informe um valor recebido maior que zero.", "error");
    return;
  }
  const buttonElement = document.querySelector("#confirm-finance-payment");
  buttonElement.disabled = true;
  const paymentRef = doc(paymentCollection(entryId));
  try {
    const recorded = await runTransaction(db, async (transaction) => {
      const entryRef = documentRef("financeEntries", entryId);
      const [entrySnapshot, paymentSnapshot] = await Promise.all([
        transaction.get(entryRef),
        transaction.get(paymentRef),
      ]);
      if (!entrySnapshot.exists()) {
        throw new Error("A conta não foi encontrada.");
      }
      if (paymentSnapshot.exists()) {
        return false;
      }
      const entry = entrySnapshot.data();
      if (entry.status === "paid" || entry.balanceCents <= 0) {
        return false;
      }
      if (amountCents > entry.balanceCents) {
        throw new Error("O valor informado supera o saldo pendente atual.");
      }
      const payment = {
        amountCents,
        method: String(values.get("method")),
        receivedAt,
        notes: String(values.get("notes")).trim(),
        recordedAt: serverTimestamp(),
        createdBy: currentUser.uid,
      };
      const nextPaidCents = entry.paidCents + amountCents;
      const nextBalanceCents = entry.amountCents - nextPaidCents;
      transaction.set(paymentRef, payment);
      transaction.update(entryRef, {
        paidCents: nextPaidCents,
        balanceCents: nextBalanceCents,
        status: nextBalanceCents === 0 ? "paid" : "partial",
        lastPaymentId: paymentRef.id,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      return true;
    });
    if (recorded) {
      paymentDialog.close();
      setMessage("Movimento financeiro registrado.", "success");
    } else {
      setMessage("A conta já foi quitada; nenhum movimento adicional foi criado.", "info");
    }
  } catch (error) {
    setMessage(`Não foi possível registrar o movimento: ${error.message}`, "error");
  } finally {
    buttonElement.disabled = false;
  }
});

accountFilter.addEventListener("change", renderFinance);
entryForm.elements.kind.addEventListener("change", updateCostTypeField);
document.querySelector("#apply-period").addEventListener("click", () => {
  if (!periodStart.value || !periodEnd.value || periodStart.value > periodEnd.value) {
    setMessage("Selecione um intervalo válido: a data inicial deve ser anterior à final.", "error");
    return;
  }
  setMessage("");
  renderFinance();
});
document.querySelector("#current-month").addEventListener("click", () => {
  const now = new Date();
  periodStart.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  periodEnd.value = localDateString(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  renderFinance();
});
document.querySelector("#close-finance-payment").addEventListener("click", () => paymentDialog.close());
document.querySelector("#cancel-finance-payment").addEventListener("click", () => paymentDialog.close());
document.querySelector("#finance-sign-out").addEventListener("click", async () => {
  const buttonElement = document.querySelector("#finance-sign-out");
  buttonElement.disabled = true;
  try {
    await signOut(auth);
    window.location.replace("login.html");
  } catch (error) {
    setMessage(`Não foi possível encerrar a sessão: ${error.message}`, "error");
    buttonElement.disabled = false;
  }
});

onAuthStateChanged(
  auth,
  async (user) => {
    stopDataListeners();
    loadedSources.clear();
    hasFatalError = false;
    if (!user) {
      window.location.replace("login.html");
      return;
    }
    currentUser = user;
    try {
      const tenant = await getCompanyForUser(user);
      if (tenant.company.status !== "active") {
        await signOut(auth);
        window.location.replace("login.html");
        return;
      }
      companyId = tenant.companyId;
      document.querySelector("#company-name").textContent = tenant.company.fantasyName;
      const now = new Date();
      periodStart.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      periodEnd.value = localDateString(new Date(now.getFullYear(), now.getMonth() + 1, 0));
      document.querySelector("#finance-entry-form").elements.dueDate.value = localDateString();
      updateCostTypeField();
      document.querySelector("#finance-payment-date").max = localDateString();

      stopListeners.push(
        onSnapshot(
          collectionRef("financeEntries"),
          (snapshot) => {
            financeEntries = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
            markSourceLoaded("financeEntries");
            void loadPaymentEvents();
          },
          (error) => showError(`Falha ao carregar as contas financeiras: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("sales"),
          (snapshot) => {
            sales = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
            markSourceLoaded("sales");
            void loadPaymentEvents();
          },
          (error) => showError(`Falha ao carregar vendas e contas a receber: ${error.message}`),
        ),
      );
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

window.addEventListener("pagehide", stopDataListeners);
