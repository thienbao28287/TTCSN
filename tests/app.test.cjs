const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
const database = JSON.parse(fs.readFileSync(path.join(root, "mockData/mockdata.json"), "utf8"));
const key = "openquiz-user-state";
const methodLesson = database.lessons.find((lesson) => lesson.id === "lesson-method");
const methodQuiz = database.quizzes.find((quiz) => quiz.id === methodLesson.quizId);
const methodQuestions = methodQuiz.questionIds.map((id) => database.questions.find((question) => question.id === id));
const methodAnswers = methodQuestions.map((question) => question.correctOptionId);
const classFirstQuestion = database.questions.find((question) => question.quizId === "quiz-class");
let server, browser, base;

before(async () => {
  server = http.createServer((req, res) => {
    const file = path.resolve(root, `.${decodeURIComponent(new URL(req.url, "http://localhost").pathname)}`);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, content) => {
      if (error) { res.writeHead(404).end(); return; }
      res.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" })[path.extname(file)] || "application/octet-stream");
      res.end(content);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function setup(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, reducedMotion: "reduce" });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  t.after(() => assert.deepEqual(errors, [], "no runtime or missing asset errors"));
  if (options.signedIn !== false) {
    await page.goto(base + "/page/login.html");
    await page.evaluate(async ({ database, unlock }) => {
      const auth = await import("/js/auth.js");
      const user = await auth.registerUser("Test User", "test@example.com", "Testpass123!", "Testpass123!");
      const saved = structuredClone(database.initialUserState);
      saved.ownerId = user.id;
      if (unlock) {
        saved.lessonProgress[1].knownFlashcardIds = database.lessons.find((lesson) => lesson.id === "lesson-method").flashcardIds.slice();
      }
      localStorage.setItem("openquiz-user-state:" + user.id, JSON.stringify(saved));
    }, { database, unlock: options.unlock === true });
  }
  return page;
}
const state = (page) => page.evaluate(() => {
  const session = JSON.parse(localStorage.getItem("openquiz-session"));
  return JSON.parse(localStorage.getItem("openquiz-user-state:" + session.userId));
});
const goto = async (page, route, selector) => {
  await page.goto(base + route);
  await page.locator(selector).waitFor({ state: "visible" });
};
const clickRating = async (page, rating) => {
  await page.locator(`[data-card-rating="${rating}"]`).click();
  await page.waitForFunction(() => !document.querySelector('[data-card-rating="known"]').disabled);
};

test("quiz resumes after reload and exit, keeps other drafts, submits once and restarts cleanly", async (t) => {
  const page = await setup(t, { unlock: true });
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-workspace]");
  const progress = page.locator("[data-quiz-progress]");
  assert.equal(await progress.getAttribute("aria-valuenow"), "0");
  await page.locator(`[data-option-id="${methodAnswers[0]}"]`).check({ force: true });
  assert.equal(await progress.getAttribute("aria-valuenow"), "1");
  await page.locator("[data-question-next]").click();
  assert.equal(await progress.getAttribute("aria-valuenow"), "1");
  await page.reload();
  await page.locator("[data-draft-notice]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-question-position]").textContent(), "2");
  assert.equal(await page.locator("[data-answered-count]").textContent(), "1");
  await page.locator("[data-question-previous]").click();
  assert.equal(await page.locator("input:checked").inputValue(), methodAnswers[0]);
  await page.locator("[data-quiz-exit]").click();
  assert.match(await page.locator('[data-quiz-library] [data-lesson-id="lesson-method"]').innerText(), /Tiếp tục bài làm/);
  await page.locator('[data-quiz-library] [data-lesson-id="lesson-class"]').click();
  await page.locator(`[data-option-id="${classFirstQuestion.correctOptionId}"]`).check({ force: true });
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-workspace]");
  await page.locator("[data-question-next]").click();
  for (const answer of methodAnswers.slice(1, -1)) {
    await page.locator('[data-option-id="' + answer + '"]').check({ force: true });
    await page.locator("[data-question-next]").click();
  }
  // Submission redirects to the unanswered question without discarding other answers.
  await page.locator("[data-question-next]").click();
  assert.match(await page.locator("[data-feedback-title]").innerText(), /Chưa thể nộp/);
  await page.locator('[data-option-id="' + methodAnswers.at(-1) + '"]').check({ force: true });
  await page.locator("[data-question-next]").click();
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-result-percentage]").innerText(), "100%");
  let saved = await state(page);
  assert.equal(saved.quizAttempts.length, 2);
  assert.equal(saved.quizAttempts.at(-1).quizRevision, methodQuiz.revision);
  assert.deepEqual(saved.quizDrafts.map((draft) => draft.quizId), ["quiz-class"]);
  await page.locator("[data-review-answers]").click();
  for (const question of methodQuestions) {
    assert.equal(await page.locator("[data-question-content]").textContent(), question.content);
    await page.locator("[data-question-next]").click();
  }
  assert.equal((await state(page)).quizAttempts.length, 2);
  await page.locator("[data-quiz-restart]").click();
  assert.equal(await page.locator("[data-answered-count]").textContent(), "0");
  assert.equal((await state(page)).quizDrafts.length, 2);
  await page.locator(`[data-option-id="${methodAnswers[0]}"]`).check({ force: true });
  const startOver = page.locator("[data-quiz-start-over]");
  const pendingDrafts = (await state(page)).quizDrafts;
  page.once("dialog", (dialog) => dialog.dismiss());
  await startOver.click();
  assert.equal(await page.locator("[data-answered-count]").textContent(), "1");
  assert.deepEqual((await state(page)).quizDrafts, pendingDrafts);
  page.once("dialog", (dialog) => dialog.accept());
  await startOver.click();
  await page.reload();
  await page.locator("[data-quiz-workspace]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-answered-count]").textContent(), "0");
  assert.equal(await progress.getAttribute("aria-valuenow"), "0");
  assert.equal(await page.locator("[data-question-position]").textContent(), "1");
});

