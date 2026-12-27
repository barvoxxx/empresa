import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#purchases-loading");
const content = document.querySelector("#purchases-content");
const errorPanel = document.querySelector("#purchases-error");
const errorMessage = document.querySelector("#purchases-error-message");
const message = document.querySelector("#purchases-message");
const supplierForm = document.querySelector("#supplier-form");
const purchaseForm = document.querySelector("#purchase-form");
const purchaseLines = document.querySelector("#purchase-lines");
const supplierRows = document.querySelector("#supplier-rows");
const purchaseRows = document.querySelector("#purchase-rows");
const supplierSelect = document.querySelector("#purchase-supplier");
const purchaseFilter = document.querySelector("#purchase-filter");
const signOutButton = document.querySelector("#purchases-sign-out");
const stopListeners = [];
const loadedSources = new Set();
let hasFatalError = false;
let companyId;
let currentUser;
let suppliers = [];
let products = [];
let purchases = [];
let financeEntries = [];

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
  if (loadedSources.size === 4 && !hasFatalError) {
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

function money(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value || 0);
}

function formatDate(value) {
  if (!value) {
    return "—";
  }
  const date = typeof value === "string" ? new Date(`${value}T12:00:00`) : value.toDate?.();
  return date ? date.toLocaleDateString("pt-BR") : "—";
}

function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function createCell(text) {
  const cell = document.createElement("td");
  cell.textContent = text;
  return cell;
}

function appendOption(select, value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.append(option);
}

function renderSupplierOptions() {
  const selectedSupplier = supplierSelect.value;
  const filteredSupplier = purchaseFilter.value;
  supplierSelect.replaceChildren();
  appendOption(supplierSelect, "", "Selecione um fornecedor");
  purchaseFilter.replaceChildren();
  appendOption(purchaseFilter, "", "Todos");
  for (const supplier of suppliers) {
    appendOption(supplierSelect, supplier.id, supplier.name);
    appendOption(purchaseFilter, supplier.id, supplier.name);
  }
  if ([...supplierSelect.options].some((option) => option.value === selectedSupplier)) {
    supplierSelect.value = selectedSupplier;
  }
  if ([...purchaseFilter.options].some((option) => option.value === filteredSupplier)) {
    purchaseFilter.value = filteredSupplier;
  }
}

function purchaseTotalsForSupplier(supplierId) {
  return purchases
    .filter((purchase) => purchase.supplierId === supplierId && purchase.status === "confirmed")
    .reduce((total, purchase) => total + purchase.total, 0);
}

function purchaseBalancesForSupplier(supplierId) {
  const supplierPurchases = purchases.filter(
    (purchase) => purchase.supplierId === supplierId && purchase.status === "confirmed",
  );
  const payableByPurchaseId = new Map(
    financeEntries
      .filter((entry) => entry.kind === "payable" && entry.origin === "purchase")
      .map((entry) => [entry.sourceId, entry]),
  );
  if (supplierPurchases.some((purchase) => !payableByPurchaseId.has(purchase.id))) {
    return null;
  }
  return supplierPurchases.reduce(
    (total, purchase) => total + payableByPurchaseId.get(purchase.id).balanceCents,
    0,
  ) / 100;
}

