import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#sales-loading");
const content = document.querySelector("#sales-content");
const errorPanel = document.querySelector("#sales-error");
const errorMessage = document.querySelector("#sales-error-message");
const message = document.querySelector("#sales-message");
const customerForm = document.querySelector("#customer-form");
const saleForm = document.querySelector("#sale-form");
const paymentForm = document.querySelector("#payment-form");
const paymentDialog = document.querySelector("#payment-dialog");
const saleLines = document.querySelector("#sale-lines");
const customerRows = document.querySelector("#customer-rows");
const saleRows = document.querySelector("#sale-rows");
const customerSelect = document.querySelector("#sale-customer");
const statusFilter = document.querySelector("#sale-status-filter");
const paymentInstallment = document.querySelector("#payment-installment");
const paymentAmount = document.querySelector("#payment-amount");
const signOutButton = document.querySelector("#sales-sign-out");

const stopListeners = [];
const loadedSources = new Set();
let hasFatalError = false;
let companyId;
let currentUser;
let customers = [];
let products = [];
let sales = [];

const PAYMENT_METHODS = {
  cash: "Dinheiro",
  pix: "PIX",
  credit_card: "Cartão de crédito",
  debit_card: "Cartão de débito",
  transfer: "Transferência",
  other: "Outros",
};
const MAX_SALE_LINES = 5;
const MAX_INSTALLMENTS = 12;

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
  if (loadedSources.size === 3 && !hasFatalError) {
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

function paymentsRef(saleId) {
  return collection(db, "companies", companyId, "sales", saleId, "payments");
}

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((cents || 0) / 100);
}

function currencyToCents(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    return NaN;
  }
  return Math.round(amount * 100);
}

function formatDate(value) {
  if (!value) {
    return "—";
  }
  if (typeof value === "string") {
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR");
  }
  return typeof value.toDate === "function" ? value.toDate().toLocaleDateString("pt-BR") : "—";
}

function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function appendOption(select, value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.append(option);
}

function textCell(text) {
  const cell = document.createElement("td");
  cell.textContent = text;
  return cell;
}

function renderCustomerOptions() {
  const selected = customerSelect.value;
  customerSelect.replaceChildren();
  appendOption(customerSelect, "", "Selecione um cliente");
  for (const customer of customers) {
    appendOption(customerSelect, customer.id, customer.name);
  }
  if (customers.some((customer) => customer.id === selected)) {
    customerSelect.value = selected;
  }
}

function salesForCustomer(customerId) {
  return sales.filter((sale) => sale.customerId === customerId);
}

function renderCustomers() {
  customerRows.replaceChildren();
  document.querySelector("#customer-count").textContent =
    `${customers.length} ${customers.length === 1 ? "cliente" : "clientes"}`;
  document.querySelector("#customers-empty").hidden = customers.length > 0;

  for (const customer of customers) {
    const customerSales = salesForCustomer(customer.id);
    const totalCents = customerSales.reduce((sum, sale) => sum + sale.totalCents, 0);
    const balanceCents = customerSales.reduce((sum, sale) => sum + sale.balanceCents, 0);
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    const name = document.createElement("strong");
    name.className = "table-product-name";
    name.textContent = customer.name;
    const taxId = document.createElement("span");
    taxId.className = "table-secondary-text";
    taxId.textContent = customer.taxId || "Documento não informado";
    const history = document.createElement("details");
    history.className = "product-details";
    const summary = document.createElement("summary");
    summary.textContent = `Histórico (${customerSales.length})`;
    const historyText = document.createElement("span");
    historyText.textContent = customerSales.length
      ? customerSales.map((sale) =>
        `${formatDate(sale.saleDate)} · ${money(sale.totalCents)} · ${sale.status === "paid" ? "Pago" : `Pendente ${money(sale.balanceCents)}`}`,
      ).join(" | ")
      : "Nenhuma venda registrada.";
    history.append(summary, historyText);
    nameCell.append(name, taxId, history);
    const contact = [customer.phone, customer.whatsapp, customer.email].filter(Boolean).join(" · ");
    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "text-button";
    editButton.textContent = "Editar";
    editButton.addEventListener("click", () => editCustomer(customer));
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "text-button text-button-danger";
    deleteButton.textContent = "Excluir";
    deleteButton.addEventListener("click", async () => {
      if (customerSales.length) {
        setMessage("Este cliente possui vendas no histórico e não pode ser excluído.", "error");
        return;
      }
      if (!window.confirm(`Excluir o cliente ${customer.name}?`)) {
        return;
      }
      try {
        await deleteDoc(documentRef("customers", customer.id));
        setMessage("Cliente excluído.", "success");
      } catch (error) {
        setMessage(`Não foi possível excluir o cliente: ${error.message}`, "error");
      }
    });
    actions.append(editButton, deleteButton);
    actionsCell.append(actions);
    row.append(
      nameCell,
      textCell(contact || customer.address || "Sem contato informado"),
      textCell(money(totalCents)),
      textCell(money(balanceCents)),
      textCell(formatDate(customer.createdAt)),
      actionsCell,
    );
    customerRows.append(row);
  }
  renderCustomerOptions();
}