test("study and review preserve known cards and distinguish coverage from mastery", async (t) => {
  const page = await setup(t);
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-study-workspace]");
  await page.locator("[data-card-total]").filter({ hasText: /^10$/ }).waitFor({ state: "visible" });
  const progress = page.locator("[data-study-progress]");
  const position = page.locator("[data-card-position]");
  assert.equal(await progress.getAttribute("aria-valuenow"), "0");
  await page.locator("[data-card-next]").click();
  assert.equal(await position.textContent(), "2");
  assert.equal(await progress.getAttribute("aria-valuenow"), "0");
  await page.locator("[data-card-previous]").click();
  const reviewButton = page.getByRole("button", { name: "Chưa nhớ", exact: true });
  await reviewButton.getByText("Chưa nhớ", { exact: true }).click();
  await position.filter({ hasText: /^2$/ }).waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-assessed-count]").textContent(), "1");
  assert.equal(await progress.getAttribute("aria-valuenow"), "1");
  await clickRating(page, "known");
  await clickRating(page, "review");
  for (let i = 0; i < 7; i++) {
    await clickRating(page, "known");
  }
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-result-percentage]").textContent(), "80%");
  assert.equal(await page.locator("[data-result-progress]").getAttribute("value"), "8");
  assert.equal(await page.locator("[data-result-progress]").getAttribute("max"), "10");
  assert.equal(await page.locator("[data-result-review]").textContent(), "Ôn 2 thẻ");
  assert.match(await page.locator("[data-result-review]").getAttribute("class"), /oq-btn--primary/);
  assert.match(await page.locator("[data-continue-quiz]").getAttribute("class"), /oq-btn--outline/);
  assert.equal(await page.locator("[data-result-title]").evaluate((title) => title === document.activeElement), true);
  await page.setViewportSize({ width: 390, height: 364 });
  const resultDialog = page.locator("[data-result-dialog]");
  const resultAction = page.locator("[data-continue-quiz]");
  assert.equal(await resultDialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth), true);
  await resultAction.scrollIntoViewIfNeeded();
  const button = await resultAction.boundingBox();
  assert.ok(button.y >= 0 && button.y + button.height <= 364);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: path.join(os.tmpdir(), "openquiz-review-result-390.png"), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  let saved = await state(page);
  assert.equal(saved.lessonProgress[1].status, "completed");
  assert.equal(saved.lessonProgress[1].masteredAt, null);
  await goto(page, "/page/statistics.html", "[data-statistics-workspace]");
  const lesson = page.locator(".oq-lesson-progress__item").filter({ has: page.getByRole("heading", { name: methodLesson.title, exact: true }) });
  assert.deepEqual(await lesson.locator(".oq-progress-row strong").allInnerTexts(), ["100%", "80%", "20%", "Chưa làm"]);
  assert.equal(await page.locator("[data-course-percentage]").innerText(), "10%");
  await lesson.getByRole("link", { name: "Ôn 2 thẻ chưa nhớ" }).click();
  await page.locator("[data-card-total]").filter({ hasText: /^2$/ }).waitFor({ state: "visible" });
  await page.reload();
  await page.locator("[data-card-total]").filter({ hasText: /^2$/ }).waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-assessed-label]").textContent(), "Đã ôn");
  assert.equal(await progress.getAttribute("aria-valuenow"), "0");
  assert.equal(await progress.getAttribute("aria-valuemax"), "2");
  await clickRating(page, "known");
  assert.equal(await progress.getAttribute("aria-valuenow"), "1");
  assert.equal(await page.locator("[data-result-dialog]").isVisible(), false);
  assert.match(await page.locator("[data-card-question]").innerText(), /thuộc tính non-static/);
  await clickRating(page, "review");
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-result-percentage]").innerText(), "90%");
  await page.locator("[data-result-review]").click();
  assert.equal(await page.locator("[data-card-total]").innerText(), "1");
  await clickRating(page, "known");
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-result-percentage]").textContent(), "100%");
  assert.equal(await page.locator("[data-result-review]").isHidden(), true);
  assert.match(await page.locator("[data-continue-quiz]").getAttribute("class"), /oq-btn--primary/);
  saved = await state(page);
  assert.equal(saved.lessonProgress[1].knownFlashcardIds.length, 10);
  assert.equal(saved.lessonProgress[1].reviewFlashcardIds.length, 0);
  assert.ok(saved.lessonProgress[1].masteredAt);
  const restart = page.locator("[data-study-restart]");
  page.once("dialog", (dialog) => dialog.dismiss());
  await restart.click();
  assert.equal(await resultDialog.isVisible(), true);
  assert.deepEqual((await state(page)).lessonProgress, saved.lessonProgress);
  page.once("dialog", (dialog) => dialog.accept());
  await restart.click();
  assert.equal(await page.locator("[data-card-total]").textContent(), "10");
  assert.equal((await state(page)).lessonProgress[1].knownFlashcardIds.length, 0);
  assert.deepEqual((await state(page)).lessonProgress[0].knownFlashcardIds, database.initialUserState.lessonProgress[0].knownFlashcardIds);

  await clickRating(page, "review");
  await goto(page, "/page/study.html?lesson=lesson-method&mode=review", "[data-card-question]");
  await clickRating(page, "known");
  await resultDialog.waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-result-review]").isHidden(), true);
  assert.equal(await page.locator("[data-continue-quiz]").isHidden(), true);
  await page.locator("[data-continue-study]").click();
  assert.equal(await resultDialog.isHidden(), true);
  assert.equal(await page.locator("[data-card-position]").textContent(), "2");
  assert.equal(await page.locator("[data-card-flip]").evaluate((button) => button === document.activeElement), true);
});

