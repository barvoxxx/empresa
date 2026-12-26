import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";

const PLATFORM_ADMIN_UID = "S6J5eugtrAgXTqeTVycwsSAGhHhH03";
const loginPanel = document.querySelector("#admin-login-panel");
const loginForm = document.querySelector("#admin-login-form");
const loginMessage = document.querySelector("#admin-login-message");
const adminPanel = document.querySelector("#admin-panel");
const adminMessage = document.querySelector("#admin-message");
const requestList = document.querySelector("#request-list");
const signOutButton = document.querySelector("#admin-sign-out");
let stopListening;

function setMessage(element, text, type = "info") {
  element.textContent = text;
  element.dataset.type = type;
}

function authErrorMessage(error) {
  if (error.code === "auth/invalid-credential") {
    return "E-mail ou senha incorretos.";
  }
  if (error.code === "auth/network-request-failed") {
    return "Falha de conexão. Verifique a internet e tente novamente.";
  }
  return "Não foi possível concluir a operação. Tente novamente.";
}

function addDetail(container, label, value) {
  const row = document.createElement("p");
  const title = document.createElement("strong");
  title.textContent = `${label}: `;
  row.append(title, document.createTextNode(value || "Não informado"));
  container.append(row);
}

function renderRequests(snapshot, currentUser) {
  requestList.replaceChildren();
  if (snapshot.empty) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Não há solicitações pendentes.";
    requestList.append(empty);
    return;
  }

  const requests = [...snapshot.docs].sort((first, second) => {
    const firstDate = first.data().createdAt?.toMillis() ?? 0;
    const secondDate = second.data().createdAt?.toMillis() ?? 0;
    return secondDate - firstDate;
  });

  for (const request of requests) {
    const company = request.data();
    const card = document.createElement("article");
    card.className = "request-card";

    const heading = document.createElement("div");
    heading.className = "request-heading";
    const name = document.createElement("h2");
    name.textContent = company.fantasyName;
    const status = document.createElement("span");
    status.className = "request-status";
    status.textContent = "PENDENTE";
    heading.append(name, status);

    const details = document.createElement("div");
    details.className = "request-details";
    addDetail(details, "Razão social", company.legalName);
    addDetail(details, "CNPJ", company.cnpj);
    addDetail(details, "Responsável", company.responsibleName);
    addDetail(details, "E-mail", company.email);
    addDetail(details, "Telefone", company.phone);
    addDetail(details, "Endereço", company.address);

    const actions = document.createElement("div");
    actions.className = "request-actions";
    for (const [label, statusValue, buttonClass] of [
      ["Aprovar empresa", "active", "button-primary"],
      ["Recusar cadastro", "rejected", "button-danger"],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `button ${buttonClass}`;
      button.textContent = label;
      button.addEventListener("click", async () => {
        const confirmation = statusValue === "active"
          ? `Aprovar o cadastro de ${company.fantasyName}?`
          : `Recusar o cadastro de ${company.fantasyName}?`;
        if (!window.confirm(confirmation)) {
          return;
        }

        const actionButtons = actions.querySelectorAll("button");
        actionButtons.forEach((actionButton) => {
          actionButton.disabled = true;
        });
        setMessage(adminMessage, `Atualizando cadastro de ${company.fantasyName}...`);
        try {
          await updateDoc(request.ref, {
            status: statusValue,
            reviewedAt: serverTimestamp(),
            reviewedBy: currentUser.uid,
          });
          setMessage(
            adminMessage,
            statusValue === "active"
              ? `${company.fantasyName} aprovada.`
              : `Cadastro de ${company.fantasyName} recusado.`,
            "success",
          );
        } catch (error) {
          setMessage(adminMessage, `Não foi possível atualizar a solicitação: ${error.message}`, "error");
          actionButtons.forEach((actionButton) => {
            actionButton.disabled = false;
          });
        }
      });
      actions.append(button);
    }

    card.append(heading, details, actions);
    requestList.append(card);
  }
}

function startListening(currentUser) {
  if (stopListening) {
    stopListening();
  }

  const pendingRequests = query(collection(db, "companies"), where("status", "==", "pending"));
  stopListening = onSnapshot(
    pendingRequests,
    (snapshot) => renderRequests(snapshot, currentUser),
    (error) => setMessage(adminMessage, `Não foi possível carregar as solicitações: ${error.message}`, "error"),
  );
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = loginForm.querySelector('button[type="submit"]');
  const formData = new FormData(loginForm);
  submitButton.disabled = true;
  setMessage(loginMessage, "Verificando acesso...");

  try {
    await signInWithEmailAndPassword(
      auth,
      String(formData.get("email")).trim(),
      String(formData.get("password")),
    );
  } catch (error) {
    setMessage(loginMessage, authErrorMessage(error), "error");
    submitButton.disabled = false;
  }
});

signOutButton.addEventListener("click", async () => {
  try {
    await signOut(auth);
    setMessage(loginMessage, "Sessão encerrada.");
  } catch (error) {
    setMessage(adminMessage, `Não foi possível encerrar a sessão: ${error.message}`, "error");
  }
});

onAuthStateChanged(auth, async (user) => {
  if (stopListening) {
    stopListening();
    stopListening = undefined;
  }

  if (!user) {
    loginPanel.hidden = false;
    adminPanel.hidden = true;
    signOutButton.hidden = true;
    loginForm.querySelector('button[type="submit"]').disabled = false;
    return;
  }

  if (user.uid !== PLATFORM_ADMIN_UID) {
    loginPanel.hidden = false;
    adminPanel.hidden = true;
    try {
      await signOut(auth);
      setMessage(loginMessage, "Esta conta não tem acesso à administração.", "error");
    } catch (error) {
      setMessage(loginMessage, `Esta conta não tem acesso à administração e não foi possível encerrar a sessão: ${error.message}`, "error");
    }
    return;
  }

  loginPanel.hidden = true;
  adminPanel.hidden = false;
  signOutButton.hidden = false;
  setMessage(adminMessage, "Carregando solicitações...");
  startListening(user);
});