function editCustomer(customer) {
  customerForm.elements.customerId.value = customer.id;
  for (const field of ["name", "taxId", "phone", "whatsapp", "email", "address", "notes"]) {
    customerForm.elements[field].value = customer[field] || "";
  }
  document.querySelector("#customer-form-title").textContent = "Editar cliente";
  document.querySelector("#save-customer").textContent = "Salvar alterações";
  document.querySelector("#cancel-customer-edit").hidden = false;
  document.querySelector("#customer-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetCustomerForm() {
  customerForm.reset();
  customerForm.elements.customerId.value = "";
  document.querySelector("#customer-form-title").textContent = "Novo cliente";
  document.querySelector("#save-customer").textContent = "Cadastrar cliente";
  document.querySelector("#cancel-customer-edit").hidden = true;
}

function addSaleLine() {
  if (saleLines.querySelectorAll(".sale-line").length >= MAX_SALE_LINES) {
    setMessage(`Cada venda pode conter até ${MAX_SALE_LINES} produtos para preservar a confirmação atômica do estoque.`, "error");
    return;
  }
  const row = document.createElement("div");
  row.className = "purchase-line sale-line";
  const productLabel = document.createElement("label");
  productLabel.className = "field";
  const productCaption = document.createElement("span");
  productCaption.textContent = "Produto";
  const productSelect = document.createElement("select");
  productSelect.className = "sale-product";
  productSelect.required = true;
  appendOption(productSelect, "", "Selecione");
  for (const product of products) {
    appendOption(productSelect, product.id, product.name);
  }
  productSelect.addEventListener("change", () => {
    const selected = products.find((product) => product.id === productSelect.value);
    row.querySelector(".sale-price").value = selected?.salePrice ?? "";
    updateSaleTotal();
  });
  productLabel.append(productCaption, productSelect);

  const quantityLabel = document.createElement("label");
  quantityLabel.className = "field";
  const quantityCaption = document.createElement("span");
  quantityCaption.textContent = "Quantidade";
  const quantityInput = document.createElement("input");
  quantityInput.className = "sale-quantity";
  quantityInput.type = "number";
  quantityInput.min = "1";
  quantityInput.step = "1";
  quantityInput.value = "1";
  quantityInput.required = true;
  quantityInput.addEventListener("input", updateSaleTotal);
  quantityLabel.append(quantityCaption, quantityInput);

  const priceLabel = document.createElement("label");
  priceLabel.className = "field";
  const priceCaption = document.createElement("span");
  priceCaption.textContent = "Preço unitário (R$)";
  const priceInput = document.createElement("input");
  priceInput.className = "sale-price";
  priceInput.type = "number";
  priceInput.min = "0";
  priceInput.step = "0.01";
  priceInput.required = true;
  priceInput.addEventListener("input", updateSaleTotal);
  priceLabel.append(priceCaption, priceInput);

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "text-button text-button-danger";
  removeButton.textContent = "Remover";
  removeButton.addEventListener("click", () => {
    row.remove();
    updateSaleTotal();
  });
  row.append(productLabel, quantityLabel, priceLabel, removeButton);
  saleLines.append(row);
  updateSaleTotal();
}

function refreshSaleProductOptions() {
  const rows = [...saleLines.querySelectorAll(".sale-line")];
  if (!rows.length) {
    addSaleLine();
    return;
  }
  for (const row of rows) {
    const select = row.querySelector(".sale-product");
    const selectedId = select.value;
    select.replaceChildren();
    appendOption(select, "", "Selecione");
    for (const product of products) {
      appendOption(select, product.id, product.name);
    }
    if (products.some((product) => product.id === selectedId)) {
      select.value = selectedId;
    }
  }
}

function readSaleLines(saleId) {
  const rows = [...saleLines.querySelectorAll(".sale-line")];
  const items = [];
  const seen = new Set();
  for (const row of rows) {
    const productId = row.querySelector(".sale-product").value;
    const product = products.find((entry) => entry.id === productId);
    const quantity = Number(row.querySelector(".sale-quantity").value);
    const unitPriceCents = currencyToCents(row.querySelector(".sale-price").value);
    const subtotalCents = unitPriceCents * quantity;
    if (!product || !Number.isInteger(quantity) || quantity <= 0
      || !Number.isSafeInteger(unitPriceCents) || !Number.isSafeInteger(subtotalCents)) {
      throw new Error("Confira o produto, a quantidade inteira e o preço de cada item.");
    }
    if (seen.has(productId)) {
      throw new Error("Cada produto deve aparecer uma única vez na venda.");
    }
    seen.add(productId);
    items.push({
      productId,
      productName: product.name,
      movementId: `${saleId}_${productId}`,
      quantity,
      unitPriceCents,
      subtotalCents,
    });
  }
  if (!items.length) {
    throw new Error("Adicione ao menos um produto à venda.");
  }
  return items;
}

function updateSaleTotal() {
  const subtotalCents = [...saleLines.querySelectorAll(".sale-line")].reduce((sum, row) => {
    const quantity = Number(row.querySelector(".sale-quantity").value);
    const unitPriceCents = currencyToCents(row.querySelector(".sale-price").value);
    return sum + (Number.isInteger(quantity) && Number.isSafeInteger(unitPriceCents)
      ? quantity * unitPriceCents
      : 0);
  }, 0);
  const discountCents = currencyToCents(document.querySelector("#sale-discount").value);
  document.querySelector("#sale-total").textContent =
    money(Number.isSafeInteger(discountCents) ? subtotalCents - discountCents : subtotalCents);
}

function installmentBalanceCents(sale, installmentNumber) {
  const installment = sale.installments.find((entry) => entry.number === installmentNumber);
  return installment ? installment.amountCents - installment.paidCents : 0;
}

function saleIsOverdue(sale) {
  const today = localDateString();
  return sale.installments.some(
    (installment) => installment.dueDate < today && installment.paidCents < installment.amountCents,
  );
}

function renderSales() {
  const filter = statusFilter.value;
  const visibleSales = sales.filter((sale) => !filter || sale.status === filter);
  saleRows.replaceChildren();
  document.querySelector("#sales-empty").hidden = visibleSales.length > 0;

  for (const sale of visibleSales) {
    const row = document.createElement("tr");
    const itemCell = document.createElement("td");
    const itemCount = document.createElement("span");
    itemCount.textContent = `${sale.items.length} ${sale.items.length === 1 ? "item" : "itens"}`;
    const itemDetails = document.createElement("details");
    itemDetails.className = "purchase-details";
    const itemSummary = document.createElement("summary");
    itemSummary.textContent = "Ver itens";
    const itemText = document.createElement("span");
    itemText.textContent = sale.items.map((item) =>
      `${item.productName}: ${item.quantity} × ${money(item.unitPriceCents)}`,
    ).join(" · ");
    itemDetails.append(itemSummary, itemText);
    itemCell.append(itemCount, itemDetails);

    const statusCell = document.createElement("td");
    const statusBadge = document.createElement("span");
    const overdue = saleIsOverdue(sale);
    statusBadge.className = sale.status === "paid" ? "stock-badge" : "stock-badge stock-badge-pending";
    statusBadge.textContent = sale.status === "paid" ? "Paga" : sale.status === "partial" ? "Parcial" : "Pendente";
    statusCell.append(statusBadge);
    const installmentsText = document.createElement("span");
    installmentsText.className = "table-secondary-text";
    installmentsText.textContent = `${sale.installmentCount} ${sale.installmentCount === 1 ? "parcela" : "parcelas"}${overdue ? " · Atrasada" : ""}`;
    statusCell.append(installmentsText);
    if (overdue) {
      statusBadge.classList.add("stock-badge-low");
    }

    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";
    if (sale.status !== "paid") {
      const payButton = document.createElement("button");
      payButton.type = "button";
      payButton.className = "text-button";
      payButton.textContent = "Receber";
      payButton.addEventListener("click", () => openPaymentDialog(sale));
      actions.append(payButton);
    }
    const historyButton = document.createElement("button");
    historyButton.type = "button";
    historyButton.className = "text-button";
    historyButton.textContent = "Pagamentos";
    historyButton.addEventListener("click", () => showPaymentHistory(sale, historyButton));
    actions.append(historyButton);
    actionsCell.append(actions);
    row.append(
      textCell(formatDate(sale.saleDate)),
      textCell(sale.customerName),
      itemCell,
      textCell(money(sale.totalCents)),
      textCell(money(sale.paidCents)),
      textCell(money(sale.balanceCents)),
      statusCell,
      actionsCell,
    );
    saleRows.append(row);
  }
}

async function showPaymentHistory(sale, button) {
  button.disabled = true;
  try {
    const snapshot = await getDocs(query(paymentsRef(sale.id), orderBy("recordedAt", "desc")));
    if (snapshot.empty) {
      setMessage("Esta venda ainda não possui pagamentos registrados.", "info");
      return;
    }
    const history = snapshot.docs.map((paymentDoc) => {
      const payment = paymentDoc.data();
      const installment = sale.installments.find((entry) => entry.number === payment.installmentNumber);
      return `${formatDate(payment.receivedAt)} · Parcela ${payment.installmentNumber} · ${money(payment.amountCents)} · ${PAYMENT_METHODS[payment.method] || payment.method}${payment.notes ? ` · ${payment.notes}` : ""}${installment ? ` · vencimento ${formatDate(installment.dueDate)}` : ""}`;
    });
    window.alert(`Pagamentos de ${sale.customerName}:\n\n${history.join("\n")}`);
  } catch (error) {
    setMessage(`Não foi possível carregar os pagamentos: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

function openPaymentDialog(sale) {
  const available = sale.installments.filter((entry) => entry.paidCents < entry.amountCents);
  if (!available.length) {
    setMessage("Não há parcelas pendentes nesta venda.", "error");
    return;
  }
  paymentForm.reset();
  paymentForm.elements.saleId.value = sale.id;
  document.querySelector("#payment-sale-summary").textContent =
    `${sale.customerName} · saldo total ${money(sale.balanceCents)}`;
  paymentInstallment.replaceChildren();
  for (const installment of available) {
    const remaining = installment.amountCents - installment.paidCents;
    appendOption(
      paymentInstallment,
      String(installment.number),
      `Parcela ${installment.number} · vence ${formatDate(installment.dueDate)} · restante ${money(remaining)}`,
    );
  }
  paymentInstallment.value = String(available[0].number);
  paymentAmount.value = (available[0].amountCents - available[0].paidCents) / 100;
  const paymentDate = document.querySelector("#payment-date");
  paymentDate.max = localDateString();
  paymentDate.value = localDateString();
  paymentAmount.max = String((available[0].amountCents - available[0].paidCents) / 100);
  paymentDialog.showModal();
}

function selectPaymentInstallment(sale) {
  const number = Number(paymentInstallment.value);
  paymentAmount.max = String(installmentBalanceCents(sale, number) / 100);
  paymentAmount.value = installmentBalanceCents(sale, number) / 100;
}

function createInstallments(totalCents, count, firstDueDate) {
  const baseAmount = Math.floor(totalCents / count);
  const firstDue = new Date(`${firstDueDate}T12:00:00`);
  if (Number.isNaN(firstDue.getTime())) {
    throw new Error("Informe uma data válida para o primeiro vencimento.");
  }
  return Array.from({ length: count }, (_, index) => {
    const month = firstDue.getMonth() + index;
    const year = firstDue.getFullYear() + Math.floor(month / 12);
    const normalizedMonth = month % 12;
    const day = Math.min(firstDue.getDate(), new Date(year, normalizedMonth + 1, 0).getDate());
    const dueDate = `${year}-${String(normalizedMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return {
      number: index + 1,
      dueDate,
      amountCents: index === count - 1 ? totalCents - baseAmount * (count - 1) : baseAmount,
      paidCents: 0,
    };
  });
}

customerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(customerForm);
  const customerId = String(values.get("customerId"));
  const data = {
    name: String(values.get("name")).trim(),
    taxId: String(values.get("taxId")).trim(),
    phone: String(values.get("phone")).trim(),
    whatsapp: String(values.get("whatsapp")).trim(),
    email: String(values.get("email")).trim(),
    address: String(values.get("address")).trim(),
    notes: String(values.get("notes")).trim(),
  };
  const button = document.querySelector("#save-customer");
  button.disabled = true;
  try {
    if (customerId) {
      await updateDoc(documentRef("customers", customerId), {
        ...data,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage("Cliente atualizado.", "success");
    } else {
      await setDoc(doc(collectionRef("customers")), {
        ...data,
        createdAt: serverTimestamp(),
        createdBy: currentUser.uid,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage("Cliente cadastrado.", "success");
    }
    resetCustomerForm();
  } catch (error) {
    setMessage(`Não foi possível salvar o cliente: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#cancel-customer-edit").addEventListener("click", resetCustomerForm);
document.querySelector("#add-sale-line").addEventListener("click", addSaleLine);
document.querySelector("#sale-discount").addEventListener("input", updateSaleTotal);
statusFilter.addEventListener("change", renderSales);
paymentInstallment.addEventListener("change", () => {
  const sale = sales.find((entry) => entry.id === paymentForm.elements.saleId.value);
  if (sale) {
    selectPaymentInstallment(sale);
  }
});
document.querySelector("#close-payment-dialog").addEventListener("click", () => paymentDialog.close());
document.querySelector("#cancel-payment").addEventListener("click", () => paymentDialog.close());

saleForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(saleForm);
  if (String(values.get("saleDate")) > localDateString()) {
    setMessage("A data da venda não pode estar no futuro.", "error");
    return;
  }
  const customer = customers.find((entry) => entry.id === String(values.get("customerId")));
  if (!customer) {
    setMessage("Selecione um cliente válido.", "error");
    return;
  }
  const saleRef = doc(collectionRef("sales"));
  let items;
  try {
    items = readSaleLines(saleRef.id);
  } catch (error) {
    setMessage(error.message, "error");
    return;
  }
  const subtotalCents = items.reduce((sum, item) => sum + item.subtotalCents, 0);
  const discountCents = currencyToCents(values.get("discount"));
  const totalCents = subtotalCents - discountCents;
  const installmentCount = Number(values.get("installmentCount"));
  if (!Number.isSafeInteger(subtotalCents) || !Number.isSafeInteger(discountCents)
    || discountCents > subtotalCents || totalCents <= 0) {
    setMessage("O desconto não pode superar o subtotal e o total da venda precisa ser maior que zero.", "error");
    return;
  }
  if (!Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > MAX_INSTALLMENTS) {
    setMessage(`Escolha de 1 a ${MAX_INSTALLMENTS} parcelas.`, "error");
    return;
  }
  if (installmentCount > totalCents) {
    setMessage("Cada parcela precisa ter pelo menos R$ 0,01. Reduza a quantidade de parcelas.", "error");
    return;
  }
  let installments;
  try {
    installments = createInstallments(totalCents, installmentCount, String(values.get("firstDueDate")));
  } catch (error) {
    setMessage(error.message, "error");
    return;
  }

  const button = saleForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await setDoc(saleRef, {
      customerId: customer.id,
      customerName: customer.name,
      items,
      subtotalCents,
      discountCents,
      totalCents,
      saleDate: String(values.get("saleDate")),
      paymentMethod: String(values.get("paymentMethod")),
      installmentCount,
      installments,
      payments: [],
      paidCents: 0,
      balanceCents: totalCents,
      status: "pending",
      stockAppliedAt: null,
      stockAppliedBy: "",
      lastPaymentId: "",
      notes: String(values.get("notes")).trim(),
      createdAt: serverTimestamp(),
      createdBy: currentUser.uid,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.uid,
    });
    saleForm.reset();
    saleLines.replaceChildren();
    document.querySelector("#sale-date").value = localDateString();
    document.querySelector("#sale-first-due-date").value = localDateString();
    document.querySelector("#sale-discount").value = "0";
    addSaleLine();
    setMessage("Venda salva como pendente. Nenhuma quantidade foi retirada do estoque.", "success");
  } catch (error) {
    setMessage(`Não foi possível salvar a venda: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
});

paymentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(paymentForm);
  const sale = sales.find((entry) => entry.id === String(values.get("saleId")));
  const installmentNumber = Number(values.get("installmentNumber"));
  const amountCents = currencyToCents(values.get("amount"));
  if (String(values.get("receivedAt")) > localDateString()) {
    setMessage("A data do recebimento não pode estar no futuro.", "error");
    return;
  }
  if (!sale || !Number.isSafeInteger(amountCents) || amountCents <= 0
    || amountCents > installmentBalanceCents(sale, installmentNumber)
    || amountCents > sale.balanceCents) {
    setMessage("O valor deve ser positivo e não pode superar o saldo da parcela ou da venda.", "error");
    return;
  }

  const button = document.querySelector("#save-payment");
  button.disabled = true;
  const paymentRef = doc(paymentsRef(sale.id));
  setMessage("Registrando recebimento...");
  try {
    const registered = await runTransaction(db, async (transaction) => {
      const saleRef = documentRef("sales", sale.id);
      const saleSnapshot = await transaction.get(saleRef);
      const paymentSnapshot = await transaction.get(paymentRef);
      if (!saleSnapshot.exists()) {
        throw new Error("A venda não foi encontrada.");
      }
      if (paymentSnapshot.exists()) {
        return false;
      }
      const currentSale = saleSnapshot.data();
      if (currentSale.status === "paid" || currentSale.balanceCents <= 0) {
        return false;
      }
      const index = currentSale.installments.findIndex((entry) => entry.number === installmentNumber);
      if (index < 0) {
        throw new Error("A parcela selecionada não pertence a esta venda.");
      }
      const currentInstallment = currentSale.installments[index];
      const installmentBalance = currentInstallment.amountCents - currentInstallment.paidCents;
      if (amountCents > installmentBalance || amountCents > currentSale.balanceCents) {
        throw new Error("O saldo foi alterado. Atualize a página e confira os valores.");
      }

      let lineStates = [];
      if (currentSale.stockAppliedAt == null) {
        if (currentSale.paidCents !== 0) {
          throw new Error("A venda tem recebimento sem baixa de estoque. Revise os registros antes de continuar.");
        }
        for (const item of currentSale.items) {
          const productRef = documentRef("products", item.productId);
          const movementRef = documentRef("stockMovements", item.movementId);
          const productSnapshot = await transaction.get(productRef);
          const movementSnapshot = await transaction.get(movementRef);
          if (!productSnapshot.exists()) {
            throw new Error(`O produto "${item.productName}" não existe mais.`);
          }
          if (movementSnapshot.exists()) {
            throw new Error(`Já existe uma movimentação para "${item.productName}". A venda precisa ser revisada.`);
          }
          const product = productSnapshot.data();
          if (!Number.isInteger(product.stock) || product.stock < item.quantity) {
            throw new Error(`Estoque insuficiente para "${item.productName}". Disponível: ${product.stock}.`);
          }
          lineStates.push({ item, productRef, movementRef, product });
        }
      }

      const nextPaidCents = currentSale.paidCents + amountCents;
      const nextBalanceCents = currentSale.totalCents - nextPaidCents;
      const nextInstallments = currentSale.installments.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, paidCents: entry.paidCents + amountCents } : entry,
      );
      const payment = {
        amountCents,
        installmentNumber,
        method: String(values.get("method")),
        receivedAt: String(values.get("receivedAt")),
        notes: String(values.get("notes")).trim(),
        recordedAt: serverTimestamp(),
        createdBy: currentUser.uid,
      };

      for (const line of lineStates) {
        const stockBefore = line.product.stock;
        const stockAfter = stockBefore - line.item.quantity;
        transaction.update(line.productRef, {
          stock: stockAfter,
          lastMovementId: line.item.movementId,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.uid,
        });
        transaction.set(line.movementRef, {
          productId: line.item.productId,
          productName: line.product.name,
          type: "exit",
          quantity: line.item.quantity,
          reason: `Venda ${sale.id}`,
          stockBefore,
          stockAfter,
          createdAt: serverTimestamp(),
          createdBy: currentUser.uid,
        });
      }
      transaction.set(paymentRef, payment);
      transaction.update(saleRef, {
        payments: [...currentSale.payments, paymentRef.id],
        paidCents: nextPaidCents,
        balanceCents: nextBalanceCents,
        installments: nextInstallments,
        status: nextBalanceCents === 0 ? "paid" : "partial",
        stockAppliedAt: currentSale.stockAppliedAt == null ? serverTimestamp() : currentSale.stockAppliedAt,
        stockAppliedBy: currentSale.stockAppliedAt == null ? currentUser.uid : currentSale.stockAppliedBy,
        lastPaymentId: paymentRef.id,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      return true;
    });
    if (registered) {
      paymentDialog.close();
      setMessage("Recebimento confirmado. A baixa do estoque foi registrada sem duplicação.", "success");
    } else {
      setMessage("Este recebimento já foi processado ou a venda já está quitada.", "info");
    }
  } catch (error) {
    setMessage(`Não foi possível confirmar o recebimento: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
});

signOutButton.addEventListener("click", async () => {
  signOutButton.disabled = true;
  try {
    await signOut(auth);
    window.location.replace("login.html");
  } catch (error) {
    setMessage(`Não foi possível encerrar a sessão: ${error.message}`, "error");
    signOutButton.disabled = false;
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
      document.querySelector("#sale-date").value = localDateString();
      document.querySelector("#sale-first-due-date").value = localDateString();
      document.querySelector("#payment-date").max = localDateString();
      addSaleLine();

      stopListeners.push(
        onSnapshot(
          collectionRef("customers"),
          (snapshot) => {
            customers = snapshot.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            renderCustomers();
            markSourceLoaded("customers");
          },
          (error) => showError(`Falha ao carregar clientes: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("products"),
          (snapshot) => {
            products = snapshot.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            refreshSaleProductOptions();
            markSourceLoaded("products");
          },
          (error) => showError(`Falha ao carregar produtos: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("sales"),
          (snapshot) => {
            sales = snapshot.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .sort((first, second) => second.saleDate.localeCompare(first.saleDate));
            renderSales();
            renderCustomers();
            markSourceLoaded("sales");
          },
          (error) => showError(`Falha ao carregar vendas: ${error.message}`),
        ),
      );
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

window.addEventListener("pagehide", stopDataListeners);