test("corrupt progress recovers without unlocking quizzes and unavailable storage shows a login error", async (t) => {
  const page = await setup(t);
  await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem("openquiz-session"));
    localStorage.setItem("openquiz-user-state:" + session.userId, "{bad");
  });
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  assert.match(await page.locator("[data-storage-warning]").innerText(), /không đúng định dạng/);
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
  const blocked = await page.context().newPage();
  await blocked.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new DOMException("blocked", "SecurityError"); };
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "SecurityError"); };
  });
  await goto(blocked, "/page/study.html", "[data-auth-form]");
  assert.match(blocked.url(), /login.html/);
  await blocked.locator("[data-auth-error]").waitFor({ state: "visible" });
  assert.match(await blocked.locator("[data-auth-error]").innerText(), /bộ nhớ cục bộ/);
});

test("all pages reflow on narrow, short, tablet, and desktop viewports", async (t) => {
  const signedIn = await setup(t, { unlock: true });
  const guest = await setup(t, { signedIn: false });
  await signedIn.goto(base + "/page/intro.html");
  await signedIn.evaluate(() => localStorage.setItem("openquiz-sidebar-collapsed", "false"));

  const routes = [
    [guest, "intro.html", ".oq-intro__content"],
    [guest, "login.html", "[data-auth-form]"],
    [guest, "register.html", "[data-auth-form]"],
    [signedIn, "study.html?lesson=lesson-method", "[data-card-question]"],
    [signedIn, "quiz.html", "[data-quiz-library-grid]"],
    [signedIn, "quiz.html?lesson=lesson-method", "[data-quiz-workspace]"],
    [signedIn, "statistics.html", "[data-statistics-workspace]"],
  ];
  for (const [width, height] of [[280, 560], [390, 900], [760, 364], [768, 460], [1025, 680], [1366, 900]]) {
    await guest.setViewportSize({ width, height });
    await signedIn.setViewportSize({ width, height });
    for (const [page, route, selector] of routes) {
      await goto(page, "/page/" + route, selector);
      const scenario = `${route} at ${width} × ${height}px`;
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, scenario);
      if (route === "intro.html") {
        await page.locator("[data-intro-lesson-count]").filter({ hasText: /^10 bài học$/ }).waitFor({ state: "visible" });
        assert.equal(await page.locator("[data-intro-card-count]").textContent(), "100 flashcard");
        const nav = await page.locator(".oq-intro__account").boundingBox();
        const content = await page.locator(".oq-intro__content").boundingBox();
        assert.ok(nav.y + nav.height <= content.y, scenario);
        if (height === 364) {
          const start = await page.locator(".oq-intro__cta").boundingBox();
          assert.ok(start.y + start.height <= height, scenario);
        }
      }
      if (route === "login.html" && height === 364) {
        const submit = await page.locator("[data-auth-form] button[type=submit]").boundingBox();
        assert.ok(submit.y + submit.height <= height, scenario);
      }
      if (selector === "[data-card-question]" && width < 768) {
        const review = await page.getByRole("button", { name: "Chưa nhớ", exact: true }).boundingBox();
        const next = await page.locator("[data-card-next]").boundingBox();
        assert.ok(review.y + review.height <= next.y, scenario);
      }
      if (selector === "[data-quiz-workspace]") {
        const answered = page.locator(".oq-quiz__status > span");
        await answered.waitFor({ state: "visible" });
        assert.equal((await answered.textContent()).trim(), "Đã trả lời 0/" + methodQuestions.length, scenario);
      }
      if (route === "statistics.html") {
        const panelsFit = await page.locator(".oq-stat-panel").evaluateAll((panels) =>
          panels.every((panel) => panel.scrollWidth <= panel.clientWidth + 1)
        );
        assert.equal(panelsFit, true, scenario);
      }
      if ((width === 390 || width === 1366) && page === signedIn && route !== "quiz.html") {
        const name = route.split(".")[0];
        await page.screenshot({ path: path.join(os.tmpdir(), `openquiz-${name}-${width}.png`), fullPage: true });
      }
    }
  }
});

