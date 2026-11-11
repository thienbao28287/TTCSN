import { getCurrentUser } from "./auth.js";

function updateAccountLinks() {
  const user = getCurrentUser();
  const nav = document.querySelector("[data-intro-account]");
  if (!user) {
    const login = document.createElement("a");
    login.className = "oq-btn oq-btn--outline oq-btn--flat";
    login.href = "./login.html";
    login.textContent = "Đăng nhập";
    const register = document.createElement("a");
    register.className = "oq-btn oq-btn--primary oq-btn--flat";
    register.href = "./register.html";
    register.textContent = "Đăng ký";
    nav.replaceChildren(login, register);
    return;
  }
  const link = document.createElement("a");
  link.className = "oq-btn oq-btn--outline oq-btn--flat";
  link.href = "./study.html";
  link.textContent = "Tiếp tục học";
  nav.replaceChildren(link);
}

updateAccountLinks();
window.addEventListener("pageshow", updateAccountLinks);

window.addEventListener("storage", updateAccountLinks);