function renderSuppliers() {
  supplierRows.replaceChildren();
  document.querySelector("#supplier-count").textContent =
    `${suppliers.length} ${suppliers.length === 1 ? "fornecedor" : "fornecedores"}`;
  document.querySelector("#suppliers-empty").hidden = suppliers.length > 0;

  for (const supplier of suppliers) {
    const row = document.createElement("tr");
    const supplierCell = document.createElement("td");
    const name = document.createElement("strong");
    name.className = "table-product-name";
    name.textContent = supplier.name;
    const taxId = document.createElement("span");
    taxId.className = "table-secondary-text";
    taxId.textContent = supplier.taxId || "Documento não informado";
    supplierCell.append(name, taxId);

    const contact = [supplier.phone, supplier.whatsapp, supplier.email].filter(Boolean).join(" · ");
    const confirmed = purchaseTotalsForSupplier(supplier.id);
    const pending = purchaseBalancesForSupplier(supplier.id);
    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "text-button";
    editButton.textContent = "Editar";
    editButton.addEventListener("click", () => editSupplier(supplier));
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "text-button text-button-danger";
    deleteButton.textContent = "Excluir";
    deleteButton.addEventListener("click", async () => {
      if (purchases.some((purchase) => purchase.supplierId === supplier.id)) {
        setMessage("Este fornecedor possui compras no histórico e não pode ser excluído.", "error");
        return;
      }
      if (!window.confirm(`Excluir o fornecedor ${supplier.name}?`)) {
        return;
      }
      try {
        await deleteDoc(documentRef("suppliers", supplier.id));
        setMessage("Fornecedor excluído.", "success");
      } catch (error) {
        setMessage(`Não foi possível excluir o fornecedor: ${error.message}`, "error");
      }
    });
    actions.append(editButton, deleteButton);
    actionsCell.append(actions);
    row.append(
      supplierCell,
      createCell(contact || supplier.address || "Sem contato informado"),
      createCell(money(confirmed)),
      createCell(pending == null ? "Revisar compras antigas" : money(pending)),
      actionsCell,
    );
    supplierRows.append(row);
  }
  renderSupplierOptions();
  renderPurchases();
}