test("sidebar keeps desktop preference and supports mobile open, Escape and lesson selection", async (t) => {
  const page = await setup(t);
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-card-question]");
  await page.locator("[data-sidebar-toggle]").waitFor({ state: "visible" });
  const navigation = page.locator("[data-sidebar] nav");
  const labels = page.locator("[data-sidebar-lessons] .oq-sidebar__lesson-label");
  assert.deepEqual(await labels.allTextContents(), database.lessons.map((lesson) => "Bài " + lesson.order + " · " + lesson.shortTitle));
  assert.ok(await navigation.evaluate((nav) => nav.scrollHeight <= nav.clientHeight));
  await page.locator("[data-sidebar-toggle]").click();
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-collapsed"), "true");
  await page.reload();
  await page.locator("[data-sidebar-toggle]").waitFor({ state: "visible" });
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-collapsed"), "true");
  await page.locator("[data-sidebar-toggle]").click();
  await page.setViewportSize({ width: 390, height: 364 });
  await page.locator("[data-mobile-sidebar-open]").click();
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-open"), "true");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-open"), "false");
  await page.locator("[data-mobile-sidebar-open]").click();
  assert.equal(await navigation.evaluate((nav) => getComputedStyle(nav).scrollbarWidth), "none");
  assert.ok(await labels.evaluateAll((items) => items.every((label) => label.scrollWidth <= label.clientWidth + 1)));
  const firstLabel = labels.first();
  const shortTitle = await firstLabel.textContent();
  await firstLabel.evaluate((label) => { label.textContent = "OOP".repeat(60); });
  assert.ok(await navigation.evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1));
  await firstLabel.evaluate((label, title) => { label.textContent = title; }, shortTitle);
  await navigation.hover();
  await page.mouse.wheel(0, 600);
  await page.waitForFunction(() => document.querySelector("[data-sidebar] nav").scrollTop > 0);
  await page.locator('[data-sidebar] [data-lesson-id="lesson-observer"]').click();
  assert.equal(await page.locator("[data-lesson-title]").textContent(), database.lessons.at(-1).title);
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-open"), "false");
  await page.setViewportSize({ width: 1366, height: 900 });
  assert.equal(await page.locator(".oq-app-shell").getAttribute("data-sidebar-collapsed"), "false");
});

