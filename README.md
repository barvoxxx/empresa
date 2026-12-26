# Gestão empresarial

Aplicação estática em HTML, CSS e JavaScript, preparada para GitHub Pages e Firebase Authentication/Cloud Firestore.

## Estado

- Etapa 1: identidade visual responsiva.
- Etapa 2: configuração, cadastro/login e aprovação de empresas.
- Os módulos de gestão serão desenvolvidos nas próximas etapas.

## Firebase

O arquivo `firebase-config.js` contém a configuração web pública do projeto. A API key web identifica o projeto e não substitui as regras de segurança. Não coloque senhas, chaves privadas ou credenciais de administrador neste repositório.

Para ativar cadastro e aprovação:

1. No Firebase Console, habilite o provedor de e-mail/senha no Authentication.
2. Crie o banco Cloud Firestore.
3. Cadastre o domínio de publicação do GitHub Pages nos domínios autorizados do Authentication.
4. Em Authentication, confirme que a conta de administrador existe e que o UID dela é `S6J5eugtrAgXTqeTVycwsSAGhHhH03`.
5. Publique o conteúdo de `firestore.rules` na aba **Regras** do Cloud Firestore antes de aceitar cadastros.
6. Hospede os arquivos em HTTPS, por exemplo, pelo GitHub Pages. Abertura direta por `file://` não funciona com módulos ES.

As empresas solicitam cadastro em `cadastro.html`; a solicitação é gravada como `pending`. O responsável pode entrar em `login.html` para consultar o status. O painel `admin.html` lista solicitações pendentes e permite aprovar (`active`) ou recusar (`rejected`).

O acesso administrativo é autorizado pelas regras do Firestore para o UID definido acima. A checagem adicional em JavaScript serve somente à interface; não é a barreira de segurança. Proteja essa conta e a conta Google que pode publicar regras. O administrador poderá ver e alterar solicitações diretamente no Firestore também.

Não foram adicionadas Cloud Functions. Assim, não é necessário ativar o plano Blaze para a administração do painel, mas o uso do Firestore e do Authentication continua sujeito aos limites e preços vigentes do Firebase.

As regras atuais liberam somente o cadastro, a leitura do próprio status da empresa e a administração das solicitações. Coleções operacionais permanecem bloqueadas até serem implementadas e protegidas nas etapas correspondentes.
