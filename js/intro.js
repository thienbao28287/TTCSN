import { getCurrentUser } from "./auth.js";
import { getCourseLessons, getLessonCards, loadDatabase } from "./data.js";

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

async function updateCourseCounts() {
  try {
    const database = await loadDatabase();
    const course = database.courses[0];
    if (!course) {
      return;
    }
    const lessons = getCourseLessons(database, course);
    const cardCount = lessons.reduce(
      (count, lesson) => count + getLessonCards(database, lesson).length,
      0,
    );
    document.querySelector("[data-intro-lesson-count]").textContent =
      lessons.length + " bài học";
    document.querySelector("[data-intro-card-count]").textContent =
      cardCount + " flashcard";
  } catch {
    // Giữ nhãn giới thiệu mặc định khi không tải được dữ liệu khóa học.
  }
}

updateAccountLinks();
updateCourseCounts();
window.addEventListener("pageshow", updateAccountLinks);

window.addEventListener("storage", updateAccountLinks);