test("changing an answer preserves radio elements, keyboard focus and skips unchanged draft writes", async (t) => {
  const page = await setup(t, { unlock: true });
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-workspace]");
  await page.evaluate(() => {
    window.originalOptions = Array.from(document.querySelectorAll("[data-quiz-options] input"));
    window.userStateWrites = 0;
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("openquiz-user-state:")) window.userStateWrites++;
      return originalSetItem.call(this, key, value);
    };
  });
  const firstInput = page.locator("[data-quiz-options] input").nth(0);
  await firstInput.check({ force: true });
  await firstInput.dispatchEvent("change");
  assert.equal(await page.evaluate(() => window.userStateWrites), 1);
  await firstInput.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("[data-quiz-options] input:checked").inputValue(), methodQuestions[0].options[1].id);
  assert.equal(await page.evaluate(() => window.originalOptions.every((input, index) => input === document.querySelectorAll("[data-quiz-options] input")[index])), true);
  assert.equal(await page.evaluate(() => document.activeElement === window.originalOptions[1]), true);
  assert.equal(await page.evaluate(() => window.userStateWrites), 2);
  await page.locator("[data-quiz-exit]").click();
  assert.equal(await page.evaluate(() => window.userStateWrites), 2);
  await page.locator('[data-quiz-library] [data-lesson-id="lesson-method"]').click();
  assert.equal(await page.evaluate(() => window.userStateWrites), 2);
  await page.locator("[data-question-next]").click();
  assert.equal(await page.evaluate(() => window.userStateWrites), 3);
  await page.locator("[data-quiz-exit]").click();
  assert.equal(await page.evaluate(() => window.userStateWrites), 3);
});

async function registerThroughForm(page, email, name = "Người học") {
  await goto(page, "/page/register.html", "[data-auth-form]");
  await page.locator("#full-name").fill(name);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill("Password123!");
  await page.locator("#confirm-password").fill("Password123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-card-question]").waitFor({ state: "visible" });
}

async function logoutThroughSidebar(page) {
  await page.locator("[data-logout]").waitFor({ state: "visible" });
  await page.locator("[data-logout]").click();
  await page.locator("[data-auth-form]").waitFor({ state: "visible" });
}

