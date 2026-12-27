import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#employees-loading");
const content = document.querySelector("#employees-content");
const errorPanel = document.querySelector("#employees-error");
const errorMessage = document.querySelector("#employees-error-message");
const message = document.querySelector("#employees-message");
const employeeForm = document.querySelector("#employee-form");
const employeeRows = document.querySelector("#employee-rows");
const historyRows = document.querySelector("#employee-history-rows");
const searchInput = document.querySelector("#employee-search");
const statusFilter = document.querySelector("#employee-status-filter");
const historyFilter = document.querySelector("#employee-history-filter");
const signOutButton = document.querySelector("#employees-sign-out");

const stopListeners = [];
const loadedSources = new Set();
const FIELD_LABELS = {
  name: "nome",
  cpf: "CPF",
  role: "cargo",
  admissionDate: "data de admissão",
  phone: "telefone",
  email: "e-mail",
  monthlySalaryCents: "salário",
  schedule: "jornada",
  weeklyMinutes: "carga horária semanal",
};
let companyId;
let currentUser;
let employees = [];
let history = [];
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

function money(cents) {
  if (!Number.isInteger(cents)) {
    return "—";
  }
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function dateTime(value) {
  if (!value || typeof value.toDate !== "function") {
    return "—";
  }
  return value.toDate().toLocaleString("pt-BR");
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

function addOption(select, value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.append(option);
}

function renderHistoryFilter() {
  const selected = historyFilter.value;
  historyFilter.replaceChildren();
  addOption(historyFilter, "", "Todos");
  for (const employee of employees) {
    addOption(historyFilter, employee.id, employee.name);
  }
  if (employees.some((employee) => employee.id === selected)) {
    historyFilter.value = selected;
  }
}

function renderEmployees() {
  const search = searchInput.value.trim().toLocaleLowerCase("pt-BR");
  const selectedStatus = statusFilter.value;
  const visible = employees.filter((employee) => {
    const matchesStatus = !selectedStatus || employee.status === selectedStatus;
    const searchable = [employee.name, employee.cpf, employee.role]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("pt-BR");
    return matchesStatus && (!search || searchable.includes(search));
  });
  const activeCount = employees.filter((employee) => employee.status === "active").length;
  document.querySelector("#employee-total").textContent = String(employees.length);
  document.querySelector("#employee-active").textContent = String(activeCount);
  document.querySelector("#employee-inactive").textContent = String(employees.length - activeCount);
  document.querySelector("#employee-count").textContent =
    `${employees.length} ${employees.length === 1 ? "registro" : "registros"}`;
  document.querySelector("#employees-empty").hidden = visible.length > 0;
  employeeRows.replaceChildren();

  for (const employee of visible) {
    const row = document.createElement("tr");
    const employeeCell = document.createElement("td");
    const name = document.createElement("strong");
    name.className = "table-product-name";
    name.textContent = employee.name;
    const cpf = document.createElement("span");
    cpf.className = "table-secondary-text";
    cpf.textContent = employee.cpf || "CPF não informado";
    const role = document.createElement("span");
    role.className = "table-secondary-text";
    role.textContent = employee.role || "Cargo não informado";
    employeeCell.append(name, role, cpf);

    const contact = [employee.phone, employee.email].filter(Boolean).join(" · ");
    const contactCell = document.createElement("td");
    contactCell.textContent = [contact || "Sem contato", `Admissão: ${formatDate(employee.admissionDate)}`].join("\n");
    contactCell.className = "employee-contact-cell";

    const hours = Number.isInteger(employee.weeklyMinutes)
      ? new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(employee.weeklyMinutes / 60)
      : "—";
    const scheduleText = [employee.schedule || "Jornada não informada", `${hours} h/semana`].join(" · ");
    const statusCell = document.createElement("td");
    const statusBadge = document.createElement("span");
    statusBadge.className = employee.status === "active"
      ? "stock-badge"
      : "stock-badge stock-badge-pending";
    statusBadge.textContent = employee.status === "active" ? "Ativo" : "Desligado";
    statusCell.append(statusBadge);

    const actionsCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "table-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "text-button";
    editButton.textContent = "Editar";
    editButton.addEventListener("click", () => editEmployee(employee));
    const statusButton = document.createElement("button");
    statusButton.type = "button";
    statusButton.className = employee.status === "active"
      ? "text-button text-button-danger"
      : "text-button";
    statusButton.textContent = employee.status === "active" ? "Desligar" : "Reativar";
    statusButton.addEventListener("click", () => changeEmployeeStatus(employee));
    actions.append(editButton, statusButton);
    actionsCell.append(actions);

    row.append(
      employeeCell,
      contactCell,
      textCell(money(employee.monthlySalaryCents)),
      textCell(scheduleText),
      statusCell,
      actionsCell,
    );
    employeeRows.append(row);
  }
  renderHistoryFilter();
  renderEmployeeHistory();
}

function renderEmployeeHistory() {
  const selectedEmployee = historyFilter.value;
  const visible = history.filter(
    (event) => !selectedEmployee || event.employeeId === selectedEmployee,
  );
  historyRows.replaceChildren();
  document.querySelector("#employee-history-empty").hidden = visible.length > 0;
  for (const event of visible) {
    const changedFields = Array.isArray(event.changedFields)
      ? event.changedFields.map((field) => FIELD_LABELS[field] || field).join(", ")
      : "—";
    const action = event.action === "created"
      ? "Cadastro"
      : event.action === "status_changed"
        ? "Situação alterada"
        : "Edição";
    const row = document.createElement("tr");
    row.append(
      textCell(dateTime(event.createdAt)),
      textCell(event.employeeName),
      textCell(action),
      textCell(event.summary),
      textCell(changedFields || "—"),
    );
    historyRows.append(row);
  }
}

function collectEmployeeFormValues() {
  const values = new FormData(employeeForm);
  const rawSalary = String(values.get("monthlySalary")).trim();
  const rawHours = String(values.get("weeklyHours")).trim();
  const salary = rawSalary === "" ? null : Number(rawSalary);
  const hours = rawHours === "" ? null : Number(rawHours);
  if (salary !== null && (!Number.isFinite(salary) || salary < 0 || !Number.isSafeInteger(Math.round(salary * 100)))) {
    throw new Error("Informe um salário mensal válido, igual ou maior que zero.");
  }
  if (hours !== null && (!Number.isFinite(hours) || hours < 0 || hours > 168 || !Number.isInteger(hours * 60))) {
    throw new Error("A carga horária semanal precisa ser entre 0 e 168 horas, em incrementos de 15 minutos.");
  }
  return {
    name: String(values.get("name")).trim(),
    cpf: String(values.get("cpf")).trim(),
    role: String(values.get("role")).trim(),
    admissionDate: String(values.get("admissionDate")),
    phone: String(values.get("phone")).trim(),
    email: String(values.get("email")).trim(),
    monthlySalaryCents: salary === null ? null : Math.round(salary * 100),
    schedule: String(values.get("schedule")).trim(),
    weeklyMinutes: hours === null ? null : Math.round(hours * 60),
  };
}

function resetEmployeeForm() {
  employeeForm.reset();
  employeeForm.elements.employeeId.value = "";
  document.querySelector("#employee-form-title").textContent = "Novo funcionário";
  document.querySelector("#save-employee").textContent = "Cadastrar funcionário";
  document.querySelector("#cancel-employee-edit").hidden = true;
}

function editEmployee(employee) {
  employeeForm.elements.employeeId.value = employee.id;
  employeeForm.elements.name.value = employee.name;
  employeeForm.elements.cpf.value = employee.cpf;
  employeeForm.elements.role.value = employee.role;
  employeeForm.elements.admissionDate.value = employee.admissionDate;
  employeeForm.elements.phone.value = employee.phone;
  employeeForm.elements.email.value = employee.email;
  employeeForm.elements.monthlySalary.value =
    employee.monthlySalaryCents == null ? "" : (employee.monthlySalaryCents / 100).toFixed(2);
  employeeForm.elements.schedule.value = employee.schedule;
  employeeForm.elements.weeklyHours.value =
    employee.weeklyMinutes == null ? "" : String(employee.weeklyMinutes / 60);
  document.querySelector("#employee-form-title").textContent = "Editar funcionário";
  document.querySelector("#save-employee").textContent = "Salvar alterações";
  document.querySelector("#cancel-employee-edit").hidden = false;
  document.querySelector("#employee-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
}

function createHistoryEvent(employeeId, employeeName, action, summary, changedFields) {
  return {
    employeeId,
    employeeName,
    action,
    summary,
    changedFields,
    createdAt: serverTimestamp(),
    createdBy: currentUser.uid,
  };
}

async function saveEmployee(event) {
  event.preventDefault();
  let data;
  try {
    data = collectEmployeeFormValues();
  } catch (error) {
    setMessage(error.message, "error");
    return;
  }
  if (!data.name) {
    setMessage("O nome do funcionário é obrigatório.", "error");
    return;
  }
  const employeeId = String(employeeForm.elements.employeeId.value);
  const employeeRef = employeeId
    ? documentRef("employees", employeeId)
    : doc(collectionRef("employees"));
  const historyRef = doc(collectionRef("employeeHistory"));
  const submitButton = document.querySelector("#save-employee");
  submitButton.disabled = true;
  try {
    const result = await runTransaction(db, async (transaction) => {
      if (!employeeId) {
        transaction.set(employeeRef, {
          ...data,
          status: "active",
          statusChangedAt: serverTimestamp(),
          lastHistoryId: historyRef.id,
          createdAt: serverTimestamp(),
          createdBy: currentUser.uid,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.uid,
        });
        transaction.set(
          historyRef,
          createHistoryEvent(employeeRef.id, data.name, "created", "Cadastro inicial.", Object.keys(data)),
        );
        return "created";
      }

      const snapshot = await transaction.get(employeeRef);
      if (!snapshot.exists()) {
        throw new Error("Este funcionário não existe mais.");
      }
      const current = snapshot.data();
      const changedFields = Object.keys(data).filter((key) => data[key] !== current[key]);
      if (changedFields.length === 0) {
        return "unchanged";
      }
      transaction.update(employeeRef, {
        ...data,
        lastHistoryId: historyRef.id,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      transaction.set(
        historyRef,
        createHistoryEvent(
          employeeId,
          data.name,
          "updated",
          "Dados cadastrais atualizados.",
          changedFields,
        ),
      );
      return "updated";
    });
    resetEmployeeForm();
    setMessage(
      result === "unchanged"
        ? "Nenhuma alteração foi feita."
        : result === "created"
          ? "Funcionário cadastrado. Nenhum acesso de login foi criado."
          : "Dados do funcionário atualizados.",
      result === "unchanged" ? "info" : "success",
    );
  } catch (error) {
    setMessage(`Não foi possível salvar o funcionário: ${error.message}`, "error");
  } finally {
    submitButton.disabled = false;
  }
}

async function changeEmployeeStatus(employee) {
  const nextStatus = employee.status === "active" ? "inactive" : "active";
  const statusLabel = nextStatus === "inactive" ? "desligar" : "reativar";
  if (!window.confirm(`Deseja ${statusLabel} ${employee.name}? O registro permanecerá no histórico.`)) {
    return;
  }
  setMessage(`${nextStatus === "inactive" ? "Desligando" : "Reativando"} ${employee.name}...`);
  try {
    const changed = await runTransaction(db, async (transaction) => {
      const employeeRef = documentRef("employees", employee.id);
      const snapshot = await transaction.get(employeeRef);
      if (!snapshot.exists()) {
        throw new Error("Este funcionário não existe mais.");
      }
      const current = snapshot.data();
      if (current.status === nextStatus) {
        return false;
      }
      const historyRef = doc(collectionRef("employeeHistory"));
      transaction.update(employeeRef, {
        status: nextStatus,
        statusChangedAt: serverTimestamp(),
        lastHistoryId: historyRef.id,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      });
      transaction.set(
        historyRef,
        createHistoryEvent(
          employee.id,
          current.name,
          "status_changed",
          nextStatus === "inactive" ? "Funcionário desligado." : "Funcionário reativado.",
          ["status"],
        ),
      );
      return true;
    });
    setMessage(
      changed
        ? `Situação de ${employee.name} atualizada.`
        : "A situação já havia sido atualizada em outra sessão.",
      changed ? "success" : "info",
    );
  } catch (error) {
    setMessage(`Não foi possível alterar a situação: ${error.message}`, "error");
  }
}

employeeForm.addEventListener("submit", saveEmployee);
document.querySelector("#cancel-employee-edit").addEventListener("click", resetEmployeeForm);
searchInput.addEventListener("input", renderEmployees);
statusFilter.addEventListener("change", renderEmployees);
historyFilter.addEventListener("change", renderEmployeeHistory);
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
      stopListeners.push(
        onSnapshot(
          collectionRef("employees"),
          (snapshot) => {
            employees = snapshot.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
            renderEmployees();
            markSourceLoaded("employees");
          },
          (error) => showError(`Falha ao carregar funcionários: ${error.message}`),
        ),
        onSnapshot(
          query(collectionRef("employeeHistory"), orderBy("createdAt", "desc"), limit(100)),
          (snapshot) => {
            history = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
            renderEmployeeHistory();
            markSourceLoaded("employeeHistory");
          },
          (error) => showError(`Falha ao carregar o histórico de alterações: ${error.message}`),
        ),
      );
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

window.addEventListener("pagehide", stopDataListeners);
