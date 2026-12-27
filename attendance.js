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
  where,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#attendance-loading");
const content = document.querySelector("#attendance-content");
const errorPanel = document.querySelector("#attendance-error");
const errorMessage = document.querySelector("#attendance-error-message");
const message = document.querySelector("#attendance-message");
const form = document.querySelector("#attendance-form");
const employeeSelect = document.querySelector("#attendance-employee");
const dayFilter = document.querySelector("#attendance-day-filter");
const monthFilter = document.querySelector("#attendance-month-filter");
const rows = document.querySelector("#attendance-rows");
const historyRows = document.querySelector("#attendance-history-rows");
const balanceRows = document.querySelector("#attendance-balance-rows");
const signOutButton = document.querySelector("#attendance-sign-out");
const stopListeners = [];
const loadedSources = new Set();
const FIELD_LABELS = {
  employeeId: "funcionário",
  employeeName: "nome registrado",
  workDate: "data",
  status: "situação",
  punches: "marcações",
  expectedStart: "início previsto",
  expectedMinutes: "horas previstas",
  notes: "observações",
};
let companyId;
let currentUser;
let employees = [];
let attendanceRecords = [];
let attendanceHistory = [];
let hasFatalError = false;
let stopAttendanceListener;

function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function collectionRef(name) {
  return collection(db, "companies", companyId, name);
}

function documentRef(name, id) {
  return doc(db, "companies", companyId, name, id);
}

function setMessage(text, type = "info") {
  message.textContent = text;
  message.dataset.type = type;
}

function stopDataListeners() {
  while (stopListeners.length > 0) stopListeners.pop()();
  if (stopAttendanceListener) {
    stopAttendanceListener();
    stopAttendanceListener = undefined;
  }
}

function showError(text) {
  hasFatalError = true;
  stopDataListeners();
  loading.hidden = true;
  content.hidden = true;
  errorPanel.hidden = false;
  errorMessage.textContent = text;
}

function markLoaded(source) {
  loadedSources.add(source);
  if (loadedSources.size === 3 && !hasFatalError) {
    loading.hidden = true;
    content.hidden = false;
  }
}

function employeeName(employeeId) {
  return employees.find((employee) => employee.id === employeeId)?.name || "Funcionário removido";
}