function editSupplier(supplier) {
  supplierForm.elements.supplierId.value = supplier.id;
  supplierForm.elements.name.value = supplier.name;
  supplierForm.elements.taxId.value = supplier.taxId;
  supplierForm.elements.phone.value = supplier.phone;
  supplierForm.elements.whatsapp.value = supplier.whatsapp;
  supplierForm.elements.email.value = supplier.email;
  supplierForm.elements.address.value = supplier.address;
  supplierForm.elements.notes.value = supplier.notes;
  document.querySelector("#supplier-form-title").textContent = "Editar fornecedor";
  document.querySelector("#save-supplier").textContent = "Salvar alterações";
  document.querySelector("#cancel-supplier-edit").hidden = false;
  document.querySelector("#supplier-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetSupplierForm() {
  supplierForm.reset();
  supplierForm.elements.supplierId.value = "";
  document.querySelector("#supplier-form-title").textContent = "Novo fornecedor";
  document.querySelector("#save-supplier").textContent = "Cadastrar fornecedor";
  document.querySelector("#cancel-supplier-edit").hidden = true;
}

function addPurchaseLine() {
  if (purchaseLines.querySelectorAll(".purchase-line").length >= 5) {
    setMessage("Cada compra pode conter até 5 produtos para manter a confirmação atômica no Firestore.", "error");
    return;
  }
  const row = document.createElement("div");
  row.className = "purchase-line";
  const productLabel = document.createElement("label");
  productLabel.className = "field";
  const productText = document.createElement("span");
  productText.textContent = "Produto";
  const productSelect = document.createElement("select");
  productSelect.className = "line-product";
  productSelect.required = true;
  appendOption(productSelect, "", "Selecione");
  for (const product of products) {
    appendOption(productSelect, product.id, product.name);
  }
  productSelect.addEventListener("change", () => {
    const product = products.find((entry) => entry.id === productSelect.value);
    if (product?.costPrice != null) {
      row.querySelector(".line-cost").value = product.costPrice;
    }
    updatePurchaseTotal();
  });
  productLabel.append(productText, productSelect);

  const quantityLabel = document.createElement("label");
  quantityLabel.className = "field";
  const quantityText = document.createElement("span");
  quantityText.textContent = "Quantidade";
  const quantityInput = document.createElement("input");
  quantityInput.className = "line-quantity";
  quantityInput.type = "number";
  quantityInput.min = "1";
  quantityInput.step = "1";
  quantityInput.value = "1";
  quantityInput.required = true;
  quantityInput.addEventListener("input", updatePurchaseTotal);
  quantityLabel.append(quantityText, quantityInput);

  const costLabel = document.createElement("label");
  costLabel.className = "field";
  const costText = document.createElement("span");
  costText.textContent = "Custo unitário";
  const costInput = document.createElement("input");
  costInput.className = "line-cost";
  costInput.type = "number";
  costInput.min = "0";
  costInput.step = "0.01";
  costInput.required = true;
  costInput.addEventListener("input", updatePurchaseTotal);
  costLabel.append(costText, costInput);

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "text-button text-button-danger remove-purchase-line";
  removeButton.textContent = "Remover";
  removeButton.addEventListener("click", () => {
    row.remove();
    updatePurchaseTotal();
  });
  row.append(productLabel, quantityLabel, costLabel, removeButton);
  purchaseLines.append(row);
  updatePurchaseTotal();
}

function refreshPurchaseProductOptions() {
  const rows = [...purchaseLines.querySelectorAll(".purchase-line")];
  if (rows.length === 0) {
    addPurchaseLine();
    return;
  }
  for (const row of rows) {
    const select = row.querySelector(".line-product");
    const selectedProduct = select.value;
    select.replaceChildren();
    appendOption(select, "", "Selecione");
    for (const product of products) {
      appendOption(select, product.id, product.name);
    }
    if (products.some((product) => product.id === selectedProduct)) {
      select.value = selectedProduct;
    }
  }
}

function readPurchaseLines() {
  const lineRows = [...purchaseLines.querySelectorAll(".purchase-line")];
  const items = [];
  const seenProducts = new Set();
  for (const row of lineRows) {
    const productId = row.querySelector(".line-product").value;
    const product = products.find((entry) => entry.id === productId);
    const quantity = Number(row.querySelector(".line-quantity").value);
    const unitCost = Number(row.querySelector(".line-cost").value);
    if (!product || !Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
      throw new Error("Confira o produto, a quantidade inteira e o custo de cada item.");
    }
    if (seenProducts.has(productId)) {
      throw new Error("Cada produto deve aparecer uma única vez na compra.");
    }
    seenProducts.add(productId);
    items.push({
      productId,
      productName: product.name,
      quantity,
      unitCost,
      subtotal: quantity * unitCost,
    });
  }
  if (items.length === 0) {
    throw new Error("Adicione ao menos um produto à compra.");
  }
  return items;
}

function updatePurchaseTotal() {
  const total = [...purchaseLines.querySelectorAll(".purchase-line")].reduce((sum, row) => {
    const quantity = Number(row.querySelector(".line-quantity").value);
    const unitCost = Number(row.querySelector(".line-cost").value);
    return sum + (Number.isFinite(quantity) && Number.isFinite(unitCost) ? quantity * unitCost : 0);
  }, 0);
  document.querySelector("#purchase-total").textContent = money(total);
}

function renderPurchases() {
  const selectedSupplier = purchaseFilter.value;
  const visiblePurchases = purchases.filter(
    (purchase) => !selectedSupplier || purchase.supplierId === selectedSupplier,
  );
  purchaseRows.replaceChildren();
  document.querySelector("#purchases-empty").hidden = visiblePurchases.length > 0;

  for (const purchase of visiblePurchases) {
    const row = document.createElement("tr");
    const itemsCell = document.createElement("td");
    const itemCount = document.createElement("span");
    itemCount.textContent = `${purchase.items.length} ${purchase.items.length === 1 ? "item" : "itens"}`;
    const itemDetails = document.createElement("details");
    itemDetails.className = "purchase-details";
    const itemSummary = document.createElement("summary");
    itemSummary.textContent = "Ver itens";
    const itemList = document.createElement("span");
    itemList.textContent = purchase.items
      .map((item) => `${item.productName}: ${item.quantity} × ${money(item.unitCost)}`)
      .join(" · ");
    itemDetails.append(itemSummary, itemList);
    itemsCell.append(itemCount, itemDetails);
    row.append(
      createCell(formatDate(purchase.purchaseDate)),
      createCell(purchase.supplierName),
      itemsCell,
      createCell(money(purchase.total)),
    );
    const statusCell = document.createElement("td");
    const status = document.createElement("span");
    status.className = purchase.status === "confirmed" ? "stock-badge" : "stock-badge stock-badge-pending";
    status.textContent = purchase.status === "confirmed" ? "Confirmada" : "Pendente";
    statusCell.append(status);
    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";

    if (purchase.status === "draft") {
      const confirmButton = document.createElement("button");
      confirmButton.type = "button";
      confirmButton.className = "text-button";
      confirmButton.textContent = "Confirmar";
      confirmButton.addEventListener("click", () => confirmPurchase(purchase));
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "text-button text-button-danger";
      deleteButton.textContent = "Excluir";
      deleteButton.addEventListener("click", async () => {
        if (!window.confirm("Excluir esta compra pendente? Ela ainda não alterou o estoque.")) {
          return;
        }
        try {
          await deleteDoc(documentRef("purchases", purchase.id));
          setMessage("Compra pendente excluída.", "success");
        } catch (error) {
          setMessage(`Não foi possível excluir a compra: ${error.message}`, "error");
        }
      });
      actions.append(confirmButton, deleteButton);
    }
    actionsCell.append(actions);
    row.append(statusCell, actionsCell);
    purchaseRows.append(row);
  }
}

async function confirmPurchase(purchase) {
  if (!window.confirm(`Confirmar a compra de ${money(purchase.total)} de ${purchase.supplierName}? O estoque será atualizado uma única vez.`)) {
    return;
  }
  setMessage(`Confirmando compra de ${purchase.supplierName}...`);
  try {
    const confirmed = await runTransaction(db, async (transaction) => {
      const purchaseRef = documentRef("purchases", purchase.id);
      const purchaseSnapshot = await transaction.get(purchaseRef);
      if (!purchaseSnapshot.exists()) {
        throw new Error("A compra não foi encontrada.");
      }
      const currentPurchase = purchaseSnapshot.data();
      if (currentPurchase.status !== "draft") {
        return false;
      }

      const payableRef = documentRef("financeEntries", `purchase_${purchase.id}`);
      const payableSnapshot = await transaction.get(payableRef);
      if (payableSnapshot.exists()) {
        throw new Error("Já existe uma conta financeira para esta compra. Revise antes de confirmar.");
      }

      const lineStates = [];
      for (const item of currentPurchase.items) {
        const productRef = documentRef("products", item.productId);
        const movementId = `${purchase.id}_${item.productId}`;
        const movementRef = documentRef("stockMovements", movementId);
        const productSnapshot = await transaction.get(productRef);
        const movementSnapshot = await transaction.get(movementRef);
        if (!productSnapshot.exists()) {
          throw new Error(`O produto "${item.productName}" não existe mais.`);
        }
        if (movementSnapshot.exists()) {
          throw new Error("Já existe uma movimentação com este identificador. A compra precisa ser revisada.");
        }
        lineStates.push({
          item,
          productRef,
          product: productSnapshot.data(),
          movementRef,
          movementId,
        });
      }

      for (const line of lineStates) {
        const stockBefore = line.product.stock;
        const stockAfter = stockBefore + line.item.quantity;
        transaction.update(line.productRef, {
          stock: stockAfter,
          lastMovementId: line.movementId,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.uid,
        });
        transaction.set(line.movementRef, {
          productId: line.item.productId,
          productName: line.product.name,
          type: "entry",
          quantity: line.item.quantity,
          reason: `Compra ${purchase.id}`,
          stockBefore,
          stockAfter,
          createdAt: serverTimestamp(),
          createdBy: currentUser.uid,
        });
      }
      transaction.update(purchaseRef, {
        status: "confirmed",
        confirmedAt: serverTimestamp(),
        confirmedBy: currentUser.uid,
        stockAppliedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      const amountCents = Math.round(currentPurchase.total * 100);
      if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
        throw new Error("O valor total da compra não é válido.");
      }
      transaction.set(payableRef, {
        kind: "payable",
        origin: "purchase",
        sourceId: purchase.id,
        sourceName: currentPurchase.supplierName,
        category: "Compras",
        costType: "variable",
        description: `Compra para ${currentPurchase.supplierName}`,
        amountCents,
        paidCents: 0,
        balanceCents: amountCents,
        dueDate: currentPurchase.dueDate || currentPurchase.purchaseDate,
        status: amountCents === 0 ? "paid" : "pending",
        lastPaymentId: "",
        notes: currentPurchase.notes || "",
        createdAt: serverTimestamp(),
        createdBy: currentUser.uid,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      return true;
    });

    setMessage(
      confirmed
        ? "Compra confirmada; estoque atualizado sem duplicar entradas."
        : "Esta compra já estava confirmada; o estoque não foi alterado novamente.",
      "success",
    );
  } catch (error) {
    setMessage(`Não foi possível confirmar a compra: ${error.message}`, "error");
  }
}

supplierForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = new FormData(supplierForm);
  const supplierId = String(values.get("supplierId"));
  const data = {
    name: String(values.get("name")).trim(),
    taxId: String(values.get("taxId")).trim(),
    phone: String(values.get("phone")).trim(),
    whatsapp: String(values.get("whatsapp")).trim(),
    email: String(values.get("email")).trim(),
    address: String(values.get("address")).trim(),
    notes: String(values.get("notes")).trim(),
  };
  const button = document.querySelector("#save-supplier");
  button.disabled = true;
  try {
    if (supplierId) {
      await updateDoc(documentRef("suppliers", supplierId), {
        ...data,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage("Fornecedor atualizado.", "success");
    } else {
      await setDoc(doc(collectionRef("suppliers")), {
        ...data,
        createdAt: serverTimestamp(),
        createdBy: currentUser.uid,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage("Fornecedor cadastrado.", "success");
    }
    resetSupplierForm();
  } catch (error) {
    setMessage(`Não foi possível salvar o fornecedor: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#cancel-supplier-edit").addEventListener("click", resetSupplierForm);
document.querySelector("#add-purchase-line").addEventListener("click", addPurchaseLine);
purchaseFilter.addEventListener("change", renderPurchases);

purchaseForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = purchaseForm.querySelector('button[type="submit"]');
  const supplier = suppliers.find((entry) => entry.id === supplierSelect.value);
  if (!supplier) {
    setMessage("Selecione um fornecedor válido.", "error");
    return;
  }

  let items;
  try {
    items = readPurchaseLines();
  } catch (error) {
    setMessage(error.message, "error");
    return;
  }
  const values = new FormData(purchaseForm);
  const total = items.reduce((sum, item) => sum + item.subtotal, 0);
  button.disabled = true;
  try {
    await setDoc(doc(collectionRef("purchases")), {
      supplierId: supplier.id,
      supplierName: supplier.name,
      items,
      total,
      purchaseDate: String(values.get("purchaseDate")),
      dueDate: String(values.get("dueDate")),
      notes: String(values.get("notes")).trim(),
      status: "draft",
      createdAt: serverTimestamp(),
      createdBy: currentUser.uid,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.uid,
    });
    purchaseForm.reset();
    purchaseLines.replaceChildren();
    document.querySelector("#purchase-date").value = localDateString();
    document.querySelector("#purchase-due-date").value = String(values.get("dueDate"));
    addPurchaseLine();
    setMessage("Compra salva como pendente. Confirme-a para lançar as entradas no estoque.", "success");
  } catch (error) {
    setMessage(`Não foi possível salvar a compra: ${error.message}`, "error");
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
      document.querySelector("#purchase-date").value = localDateString();
      document.querySelector("#purchase-due-date").value = localDateString();

      stopListeners.push(
        onSnapshot(
          collectionRef("financeEntries"),
          (snapshot) => {
            financeEntries = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
            renderSuppliers();
            markSourceLoaded("financeEntries");
          },
          (error) => showError(`Falha ao carregar saldos financeiros: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("suppliers"),
          (snapshot) => {
            suppliers = snapshot.docs
              .map((supplier) => ({ id: supplier.id, ...supplier.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            renderSuppliers();
            markSourceLoaded("suppliers");
          },
          (error) => showError(`Falha ao carregar fornecedores: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("products"),
          (snapshot) => {
            products = snapshot.docs
              .map((product) => ({ id: product.id, ...product.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            refreshPurchaseProductOptions();
            markSourceLoaded("products");
          },
          (error) => showError(`Falha ao carregar produtos: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("purchases"),
          (snapshot) => {
            purchases = snapshot.docs
              .map((purchase) => ({ id: purchase.id, ...purchase.data() }))
              .sort((first, second) => second.purchaseDate.localeCompare(first.purchaseDate));
            renderSuppliers();
            markSourceLoaded("purchases");
          },
          (error) => showError(`Falha ao carregar compras: ${error.message}`),
        ),
      );
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

window.addEventListener("pagehide", stopDataListeners);