test("protected pages redirect to login and preserve the intended local destination", async (t) => {
  const page = await setup(t, { signedIn: false });
  for (const name of ["study", "quiz", "statistics"]) {
    await goto(page, `/page/${name}.html?lesson=lesson-method`, "[data-auth-form]");
    assert.equal(new URL(page.url()).searchParams.get("next"), `${name}.html?lesson=lesson-method`);
  }
  await goto(page, "/page/register.html?next=quiz.html%3Flesson%3Dlesson-method", "[data-auth-form]");
  await page.locator("#full-name").fill("Người mới");
  await page.locator("#email").fill("next@example.com");
  await page.locator("#password").fill("Password123!");
  await page.locator("#confirm-password").fill("Password123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-quiz-library]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
  assert.match(await page.locator("[data-quiz-error]").innerText(), /đánh giá tất cả thẻ/);
});

test("registration validates confirmation and duplicate emails, login validates credentials and isolates accounts", async (t) => {
  const page = await setup(t, { signedIn: false });
  await goto(page, "/page/register.html", "[data-auth-form]");
  await page.locator("#full-name").fill("Nguyễn Văn A");
  await page.locator("#email").fill("learner@example.com");
  await page.locator("#password").fill("Password123!");
  await page.locator("#confirm-password").fill("Different123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-auth-error]").waitFor({ state: "visible" });
  assert.match(await page.locator("[data-auth-error]").innerText(), /chưa khớp/);
  await page.locator("#confirm-password").fill("Password123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-card-question]").waitFor({ state: "visible" });
  assert.equal((await state(page)).quizAttempts.length, 0, "new accounts must not inherit demo attempts");
  const accountA = await page.evaluate(() => JSON.parse(localStorage.getItem("openquiz-session")).userId);
  await page.locator('[data-card-rating="review"]').click();
  await page.waitForFunction(() => document.querySelector("[data-card-position]").textContent === "2");
  await logoutThroughSidebar(page);
  await goto(page, "/page/register.html", "[data-auth-form]");
  await page.locator("#full-name").fill("Duplicate User");
  await page.locator("#email").fill("LEARNER@example.com");
  await page.locator("#password").fill("Password123!");
  await page.locator("#confirm-password").fill("Password123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-auth-error]").waitFor({ state: "visible" });
  assert.match(await page.locator("[data-auth-error]").innerText(), /đã được đăng ký/);
  await registerThroughForm(page, "other@example.com", "Tài khoản B");
  const second = await state(page);
  assert.equal(second.quizAttempts.length, 0);
  assert.equal(second.lessonProgress[0].knownFlashcardIds.length + second.lessonProgress[0].reviewFlashcardIds.length, 0);
  await logoutThroughSidebar(page);
  await page.locator("#email").fill("learner@example.com");
  await page.locator("#password").fill("Wrongpass123!");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.locator("[data-auth-error]").waitFor({ state: "visible" });
  assert.match(await page.locator("[data-auth-error]").innerText(), /không đúng/);
  await page.locator("#password").fill("Password123!");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await page.locator("[data-card-question]").waitFor({ state: "visible" });
  const first = await state(page);
  assert.equal(first.ownerId, accountA);
  assert.equal(first.lessonProgress[0].reviewFlashcardIds.length, 1);
  await page.reload();
  await page.locator("[data-card-question]").waitFor({ state: "visible" });
  const users = await page.evaluate(() => JSON.parse(localStorage.getItem("openquiz-users")));
  assert.equal(users.length, 2);
  assert.ok(!JSON.stringify(users).includes("Password123!"));
  assert.notEqual(users[0].passwordHash, users[1].passwordHash);
  assert.match(await page.locator("[data-account-name]").innerText(), /Nguyễn Văn A/);
});

test("quizzes require every flashcard rating, block direct URLs and relock after restarting a lesson", async (t) => {
  const page = await setup(t, { signedIn: false });
  await registerThroughForm(page, "locked@example.com");
  await goto(page, "/page/statistics.html", "[data-statistics-workspace]");
  assert.deepEqual(await page.locator(".oq-lesson-progress__summary").allTextContents(), database.lessons.map(() => "Chưa học"));
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  const locked = page.locator('[data-quiz-library] [data-lesson-id="lesson-method"]');
  assert.equal(await locked.getAttribute("data-quiz-locked"), "true");
  assert.match(await locked.getAttribute("href"), /study.html/);
  await locked.click();
  await page.locator("[data-card-question]").waitFor({ state: "visible" });
  await page.locator("[data-card-next]").click();
  await page.locator("[data-card-next]").click();
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-card-question]");
  await page.locator("[data-card-previous]").click();
  await page.locator("[data-card-previous]").click();
  await clickRating(page, "review");
  await clickRating(page, "known");
  await clickRating(page, "review");
  for (let i = 0; i < 6; i++) {
    await clickRating(page, "known");
  }
  assert.equal(await page.locator("[data-card-position]").innerText(), "10");
  assert.equal(await page.locator("[data-result-dialog]").isVisible(), false);
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  assert.equal(await locked.getAttribute("data-quiz-locked"), "true");
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-card-question]");
  await clickRating(page, "known");
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-continue-quiz]").isVisible(), true);
  await page.locator("[data-continue-quiz]").click();
  await page.locator("[data-quiz-workspace]").waitFor({ state: "visible" });
  await page.reload();
  await page.locator("[data-quiz-workspace]").waitFor({ state: "visible" });
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-card-question]");
  await page.locator('[data-card-rating="known"]').click();
  await page.locator("[data-result-dialog]").waitFor({ state: "visible" });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("[data-study-restart]").click();
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
});