function parseTime(value) {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function formatMinutes(minutes) {
  if (!Number.isInteger(minutes)) return "—";
  const sign = minutes < 0 ? "−" : "";
  const absolute = Math.abs(minutes);
  return `${sign}${Math.floor(absolute / 60)}h ${String(absolute % 60).padStart(2, "0")}m`;
}

function calculate(record) {
  if (record.status === "absence") {
    return {
      complete: true,
      worked: 0,
      difference: Number.isInteger(record.expectedMinutes) ? -record.expectedMinutes : null,
      delay: null,
    };
  }
  const punches = record.punches;
  const entry = parseTime(punches.entry);
  const breakStart = parseTime(punches.breakStart);
  const breakEnd = parseTime(punches.breakEnd);
  const exit = parseTime(punches.exit);
  const hasAnyBreak = Boolean(punches.breakStart || punches.breakEnd);
  const complete = entry !== null && exit !== null && (!hasAnyBreak || (breakStart !== null && breakEnd !== null));
  let worked = null;
  if (complete) {
    worked = exit - entry;
    if (hasAnyBreak) worked -= breakEnd - breakStart;
  }
  const expectedStart = parseTime(record.expectedStart);
  const delay = entry !== null && expectedStart !== null && entry > expectedStart
    ? entry - expectedStart
    : 0;
  return {
    complete,
    worked,
    difference: complete && Number.isInteger(record.expectedMinutes)
      ? worked - record.expectedMinutes
      : null,
    delay,
  };
}

function renderEmployeeOptions() {
  const selected = employeeSelect.value;
  employeeSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = employees.length ? "Selecione um funcionário" : "Cadastre funcionários primeiro";
  employeeSelect.append(placeholder);
  for (const employee of employees) {
    const option = document.createElement("option");
    option.value = employee.id;
    option.textContent = `${employee.name}${employee.status === "inactive" ? " (desligado)" : ""}`;
    employeeSelect.append(option);
  }
  if (employees.some((employee) => employee.id === selected)) employeeSelect.value = selected;
}

function renderAttendance() {
  const date = dayFilter.value;
  const visible = attendanceRecords
    .filter((record) => record.workDate === date)
    .sort((first, second) => first.employeeName.localeCompare(second.employeeName, "pt-BR"));
  rows.replaceChildren();
  document.querySelector("#attendance-empty").hidden = visible.length > 0;
  document.querySelector("#attendance-count").textContent = String(visible.length);
  document.querySelector("#attendance-absences").textContent =
    String(visible.filter((record) => record.status === "absence").length);
  document.querySelector("#attendance-late").textContent =
    String(visible.filter((record) => calculate(record).delay > 0).length);
  document.querySelector("#attendance-incomplete").textContent =
    String(visible.filter((record) => !calculate(record).complete).length);

  for (const record of visible) {
    const metrics = calculate(record);
    const row = document.createElement("tr");
    const marks = record.status === "absence"
      ? "—"
      : [
          `Entrada: ${record.punches.entry || "—"}`,
          `Intervalo: ${record.punches.breakStart || "—"} / ${record.punches.breakEnd || "—"}`,
          `Saída: ${record.punches.exit || "—"}`,
        ].join("\n");
    const status = record.status === "absence" ? "Falta" : metrics.complete ? "Completo" : "Incompleto";
    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = record.status === "absence" ? "stock-badge stock-badge-pending" : "stock-badge";
    badge.textContent = status;
    statusCell.append(badge);
    const actions = document.createElement("td");
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "text-button";
    edit.textContent = "Corrigir";
    edit.addEventListener("click", () => editRecord(record));
    actions.append(edit);
    row.append(
      makeCell(record.employeeName),
      statusCell,
      makeCell(marks, "employee-contact-cell"),
      makeCell(metrics.complete ? formatMinutes(metrics.worked) : "Incompleto"),
      makeCell(metrics.difference === null ? "—" : formatMinutes(metrics.difference)),
      makeCell(metrics.delay === null ? "—" : formatMinutes(metrics.delay)),
      actions,
    );
    rows.append(row);
  }
  renderMonthlyBalance();
}

function makeCell(value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = value;
  if (className) cell.className = className;
  return cell;
}

function renderHistory() {
  historyRows.replaceChildren();
  document.querySelector("#attendance-history-empty").hidden = attendanceHistory.length > 0;
  for (const event of attendanceHistory) {
    const row = document.createElement("tr");
    const changedFields = Array.isArray(event.changedFields)
      ? event.changedFields.map((field) => FIELD_LABELS[field] || field).join(", ")
      : "—";
    row.append(
      makeCell(event.createdAt?.toDate?.().toLocaleString("pt-BR") || "—"),
      makeCell(event.employeeName),
      makeCell(event.workDate),
      makeCell(event.action === "created" ? "Registro" : "Correção"),
      makeCell(event.summary),
      makeCell(changedFields || "—"),
    );
    historyRows.append(row);
  }
}

function renderMonthlyBalance() {
  const balances = new Map();
  for (const record of attendanceRecords) {
    let summary = balances.get(record.employeeId);
    if (!summary) {
      summary = {
        employeeName: record.employeeName,
        daysWithBalance: 0,
        absences: 0,
        workedMinutes: 0,
        balanceMinutes: 0,
      };
      balances.set(record.employeeId, summary);
    }
    const metrics = calculate(record);
    if (record.status === "absence") summary.absences += 1;
    if (metrics.complete && metrics.worked !== null) summary.workedMinutes += metrics.worked;
    if (metrics.difference !== null) {
      summary.balanceMinutes += metrics.difference;
      summary.daysWithBalance += 1;
    }
  }
  balanceRows.replaceChildren();
  const summaries = Array.from(balances.values())
    .sort((first, second) => first.employeeName.localeCompare(second.employeeName, "pt-BR"));
  document.querySelector("#attendance-balance-empty").hidden = summaries.length > 0;
  for (const summary of summaries) {
    const row = document.createElement("tr");
    row.append(
      makeCell(summary.employeeName),
      makeCell(String(summary.daysWithBalance)),
      makeCell(String(summary.absences)),
      makeCell(formatMinutes(summary.workedMinutes)),
      makeCell(summary.daysWithBalance ? formatMinutes(summary.balanceMinutes) : "Sem parâmetro suficiente"),
    );
    balanceRows.append(row);
  }
}

function monthBounds(value) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start: `${match[1]}-${match[2]}-01`,
    end: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`,
  };
}

function subscribeAttendance() {
  if (stopAttendanceListener) stopAttendanceListener();
  const bounds = monthBounds(monthFilter.value);
  if (!bounds) {
    setMessage("Selecione um mês válido para consultar os registros.", "error");
    return;
  }
  stopAttendanceListener = onSnapshot(
    query(
      collectionRef("attendance"),
      where("workDate", ">=", bounds.start),
      where("workDate", "<", bounds.end),
      orderBy("workDate", "desc"),
    ),
    (snapshot) => {
      attendanceRecords = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }));
      markLoaded("attendance");
      renderAttendance();
    },
    (error) => showError(`Falha ao carregar os registros de ponto: ${error.message}`),
  );
}

function collectFormData() {
  const value = (name) => String(form.elements[name].value).trim();
  const status = value("status");
  const punches = {
    entry: status === "absence" ? "" : value("entry"),
    breakStart: status === "absence" ? "" : value("breakStart"),
    breakEnd: status === "absence" ? "" : value("breakEnd"),
    exit: status === "absence" ? "" : value("exit"),
  };
  const expectedHoursRaw = value("expectedHours");
  const expectedHours = expectedHoursRaw === "" ? null : Number(expectedHoursRaw);
  if (expectedHours !== null
      && (!Number.isFinite(expectedHours) || expectedHours < 0 || expectedHours > 24
        || !Number.isInteger(expectedHours * 60))) {
    throw new Error("Horas previstas devem ser entre 0 e 24, em incrementos de 15 minutos.");
  }
  for (const time of [punches.entry, punches.breakStart, punches.breakEnd, punches.exit, value("expectedStart")]) {
    if (time && parseTime(time) === null) throw new Error("Uma das marcações de horário é inválida.");
  }
  const entry = parseTime(punches.entry);
  const breakStart = parseTime(punches.breakStart);
  const breakEnd = parseTime(punches.breakEnd);
  const exit = parseTime(punches.exit);
  if (status === "present") {
    if ((breakStart !== null) !== (breakEnd !== null)) {
      throw new Error("Informe tanto a saída quanto o retorno do intervalo.");
    }
    if ((entry !== null && breakStart !== null && breakStart <= entry)
        || (breakStart !== null && breakEnd !== null && breakEnd <= breakStart)
        || (breakEnd !== null && exit !== null && exit <= breakEnd)
        || (entry !== null && exit !== null && breakStart === null && exit <= entry)) {
      throw new Error("Confira a sequência dos horários; as marcações devem ser crescentes no mesmo dia.");
    }
  }
  if (status === "absence" && !value("notes")) {
    throw new Error("Informe a justificativa da falta.");
  }
  if (!value("employeeId") || !value("workDate")) {
    throw new Error("Selecione um funcionário e uma data.");
  }
  return {
    employeeId: value("employeeId"),
    employeeName: employeeName(value("employeeId")),
    workDate: value("workDate"),
    status,
    punches,
    expectedStart: value("expectedStart"),
    expectedMinutes: expectedHours === null ? null : Math.round(expectedHours * 60),
    notes: value("notes"),
  };
}

function stableRecordId(employeeId, workDate) {
  return `${employeeId}_${workDate}`;
}

function resetForm() {
  form.reset();
  form.elements.recordId.value = "";
  form.elements.employeeId.disabled = false;
  form.elements.workDate.disabled = false;
  form.elements.changeReason.required = false;
  form.elements.changeReason.value = "";
  form.elements.notes.required = false;
  for (const name of ["entry", "breakStart", "breakEnd", "exit"]) {
    form.elements[name].disabled = false;
  }
  document.querySelector("#correction-reason-field").hidden = true;
  form.elements.workDate.value = dayFilter.value || localDateValue();
  document.querySelector("#attendance-form-title").textContent = "Novo registro diário";
  document.querySelector("#save-attendance").textContent = "Salvar registro";
  document.querySelector("#cancel-attendance-edit").hidden = true;
}

function editRecord(record) {
  form.elements.recordId.value = record.id;
  form.elements.employeeId.value = record.employeeId;
  form.elements.employeeId.disabled = true;
  form.elements.workDate.value = record.workDate;
  form.elements.workDate.disabled = true;
  form.elements.status.value = record.status;
  form.elements.entry.value = record.punches.entry;
  form.elements.breakStart.value = record.punches.breakStart;
  form.elements.breakEnd.value = record.punches.breakEnd;
  form.elements.exit.value = record.punches.exit;
  form.elements.expectedStart.value = record.expectedStart;
  form.elements.expectedHours.value =
    record.expectedMinutes == null ? "" : String(record.expectedMinutes / 60);
  form.elements.notes.value = record.notes;
  const isAbsent = record.status === "absence";
  for (const name of ["entry", "breakStart", "breakEnd", "exit"]) {
    form.elements[name].disabled = isAbsent;
  }
  form.elements.notes.required = isAbsent;
  form.elements.changeReason.required = true;
  document.querySelector("#correction-reason-field").hidden = false;
  document.querySelector("#attendance-form-title").textContent = "Corrigir registro diário";
  document.querySelector("#save-attendance").textContent = "Salvar correção";
  document.querySelector("#cancel-attendance-edit").hidden = false;
  document.querySelector("#attendance-form-title").scrollIntoView({ behavior: "smooth", block: "center" });
}

function historyEvent(recordId, data, action, summary, changedFields, before = {}) {
  return {
    attendanceId: recordId,
    employeeId: data.employeeId,
    employeeName: data.employeeName,
    workDate: data.workDate,
    action,
    summary,
    changedFields,
    before,
    after: data,
    createdAt: serverTimestamp(),
    createdBy: currentUser.uid,
  };
}

async function saveRecord(event) {
  event.preventDefault();
  let data;
  try {
    data = collectFormData();
  } catch (error) {
    setMessage(error.message, "error");
    return;
  }
  const recordId = stableRecordId(data.employeeId, data.workDate);
  const isEditing = Boolean(form.elements.recordId.value);
  const reason = String(form.elements.changeReason.value).trim();
  if (isEditing && !reason) {
    setMessage("Informe o motivo da correção.", "error");
    return;
  }
  const recordRef = documentRef("attendance", recordId);
  const historyRef = doc(collectionRef("attendanceHistory"));
  const button = document.querySelector("#save-attendance");
  button.disabled = true;
  try {
    const result = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(recordRef);
      if (isEditing && !snapshot.exists()) {
        throw new Error("Este registro não existe mais. Atualize a lista antes de continuar.");
      }
      if (!isEditing && snapshot.exists()) {
        throw new Error("Já existe um registro para esse funcionário e dia. Use Corrigir na lista.");
      }
      if (!snapshot.exists()) {
        const saved = {
          ...data,
          lastHistoryId: historyRef.id,
          createdAt: serverTimestamp(),
          createdBy: currentUser.uid,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.uid,
        };
        transaction.set(recordRef, saved);
        transaction.set(
          historyRef,
          historyEvent(recordId, saved, "created", "Registro diário criado.", Object.keys(data)),
        );
        return "created";
      }
      const current = snapshot.data();
      const changedFields = Object.keys(data).filter(
        (key) => JSON.stringify(data[key]) !== JSON.stringify(current[key]),
      );
      if (!changedFields.length) return "unchanged";
      const saved = {
        ...data,
        lastHistoryId: historyRef.id,
        createdAt: current.createdAt,
        createdBy: current.createdBy,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.uid,
      };
      transaction.update(recordRef, saved);
      transaction.set(
        historyRef,
        historyEvent(recordId, saved, "updated", reason, changedFields, current),
      );
      return "updated";
    });
    if (result === "unchanged") {
      setMessage("Nenhuma alteração foi feita.");
      return;
    }
    resetForm();
    setMessage(result === "created" ? "Registro de ponto salvo." : "Correção salva e registrada no histórico.", "success");
  } catch (error) {
    setMessage(`Não foi possível salvar o registro: ${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

form.addEventListener("submit", saveRecord);
document.querySelector("#cancel-attendance-edit").addEventListener("click", resetForm);
dayFilter.addEventListener("change", () => {
  form.elements.workDate.value = dayFilter.value;
  const selectedMonth = dayFilter.value.slice(0, 7);
  if (monthFilter.value !== selectedMonth) {
    monthFilter.value = selectedMonth;
    subscribeAttendance();
  }
  renderAttendance();
});
monthFilter.addEventListener("change", () => {
  const bounds = monthBounds(monthFilter.value);
  if (!bounds) return;
  if (!dayFilter.value.startsWith(monthFilter.value)) {
    dayFilter.value = bounds.start;
    form.elements.workDate.value = bounds.start;
  }
  subscribeAttendance();
});
function updateStatusInputs() {
  const isAbsent = form.elements.status.value === "absence";
  for (const name of ["entry", "breakStart", "breakEnd", "exit"]) {
    form.elements[name].disabled = isAbsent;
    if (isAbsent) form.elements[name].value = "";
  }
  form.elements.notes.required = isAbsent;
}

form.elements.status.addEventListener("change", updateStatusInputs);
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

dayFilter.value = localDateValue();
monthFilter.value = dayFilter.value.slice(0, 7);
form.elements.workDate.value = dayFilter.value;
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
        onSnapshot(collectionRef("employees"), (snapshot) => {
          employees = snapshot.docs
            .map((entry) => ({ id: entry.id, ...entry.data() }))
            .sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
          renderEmployeeOptions();
          markLoaded("employees");
          renderAttendance();
        }, (error) => showError(`Falha ao carregar funcionários: ${error.message}`)),
        onSnapshot(query(collectionRef("attendanceHistory"), orderBy("createdAt", "desc"), limit(100)), (snapshot) => {
          attendanceHistory = snapshot.docs.map((entry) => entry.data());
          markLoaded("history");
          renderHistory();
        }, (error) => showError(`Falha ao carregar o histórico: ${error.message}`)),
      );
      subscribeAttendance();
    } catch (error) {
      showError(`Falha ao validar a empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);
window.addEventListener("pagehide", stopDataListeners);
