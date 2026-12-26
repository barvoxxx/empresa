import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  limit,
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

const loading = document.querySelector("#products-loading");
const content = document.querySelector("#products-content");
const errorPanel = document.querySelector("#products-error");
const errorMessage = document.querySelector("#products-error-message");
const message = document.querySelector("#products-message");
const categoryMessage = document.querySelector("#category-message");
const productForm = document.querySelector("#product-form");
const categoryForm = document.querySelector("#category-form");
const stockForm = document.querySelector("#stock-form");
const productRows = document.querySelector("#product-rows");
const movementRows = document.querySelector("#movement-rows");
const categoryList = document.querySelector("#category-list");
const lowStockList = document.querySelector("#low-stock-list");
const productCategorySelect = document.querySelector("#product-category");
const categoryFilter = document.querySelector("#category-filter");
const stockProductSelect = document.querySelector("#stock-product");
const movementFilter = document.querySelector("#movement-filter");
const searchInput = document.querySelector("#product-search");
const signOutButton = document.querySelector("#products-sign-out");
const cancelEditButton = document.querySelector("#cancel-product-edit");

let companyId;
let currentUser;
let products = [];
let categories = [];
let movements = [];
const loadedSources = new Set();
const stopListeners = [];
let hasFatalError = false;

function setMessage(element, text, type = "info") {
  element.textContent = text;
  element.dataset.type = type;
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

function normalizeName(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("pt-BR");
}

function optionalNumber(value) {
  const normalized = String(value).trim();
  return normalized === "" ? null : Number(normalized);
}

function money(value) {
  if (typeof value !== "number") {
    return "—";
  }
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function formatDate(value) {
  if (!value || typeof value.toDate !== "function") {
    return "—";
  }
  return value.toDate().toLocaleString("pt-BR");
}

function textCell(text) {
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

function renderCategoryOptions() {
  const selectedProductCategory = productCategorySelect.value;
  const selectedFilter = categoryFilter.value;
  const selectedStockProduct = stockProductSelect.value;
  const selectedMovementFilter = movementFilter.value;

  productCategorySelect.replaceChildren();
  appendOption(productCategorySelect, "", "Sem categoria");
  categoryFilter.replaceChildren();
  appendOption(categoryFilter, "", "Todas as categorias");
  stockProductSelect.replaceChildren();
  appendOption(stockProductSelect, "", "Selecione um produto");
  movementFilter.replaceChildren();
  appendOption(movementFilter, "", "Todos os produtos");

  for (const category of categories) {
    appendOption(productCategorySelect, category.id, category.name);
    appendOption(categoryFilter, category.id, category.name);
  }
  for (const product of products) {
    appendOption(stockProductSelect, product.id, product.name);
    appendOption(movementFilter, product.id, product.name);
  }

  if ([...productCategorySelect.options].some((option) => option.value === selectedProductCategory)) {
    productCategorySelect.value = selectedProductCategory;
  }
  if ([...categoryFilter.options].some((option) => option.value === selectedFilter)) {
    categoryFilter.value = selectedFilter;
  }
  if ([...stockProductSelect.options].some((option) => option.value === selectedStockProduct)) {
    stockProductSelect.value = selectedStockProduct;
  }
  if ([...movementFilter.options].some((option) => option.value === selectedMovementFilter)) {
    movementFilter.value = selectedMovementFilter;
  }
}

function renderCategories() {
  categoryList.replaceChildren();
  document.querySelector("#categories-empty").hidden = categories.length > 0;
  for (const category of categories) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = category.name;
    const actions = document.createElement("div");
    actions.className = "category-actions";

    const renameButton = document.createElement("button");
    renameButton.type = "button";
    renameButton.className = "text-button";
    renameButton.textContent = "Renomear";
    renameButton.addEventListener("click", async () => {
      const nextName = window.prompt("Novo nome da categoria:", category.name)?.trim();
      if (!nextName || nextName === category.name) {
        return;
      }
      if (categories.some((entry) => entry.id !== category.id && entry.normalizedName === normalizeName(nextName))) {
        setMessage(categoryMessage, "Já existe uma categoria com esse nome.", "error");
        return;
      }
      try {
        await updateDoc(documentRef("categories", category.id), {
          name: nextName,
          normalizedName: normalizeName(nextName),
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.uid,
        });
        setMessage(categoryMessage, "Categoria atualizada.", "success");
      } catch (error) {
        setMessage(categoryMessage, `Não foi possível renomear a categoria: ${error.message}`, "error");
      }
    });

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "text-button text-button-danger";
    deleteButton.textContent = "Excluir";
    deleteButton.addEventListener("click", async () => {
      if (products.some((product) => product.categoryId === category.id)) {
        setMessage(categoryMessage, "A categoria está vinculada a produtos. Edite esses produtos antes de excluí-la.", "error");
        return;
      }
      if (!window.confirm(`Excluir a categoria ${category.name}?`)) {
        return;
      }
      try {
        await deleteDoc(documentRef("categories", category.id));
        setMessage(categoryMessage, "Categoria excluída.", "success");
      } catch (error) {
        setMessage(categoryMessage, `Não foi possível excluir a categoria: ${error.message}`, "error");
      }
    });

    actions.append(renameButton, deleteButton);
    item.append(name, actions);
    categoryList.append(item);
  }
  renderCategoryOptions();
  renderProducts();
}

function renderProducts() {
  const categoryById = new Map(categories.map((category) => [category.id, category.name]));
  const search = searchInput.value.trim().toLocaleLowerCase("pt-BR");
  const selectedCategory = categoryFilter.value;
  const visibleProducts = products.filter((product) => {
    const matchesCategory = !selectedCategory || product.categoryId === selectedCategory;
    const searchable = [product.name, product.code, product.description]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("pt-BR");
    return matchesCategory && (!search || searchable.includes(search));
  });

  productRows.replaceChildren();
  document.querySelector("#product-count").textContent =
    `${products.length} ${products.length === 1 ? "produto" : "produtos"}`;
  document.querySelector("#products-empty").hidden = visibleProducts.length > 0;

  for (const product of visibleProducts) {
    const row = document.createElement("tr");
    const productCell = document.createElement("td");
    const name = document.createElement("strong");
    name.className = "table-product-name";
    name.textContent = product.name;
    const code = document.createElement("span");
    code.className = "table-secondary-text";
    code.textContent = product.code || "Sem código";
    const details = document.createElement("details");
    details.className = "product-details";
    const summary = document.createElement("summary");
    summary.textContent = "Detalhes";
    const detailsText = document.createElement("span");
    detailsText.textContent = [
      product.description,
      product.costPrice != null ? `Custo: ${money(product.costPrice)}` : "",
      product.brand ? `Marca: ${product.brand}` : "",
      product.unit ? `Unidade: ${product.unit}` : "",
      product.supplierName ? `Fornecedor: ${product.supplierName}` : "",
      `Cadastrado: ${formatDate(product.createdAt)}`,
    ].filter(Boolean).join(" · ");
    details.append(summary, detailsText);
    productCell.append(name, code, details);

    const categoryName = categoryById.get(product.categoryId) || product.categoryName || "Sem categoria";
    const categoryCell = textCell(categoryName);
    const salePriceCell = textCell(money(product.salePrice));
    const stockCell = document.createElement("td");
    stockCell.textContent = `${product.stock}${product.unit ? ` ${product.unit}` : ""}`;
    const statusCell = document.createElement("td");
    const isLow = Number.isInteger(product.minStock) && product.stock <= product.minStock;
    const status = document.createElement("span");
    status.className = isLow ? "stock-badge stock-badge-low" : "stock-badge";
    status.textContent = isLow ? `Baixo (mín. ${product.minStock})` : "Normal";
    statusCell.append(status);

    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "text-button";
    editButton.textContent = "Editar";
    editButton.addEventListener("click", () => editProduct(product));
    const moveButton = document.createElement("button");
    moveButton.type = "button";
    moveButton.className = "text-button";
    moveButton.textContent = "Movimentar";
    moveButton.addEventListener("click", () => {
      stockProductSelect.value = product.id;
      document.querySelector("#stock-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "text-button text-button-danger";
    deleteButton.textContent = "Excluir";
    deleteButton.addEventListener("click", async () => {
      if (product.stock !== 0) {
        setMessage(message, "Para preservar o controle do inventário, registre a saída do estoque antes de excluir o produto.", "error");
        return;
      }
      if (!window.confirm(`Excluir o produto ${product.name}? O histórico de movimentações será mantido.`)) {
        return;
      }
      try {
        await deleteDoc(documentRef("products", product.id));
        setMessage(message, "Produto excluído. O histórico de estoque foi preservado.", "success");
      } catch (error) {
        setMessage(message, `Não foi possível excluir o produto: ${error.message}`, "error");
      }
    });
    actions.append(editButton, moveButton, deleteButton);
    actionsCell.append(actions);
    row.append(productCell, categoryCell, salePriceCell, stockCell, statusCell, actionsCell);
    productRows.append(row);
  }

  renderCategoryOptions();
  renderLowStock();
  renderMovements();
}

function renderLowStock() {
  const lowStockProducts = products.filter(
    (product) => Number.isInteger(product.minStock) && product.stock <= product.minStock,
  );
  lowStockList.replaceChildren();
  document.querySelector("#low-stock-count").textContent =
    `${lowStockProducts.length} ${lowStockProducts.length === 1 ? "item" : "itens"}`;
  document.querySelector("#low-stock-empty").hidden = lowStockProducts.length > 0;
  for (const product of lowStockProducts) {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = product.name;
    const amount = document.createElement("span");
    amount.textContent = `Atual: ${product.stock} · Mínimo: ${product.minStock}`;
    item.append(name, amount);
    lowStockList.append(item);
  }
}

function renderMovements() {
  const selectedProduct = movementFilter.value;
  const visibleMovements = movements.filter(
    (movement) => !selectedProduct || movement.productId === selectedProduct,
  );
  movementRows.replaceChildren();
  document.querySelector("#movements-empty").hidden = visibleMovements.length > 0;
  for (const movement of visibleMovements) {
    const row = document.createElement("tr");
    row.append(
      textCell(formatDate(movement.createdAt)),
      textCell(movement.productName),
      textCell(movement.type === "entry" ? "Entrada" : "Saída"),
      textCell(String(movement.quantity)),
      textCell(String(movement.stockAfter)),
      textCell(movement.reason || "—"),
    );
    movementRows.append(row);
  }
}

function resetProductForm() {
  productForm.reset();
  productForm.elements.productId.value = "";
  document.querySelector("#product-form-title").textContent = "Novo produto";
  document.querySelector("#save-product").textContent = "Cadastrar produto";
  cancelEditButton.hidden = true;
}

function editProduct(product) {
  productForm.elements.productId.value = product.id;
  productForm.elements.name.value = product.name;
  productForm.elements.code.value = product.code;
  productForm.elements.categoryId.value = product.categoryId;
  productForm.elements.brand.value = product.brand;
  productForm.elements.unit.value = product.unit;
  productForm.elements.supplierName.value = product.supplierName;
  productForm.elements.costPrice.value = product.costPrice ?? "";
  productForm.elements.salePrice.value = product.salePrice ?? "";
  productForm.elements.minStock.value = product.minStock ?? "";
  productForm.elements.description.value = product.description;
  document.querySelector("#product-form-title").textContent = "Editar produto";
  document.querySelector("#save-product").textContent = "Salvar alterações";
  cancelEditButton.hidden = false;
  document.querySelector("#product-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
}

productForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = document.querySelector("#save-product");
  const form = new FormData(productForm);
  const productId = String(form.get("productId"));
  const categoryId = String(form.get("categoryId"));
  const category = categories.find((entry) => entry.id === categoryId);
  const data = {
    name: String(form.get("name")).trim(),
    code: String(form.get("code")).trim(),
    description: String(form.get("description")).trim(),
    categoryId,
    categoryName: category?.name || "",
    brand: String(form.get("brand")).trim(),
    unit: String(form.get("unit")).trim(),
    costPrice: optionalNumber(form.get("costPrice")),
    salePrice: optionalNumber(form.get("salePrice")),
    minStock: optionalNumber(form.get("minStock")),
    supplierName: String(form.get("supplierName")).trim(),
  };
  submitButton.disabled = true;
  try {
    if (productId) {
      await updateDoc(documentRef("products", productId), {
        ...data,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage(message, "Produto atualizado.", "success");
    } else {
      const productRef = doc(collectionRef("products"));
      await setDoc(productRef, {
        ...data,
        stock: 0,
        lastMovementId: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      setMessage(message, "Produto cadastrado. Registre uma entrada para informar o estoque inicial.", "success");
    }
    resetProductForm();
  } catch (error) {
    setMessage(message, `Não foi possível salvar o produto: ${error.message}`, "error");
  } finally {
    submitButton.disabled = false;
  }
});

cancelEditButton.addEventListener("click", resetProductForm);
searchInput.addEventListener("input", renderProducts);
categoryFilter.addEventListener("change", renderProducts);
movementFilter.addEventListener("change", renderMovements);

categoryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = String(new FormData(categoryForm).get("name")).trim();
  const normalizedName = normalizeName(name);
  if (categories.some((category) => category.normalizedName === normalizedName)) {
    setMessage(categoryMessage, "Já existe uma categoria com esse nome.", "error");
    return;
  }

  const submitButton = categoryForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    await setDoc(doc(collectionRef("categories")), {
      name,
      normalizedName,
      createdAt: serverTimestamp(),
      createdBy: currentUser.uid,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.uid,
    });
    categoryForm.reset();
    setMessage(categoryMessage, "Categoria criada.", "success");
  } catch (error) {
    setMessage(categoryMessage, `Não foi possível criar a categoria: ${error.message}`, "error");
  } finally {
    submitButton.disabled = false;
  }
});

stockForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(stockForm);
  const productId = String(form.get("productId"));
  const type = String(form.get("type"));
  const quantity = Number(form.get("quantity"));
  const reason = String(form.get("reason")).trim();
  const submitButton = stockForm.querySelector('button[type="submit"]');
  const product = products.find((entry) => entry.id === productId);
  if (!product) {
    setMessage(message, "Selecione um produto válido.", "error");
    return;
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    setMessage(message, "A quantidade deve ser um número inteiro maior que zero.", "error");
    return;
  }

  submitButton.disabled = true;
  const movementRef = doc(collectionRef("stockMovements"));
  try {
    await runTransaction(db, async (transaction) => {
      const productRef = documentRef("products", productId);
      const productSnapshot = await transaction.get(productRef);
      if (!productSnapshot.exists()) {
        throw new Error("O produto não existe mais.");
      }
      const currentProduct = productSnapshot.data();
      const stockBefore = currentProduct.stock;
      const stockAfter = type === "entry" ? stockBefore + quantity : stockBefore - quantity;
      if (stockAfter < 0) {
        throw new Error("A saída não pode ser maior que o estoque disponível.");
      }

      transaction.update(productRef, {
        stock: stockAfter,
        lastMovementId: movementRef.id,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      transaction.set(movementRef, {
        productId,
        productName: currentProduct.name,
        type,
        quantity,
        reason,
        stockBefore,
        stockAfter,
        createdAt: serverTimestamp(),
        createdBy: currentUser.uid,
      });
    });
    stockForm.reset();
    setMessage(message, "Movimentação registrada e estoque atualizado.", "success");
  } catch (error) {
    setMessage(message, `Não foi possível registrar a movimentação: ${error.message}`, "error");
  } finally {
    submitButton.disabled = false;
  }
});

signOutButton.addEventListener("click", async () => {
  signOutButton.disabled = true;
  try {
    await signOut(auth);
    window.location.replace("login.html");
  } catch (error) {
    setMessage(message, `Não foi possível encerrar a sessão: ${error.message}`, "error");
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

      stopListeners.push(
        onSnapshot(
          collectionRef("categories"),
          (snapshot) => {
            categories = snapshot.docs
              .map((category) => ({ id: category.id, ...category.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            renderCategories();
            markSourceLoaded("categories");
          },
          (error) => showError(`Falha ao carregar categorias: ${error.message}`),
        ),
        onSnapshot(
          collectionRef("products"),
          (snapshot) => {
            products = snapshot.docs
              .map((product) => ({ id: product.id, ...product.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            renderCategoryOptions();
            renderProducts();
            markSourceLoaded("products");
          },
          (error) => showError(`Falha ao carregar produtos: ${error.message}`),
        ),
        onSnapshot(
          query(collectionRef("stockMovements"), orderBy("createdAt", "desc"), limit(100)),
          (snapshot) => {
            movements = snapshot.docs.map((movement) => ({ id: movement.id, ...movement.data() }));
            renderMovements();
            markSourceLoaded("movements");
          },
          (error) => showError(`Falha ao carregar movimentações: ${error.message}`),
        ),
      );
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

window.addEventListener("pagehide", stopDataListeners);
