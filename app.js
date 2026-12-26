import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { auth } from "./firebase.js";
import { getCompanyForUser } from "./tenant.js";

const loading = document.querySelector("#app-loading");
const dashboard = document.querySelector("#dashboard-content");
const errorPanel = document.querySelector("#app-error");
const errorMessage = document.querySelector("#app-error-message");
const signOutButton = document.querySelector("#app-sign-out");

function showError(message) {
  loading.hidden = true;
  dashboard.hidden = true;
  errorPanel.hidden = false;
  errorMessage.textContent = message;
}

onAuthStateChanged(
  auth,
  async (user) => {
    if (!user) {
      window.location.replace("login.html");
      return;
    }

    try {
      const { company } = await getCompanyForUser(user);
      if (company.status !== "active") {
        await signOut(auth);
        window.location.replace("login.html");
        return;
      }

      document.querySelector("#company-name").textContent = company.fantasyName;
      document.querySelector("#responsible-name").textContent = company.responsibleName;
      document.querySelector("#welcome-company-name").textContent = company.fantasyName;
      loading.hidden = true;
      dashboard.hidden = false;
    } catch (error) {
      showError(`Falha ao validar os dados da empresa: ${error.message}`);
    }
  },
  (error) => showError(`Falha na autenticação: ${error.message}`),
);

signOutButton.addEventListener("click", async () => {
  signOutButton.disabled = true;
  try {
    await signOut(auth);
    window.location.replace("login.html");
  } catch (error) {
    showError(`Não foi possível encerrar a sessão: ${error.message}`);
    signOutButton.disabled = false;
  }
});
