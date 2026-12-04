const USERS_KEY = "openquiz-users";
const SESSION_KEY = "openquiz-session";
const PASSWORD_ITERATIONS = 210000;

function readUsers() {
  const stored = localStorage.getItem(USERS_KEY);
  if (stored === null) {
    return [];
  }
  let users;
  try {
    users = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Danh sách tài khoản bị lỗi. Không thể đọc tài khoản đã lưu.",
    );
  }
  if (!Array.isArray(users)) {
    throw new Error("Danh sách tài khoản không đúng định dạng.");
  }
  for (let i = 0; i < users.length; i++) {
    const user = users[i];
    if (
      !user ||
      typeof user.id !== "string" ||
      typeof user.name !== "string" ||
      typeof user.email !== "string" ||
      typeof user.salt !== "string" ||
      typeof user.passwordHash !== "string"
    ) {
      throw new Error("Thông tin tài khoản đã lưu không đúng định dạng.");
    }
  }
  return users;
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

export function getCurrentUser() {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (!session || typeof session.userId !== "string") {
      return null;
    }
    const users = readUsers();
    for (let i = 0; i < users.length; i++) {
      if (users[i].id === session.userId) {
        return publicUser(users[i]);
      }
    }
  } catch (error) {
    return null;
  }
  return null;
}

function bytesToHex(bytes) {
  let value = "";
  for (let i = 0; i < bytes.length; i++) {
    value += bytes[i].toString(16).padStart(2, "0");
  }
  return value;
}

function randomHex(length) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(length)));
}

// Dùng Web Crypto để lưu bản băm có salt, không lưu mật khẩu gốc.
async function hashPassword(password, salt) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error(
      "Hãy mở ứng dụng qua localhost hoặc HTTPS để sử dụng tài khoản.",
    );
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(salt),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function registerUser(name, email, password, confirmation) {
  name = name.trim();
  email = email.trim().toLowerCase();
  if (name.length < 2 || name.length > 80) {
    throw new Error("Họ tên cần từ 2 đến 80 ký tự.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("Vui lòng nhập địa chỉ email hợp lệ.");
  }
  if (password.length < 8 || password.length > 128) {
    throw new Error("Mật khẩu cần từ 8 đến 128 ký tự.");
  }
  if (password !== confirmation) {
    throw new Error("Mật khẩu nhập lại chưa khớp.");
  }
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  // Đọc ngay trước khi ghi để không bỏ mất tài khoản vừa tạo ở tab khác.
  const users = readUsers();
  for (let i = 0; i < users.length; i++) {
    if (users[i].email === email) {
      throw new Error("Email này đã được đăng ký. Hãy đăng nhập.");
    }
  }
  const user = {
    id: "user-" + randomHex(16),
    name: name,
    email: email,
    salt: salt,
    passwordHash: passwordHash,
  };
  users.push(user);
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id }));
  } catch (error) {
    throw new Error(
      "Đã tạo tài khoản nhưng chưa lưu được phiên. Hãy thử đăng nhập lại.",
    );
  }
  return publicUser(user);
}

export async function loginUser(email, password) {
  email = email.trim().toLowerCase();
  const users = readUsers();
  for (let i = 0; i < users.length; i++) {
    const user = users[i];
    if (
      user.email === email &&
      user.passwordHash === (await hashPassword(password, user.salt))
    ) {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id }));
      return publicUser(user);
    }
  }
  throw new Error("Email hoặc mật khẩu không đúng.");
}

export function logoutUser() {
  localStorage.removeItem(SESSION_KEY);
}

export function getNextPage() {
  const next =
    new URLSearchParams(window.location.search).get("next") || "study.html";
  const url = new URL(next, window.location.href);
  const allowed = ["study.html", "quiz.html", "statistics.html"];
  for (let i = 0; i < allowed.length; i++) {
    const path = new URL("./" + allowed[i], window.location.href).pathname;
    if (url.origin === window.location.origin && url.pathname === path) {
      return "./" + allowed[i] + url.search;
    }
  }
  return "./study.html";
}

function showLogin() {
  document.body.removeAttribute("data-authenticated");
  const next =
    window.location.pathname.split("/").pop() + window.location.search;
  window.location.replace("./login.html?next=" + encodeURIComponent(next));
}

export function requireLogin() {
  const user = getCurrentUser();
  if (!user) {
    showLogin();
    return null;
  }
  document.body.setAttribute("data-authenticated", "true");
  function checkSession() {
    const current = getCurrentUser();
    if (!current || current.id !== user.id) {
      showLogin();
    }
  }
  window.addEventListener("pageshow", checkSession);
  window.addEventListener("focus", checkSession);
  window.addEventListener("storage", function (event) {
    if (
      event.key === SESSION_KEY ||
      event.key === USERS_KEY ||
      event.key === null
    ) {
      checkSession();
    }
  });
  return user;
}
