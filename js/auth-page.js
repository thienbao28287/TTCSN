import {
  getCurrentUser,
  registerUser,
  loginUser,
  getNextPage,
} from "./auth.js";

const form = document.querySelector("[data-auth-form]");
const errorBox = document.querySelector("[data-auth-error]");
const submit = form.querySelector("[type=submit]");
const switchLink = document.querySelector("[data-auth-switch]");
let busy = false;

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  errorBox.focus();
}

async function handleSubmit(event) {
  event.preventDefault();
  if (busy || !form.reportValidity()) {
    return;
  }
  busy = true;
  submit.disabled = true;
  submit.textContent = "Đang xử lý...";
  errorBox.hidden = true;
  try {
    const email = form.elements.email.value;
    const password = form.elements.password.value;
    if (form.dataset.authForm === "register") {
      await registerUser(
        form.elements.fullName.value,
        email,
        password,
        form.elements.confirmPassword.value,
      );
    } else {
      await loginUser(email, password);
    }
    form.reset();
    window.location.replace(getNextPage());
  } catch (error) {
    if (error.name === "QuotaExceededError" || error.name === "SecurityError") {
      showError(
        "Không thể lưu tài khoản. Hãy cho phép bộ nhớ cục bộ và kiểm tra dung lượng trình duyệt.",
      );
    } else {
      showError(error.message);
    }
  } finally {
    busy = false;
    submit.disabled = false;
    submit.textContent =
      form.dataset.authForm === "register" ? "Tạo tài khoản" : "Đăng nhập";
  }
}

const next = getNextPage();
switchLink.href += "?next=" + encodeURIComponent(next);
form.addEventListener("submit", handleSubmit);
try {
  localStorage.getItem("openquiz-users");
} catch (error) {
  showError(
    "Không thể đọc bộ nhớ cục bộ. Hãy cho phép trình duyệt lưu dữ liệu để đăng nhập.",
  );
}
if (getCurrentUser()) {
  window.location.replace(next);
}
