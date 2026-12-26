import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { auth, db } from "./firebase.js";

const registrationForm = document.querySelector("#registration-form");
const loginForm = document.querySelector("#login-form");

function authErrorMessage(error) {
  const messages = {
    "auth/email-already-in-use": "Esse e-mail já possui uma conta. Tente entrar.",
    "auth/invalid-credential": "E-mail ou senha incorretos.",
    "auth/invalid-email": "Informe um e-mail válido.",
    "auth/network-request-failed": "Falha de conexão. Verifique a internet e tente novamente.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente novamente.",
    "auth/weak-password": "A senha precisa ter pelo menos 8 caracteres.",
    "auth/user-not-found": "Não encontramos uma conta com esse e-mail.",
    "auth/wrong-password": "E-mail ou senha incorretos.",
    "permission-denied": "O Firestore recusou a operação. Confirme que o banco foi criado e que firestore.rules foi publicado.",
    "failed-precondition": "O Firestore ainda não está configurado. Crie o banco e publique firestore.rules.",
    "unavailable": "O Firestore está temporariamente indisponível. Tente novamente em instantes.",
  };
  return messages[error.code] ?? "Não foi possível concluir a operação. Tente novamente.";
}

function setMessage(element, message, type = "info") {
  element.textContent = message;
  element.dataset.type = type;
}

if (registrationForm) {
  const message = document.querySelector("#registration-message");

  registrationForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = registrationForm.querySelector('button[type="submit"]');
    const formData = new FormData(registrationForm);
    const password = String(formData.get("password"));
    const confirmPassword = String(formData.get("confirmPassword"));

    if (password !== confirmPassword) {
      setMessage(message, "As senhas não coincidem.", "error");
      return;
    }

    submitButton.disabled = true;
    setMessage(message, "Enviando sua solicitação...");

    try {
      await setPersistence(auth, browserLocalPersistence);
      const credential = await createUserWithEmailAndPassword(
        auth,
        String(formData.get("email")).trim(),
        password,
      );
      const companyRef = doc(collection(db, "companies"));
      const userRef = doc(db, "users", credential.user.uid);
      const batch = writeBatch(db);

      batch.set(companyRef, {
        fantasyName: String(formData.get("fantasyName")).trim(),
        legalName: String(formData.get("legalName")).trim(),
        cnpj: String(formData.get("cnpj")).trim(),
        responsibleName: String(formData.get("responsibleName")).trim(),
        email: credential.user.email,
        phone: String(formData.get("phone")).trim(),
        address: String(formData.get("address")).trim(),
        ownerUid: credential.user.uid,
        status: "pending",
        createdAt: serverTimestamp(),
      });
      batch.set(userRef, { companyId: companyRef.id });

      try {
        await batch.commit();
      } catch (firestoreError) {
        try {
          await deleteUser(credential.user);
        } catch (cleanupError) {
          setMessage(
            message,
            `A conta foi criada, mas a solicitação não foi salva. Contate o suporte antes de tentar novamente. Detalhe: ${authErrorMessage(cleanupError)}`,
            "error",
          );
          return;
        }
        throw firestoreError;
      }

      registrationForm.reset();
      try {
        await signOut(auth);
      } catch (signOutError) {
        setMessage(
          message,
          `Solicitação enviada, mas não foi possível encerrar a sessão. Saia da conta e tente novamente. Detalhe: ${signOutError.message}`,
          "error",
        );
        return;
      }
      setMessage(message, "Solicitação enviada. Aguarde a aprovação antes de acessar a plataforma.", "success");
    } catch (error) {
      setMessage(message, authErrorMessage(error), "error");
    } finally {
      submitButton.disabled = false;
    }
  });
}

if (loginForm) {
  const message = document.querySelector("#login-message");
  const resetButton = document.querySelector("#reset-password");

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = loginForm.querySelector('button[type="submit"]');
    const formData = new FormData(loginForm);
    submitButton.disabled = true;
    setMessage(message, "Verificando seu acesso...");

    let signedIn = false;
    try {
      const persistence = formData.get("remember")
        ? browserLocalPersistence
        : browserSessionPersistence;
      await setPersistence(auth, persistence);
      const credential = await signInWithEmailAndPassword(
        auth,
        String(formData.get("email")).trim(),
        String(formData.get("password")),
      );
      signedIn = true;
      const userSnapshot = await getDoc(doc(db, "users", credential.user.uid));

      if (!userSnapshot.exists()) {
        await signOut(auth);
        setMessage(message, "Não encontramos uma solicitação de empresa vinculada a esta conta.", "error");
        return;
      }

      const companySnapshot = await getDoc(doc(db, "companies", userSnapshot.data().companyId));
      if (!companySnapshot.exists()) {
        await signOut(auth);
        setMessage(message, "Os dados da empresa não foram encontrados. Contate o suporte.", "error");
        return;
      }

      const company = companySnapshot.data();
      if (company.status === "pending") {
        await signOut(auth);
        setMessage(message, "Cadastro aguardando aprovação do administrador.", "info");
      } else if (company.status === "rejected") {
        await signOut(auth);
        setMessage(message, "A solicitação foi recusada. Entre em contato com o administrador da plataforma.", "error");
      } else if (company.status === "suspended") {
        await signOut(auth);
        setMessage(message, "O acesso da empresa está suspenso. Entre em contato com o administrador.", "error");
      } else if (company.status === "active") {
        setMessage(message, "Empresa aprovada. O painel de gestão será disponibilizado na próxima etapa.", "success");
      } else {
        await signOut(auth);
        setMessage(message, "Status da empresa inválido. Contate o suporte.", "error");
      }
    } catch (error) {
      if (signedIn && auth.currentUser) {
        try {
          await signOut(auth);
        } catch (signOutError) {
          setMessage(
            message,
            `Não foi possível verificar o status nem encerrar a sessão. Saia da conta e tente novamente. Detalhe: ${signOutError.message}`,
            "error",
          );
          return;
        }
      }
      setMessage(message, authErrorMessage(error), "error");
    } finally {
      submitButton.disabled = false;
    }
  });

  resetButton.addEventListener("click", async () => {
    const email = loginForm.elements.email.value.trim();
    if (!email) {
      setMessage(message, "Informe seu e-mail para receber o link de recuperação.", "error");
      loginForm.elements.email.focus();
      return;
    }

    resetButton.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      setMessage(message, "Se houver uma conta para esse e-mail, enviaremos as instruções de recuperação.", "success");
    } catch (error) {
      setMessage(message, authErrorMessage(error), "error");
    } finally {
      resetButton.disabled = false;
    }
  });
}