test("auth pages fit phones and reject external redirect destinations", async (t) => {
  const page = await setup(t, { signedIn: false });
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["login", "register"]) {
      await goto(page, `/page/${route}.html`, "[data-auth-form]");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
  }
  await goto(page, "/page/login.html?next=https://example.com/", "[data-auth-form]");
  assert.equal(await page.evaluate(async () => (await import("/js/auth.js")).getNextPage()), "./study.html");
  await page.screenshot({ path: path.join(os.tmpdir(), "openquiz-register-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await goto(page, "/page/register.html", "[data-auth-form]");
  await page.screenshot({ path: path.join(os.tmpdir(), "openquiz-register-mobile.png"), fullPage: true });
});

test("signing out in another tab redirects a protected page and cannot overwrite another user's progress", async (t) => {
  const page = await setup(t);
  await goto(page, "/page/study.html?lesson=lesson-method", "[data-card-question]");
  const second = await page.context().newPage();
  await second.goto(base + "/page/intro.html");
  await second.evaluate(() => localStorage.removeItem("openquiz-session"));
  await page.locator("[data-auth-form]").waitFor({ state: "visible" });
  assert.match(page.url(), /login.html/);
  const warning = await page.evaluate(async () => {
    const data = await import("/js/data.js");
    return data.writeUserState({ ownerId: "someone-else", lessonProgress: [], quizAttempts: [], activities: [] });
  });
  assert.match(warning, /Tài khoản đã thay đổi/);
});

test("an open quiz cannot submit or restore old completion after the lesson is restarted in another tab", async (t) => {
  const page = await setup(t, { unlock: true });
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-workspace]");
  for (const [index, answer] of methodAnswers.entries()) {
    await page.locator('[data-option-id="' + answer + '"]').check({ force: true });
    if (index < methodAnswers.length - 1) await page.locator("[data-question-next]").click();
  }
  const second = await page.context().newPage();
  await second.goto(base + "/page/intro.html");
  await second.evaluate(() => {
    const session = JSON.parse(localStorage.getItem("openquiz-session"));
    const key = "openquiz-user-state:" + session.userId;
    const data = JSON.parse(localStorage.getItem(key));
    data.lessonProgress[1].knownFlashcardIds = [];
    data.lessonProgress[1].reviewFlashcardIds = [];
    data.lessonProgress[1].status = "in_progress";
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.locator("[data-question-next]").click();
  await page.locator("[data-quiz-library]").waitFor({ state: "visible" });
  const saved = await state(page);
  assert.equal(saved.quizAttempts.length, 1);
  assert.equal(saved.lessonProgress[1].knownFlashcardIds.length, 0);
  await goto(page, "/page/quiz.html?lesson=lesson-method", "[data-quiz-library]");
  assert.equal(await page.locator("[data-quiz-workspace]").isVisible(), false);
});

test("unreadable account data and failed storage writes do not silently create a session", async (t) => {
  const page = await setup(t, { signedIn: false });
  await goto(page, "/page/register.html", "[data-auth-form]");
  await page.evaluate(() => localStorage.setItem("openquiz-users", "{broken"));
  const message = await page.evaluate(async () => {
    try {
      await (await import("/js/auth.js")).registerUser("Người học", "broken@example.com", "Password123!", "Password123!");
    } catch (error) { return error.message; }
  });
  assert.match(message, /tài khoản bị lỗi/);
  assert.equal(await page.evaluate(() => localStorage.getItem("openquiz-users")), "{broken");
  assert.equal(await page.evaluate(() => localStorage.getItem("openquiz-session")), null);
  await page.evaluate(() => {
    localStorage.removeItem("openquiz-users");
    Storage.prototype.setItem = () => { throw new DOMException("quota", "QuotaExceededError"); };
  });
  await page.locator("#full-name").fill("Người học");
  await page.locator("#email").fill("quota@example.com");
  await page.locator("#password").fill("Password123!");
  await page.locator("#confirm-password").fill("Password123!");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await page.locator("[data-auth-error]").waitFor({ state: "visible" });
  assert.match(await page.locator("[data-auth-error]").innerText(), /Không thể lưu tài khoản/);
  assert.equal(await page.evaluate(() => localStorage.getItem("openquiz-session")), null);
});
