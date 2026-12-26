import { doc, getDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { db } from "./firebase.js";

export async function getCompanyForUser(user) {
  const userSnapshot = await getDoc(doc(db, "users", user.uid));
  if (!userSnapshot.exists()) {
    throw new Error("Não encontramos uma empresa vinculada a esta conta.");
  }

  const companyId = userSnapshot.data().companyId;
  if (typeof companyId !== "string" || companyId.length === 0) {
    throw new Error("O vínculo com a empresa está inválido.");
  }

  const companySnapshot = await getDoc(doc(db, "companies", companyId));
  if (!companySnapshot.exists()) {
    throw new Error("Não encontramos os dados da empresa vinculada.");
  }

  return { companyId, company: companySnapshot.data() };
}
