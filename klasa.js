// klasa.js — Logika Wirtualnych Klas (Tryb Nauczyciela i Tryb Ucznia) — APEX Quiz
import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const loaderBox = document.getElementById("class-loader-box");
const loaderTitle = document.getElementById("class-loader-title");
const loaderDesc = document.getElementById("class-loader-desc");
const loginBtn = document.getElementById("class-login-btn");
const paywallBox = document.getElementById("class-paywall-box");
const topbarControls = document.getElementById("class-topbar-controls");

const teacherWorkspace = document.getElementById("teacher-workspace");
const studentWorkspace = document.getElementById("student-workspace");
const btnRoleTeacher = document.getElementById("btn-role-teacher");
const btnRoleStudent = document.getElementById("btn-role-student");
const topbarClassSelect = document.getElementById("topbar-class-select");

let currentUser = null;
let currentUserNick = "Użytkownik";
let activeRole = "teacher"; // "teacher" | "student"
let teacherClasses = [];
let studentMemberships = []; // { memberId, status, classData }
let selectedTeacherClassId = "";
let selectedStudentClassId = "";

// 1. SPRAWDZENIE ZALOGOWANIA I AKTYWNEGO PAKIETU
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    loaderTitle.textContent = "🔐 Wymagane logowanie";
    loaderDesc.textContent = "Zaloguj się na swoje konto APEX Quiz, aby otworzyć Wirtualne Klasy.";
    loginBtn.classList.remove("hidden");
    return;
  }

  currentUser = user;
  try {
    const userSnap = await getDoc(doc(db, "users", user.uid));
    let userPlan = "free";
    if (userSnap.exists()) {
      const data = userSnap.data();
      userPlan = data.plan || "free";
      if (data.trialEndsAtMs && userPlan === "monthly" && Number(data.trialEndsAtMs) <= Date.now()) {
        userPlan = "free";
      }
      currentUserNick = data.imie_ucznia || (user.displayName ? user.displayName.split(" ")[0] : user.email.split("@")[0]);
      document.getElementById("topbar-avatar").textContent = data.avatar || "🦊";
    } else {
      currentUserNick = user.displayName ? user.displayName.split(" ")[0] : user.email.split("@")[0];
    }
    document.getElementById("topbar-username").textContent = currentUserNick;

    // Wymóg aktywnego (niedarmowego) konta
    if (userPlan === "free") {
      loaderBox.classList.add("hidden");
      paywallBox.classList.remove("hidden");
      return;
    }

    await refreshAllClassesData();

    // Automatyczny wybór roli przy wejściu: Nauczyciel jeśli ma własną klasę, w przeciwnym razie Uczeń
    if (teacherClasses.length > 0) {
      switchRole("teacher");
    } else {
      switchRole("student");
    }

    loaderBox.classList.add("hidden");
    topbarControls.classList.remove("hidden");
  } catch (err) {
    loaderTitle.textContent = "❌ Błąd ładowania klas";
    loaderDesc.textContent = err.message;
  }
});

async function refreshAllClassesData() {
  // 1) Pobierz klasy prowadzone jako Nauczyciel
  const tSnap = await getDocs(query(collection(db, "classes"), where("teacherUid", "==", currentUser.uid)));
  teacherClasses = [];
  tSnap.forEach((d) => teacherClasses.push({ id: d.id, ...d.data() }));
  teacherClasses.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  if (!selectedTeacherClassId || !teacherClasses.some((c) => c.id === selectedTeacherClassId)) {
    selectedTeacherClassId = teacherClasses[0]?.id || "";
  }

  // 2) Pobierz członkostwa jako Uczeń
  const mSnap = await getDocs(query(collection(db, "class_members"), where("studentUid", "==", currentUser.uid)));
  studentMemberships = [];
  for (const mDoc of mSnap.docs) {
    const mData = mDoc.data();
    const cSnap = await getDoc(doc(db, "classes", mData.classId));
    if (cSnap.exists()) {
      studentMemberships.push({
        memberId: mDoc.id,
        status: mData.status || "active",
        joinedAtMs: mData.joinedAtMs || 0,
        classData: { id: cSnap.id, ...cSnap.data() }
      });
    }
  }
  studentMemberships.sort((a, b) => (b.joinedAtMs || 0) - (a.joinedAtMs || 0));

  const activeStudentClasses = studentMemberships.filter((m) => m.status === "active");
  if (!selectedStudentClassId || !activeStudentClasses.some((m) => m.classData.id === selectedStudentClassId)) {
    selectedStudentClassId = activeStudentClasses[0]?.classData.id || "";
  }
}

// 2. PRZEŁĄCZNIK ROLI (NAUCZYCIEL / UCZEŃ) I LISTA ROZWIJANA KLAS W NAGŁÓWKU
function switchRole(role) {
  activeRole = role;

  if (role === "teacher") {
    btnRoleTeacher.style.background = "#38bdf8";
    btnRoleTeacher.style.color = "#0d1117";
    btnRoleStudent.style.background = "transparent";
    btnRoleStudent.style.color = "#8b949e";

    studentWorkspace.classList.add("hidden");
    teacherWorkspace.classList.remove("hidden");
    populateTopbarClassDropdown();
    renderTeacherWorkspace();
  } else {
    btnRoleStudent.style.background = "#56d364";
    btnRoleStudent.style.color = "#0d1117";
    btnRoleTeacher.style.background = "transparent";
    btnRoleTeacher.style.color = "#8b949e";

    teacherWorkspace.classList.add("hidden");
    studentWorkspace.classList.remove("hidden");
    populateTopbarClassDropdown();
    renderStudentWorkspace();
  }
}

function populateTopbarClassDropdown() {
  topbarClassSelect.innerHTML = "";
  if (activeRole === "teacher") {
    if (teacherClasses.length === 0) {
      topbarClassSelect.innerHTML = `<option value="">— Brak Twoich klas —</option>`;
      return;
    }
    teacherClasses.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = `🏫 ${c.name} (${c.code})`;
      if (c.id === selectedTeacherClassId) opt.selected = true;
      topbarClassSelect.appendChild(opt);
    });
  } else {
    const activeList = studentMemberships.filter((m) => m.status === "active");
    if (activeList.length === 0) {
      topbarClassSelect.innerHTML = `<option value="">— Brak aktywnych klas —</option>`;
      return;
    }
    activeList.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.classData.id;
      opt.textContent = `🎒 ${m.classData.name}`;
      if (m.classData.id === selectedStudentClassId) opt.selected = true;
      topbarClassSelect.appendChild(opt);
    });
  }
}

btnRoleTeacher.addEventListener("click", () => switchRole("teacher"));
btnRoleStudent.addEventListener("click", () => switchRole("student"));

topbarClassSelect.addEventListener("change", () => {
  const val = topbarClassSelect.value;
  if (activeRole === "teacher") {
    selectedTeacherClassId = val;
    renderTeacherWorkspace();
  } else {
    selectedStudentClassId = val;
    renderStudentWorkspace();
  }
});

// 3. TWORZENIE NOWEJ KLASY PRZEZ NAUCZYCIELA
const createClassCard = document.getElementById("create-class-card");
document.getElementById("btn-open-create-class").addEventListener("click", () => {
  createClassCard.classList.toggle("hidden");
});
document.getElementById("btn-close-create-class").addEventListener("click", () => {
  createClassCard.classList.add("hidden");
});

document.getElementById("create-class-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-submit-create-class");
  btn.disabled = true;
  btn.textContent = "⏳ Tworzę klasę...";

  try {
    const name = document.getElementById("new-class-name").value.trim();
    const subject = document.getElementById("new-class-subject").value.trim();
    const autoApprove = document.getElementById("new-class-auto-approve").checked;
    const code = "KLA-" + Math.floor(100 + Math.random() * 900);

    const docRef = await addDoc(collection(db, "classes"), {
      teacherUid: currentUser.uid,
      teacherName: currentUserNick,
      name: name,
      subject: subject,
      code: code,
      autoApprove: autoApprove,
      createdAtMs: Date.now()
    });

    document.getElementById("create-class-form").reset();
    createClassCard.classList.add("hidden");
    selectedTeacherClassId = docRef.id;
    await refreshAllClassesData();
    populateTopbarClassDropdown();
    renderTeacherWorkspace();
  } catch (err) {
    alert("❌ Nie udało się utworzyć klasy: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Utwórz klasę i wygeneruj kod";
  }
});

// 4. RENDEROWANIE PULPITU NAUCZYCIELA I ZADAWANIE QUIZÓW
const assignQuizCard = document.getElementById("assign-quiz-card");
const assignRuleSelect = document.getElementById("assign-rule-type");
const assignAttemptsWrap = document.getElementById("assign-attempts-wrap");
const assignPctWrap = document.getElementById("assign-pct-wrap");

assignRuleSelect.addEventListener("change", () => {
  if (assignRuleSelect.value === "min_pct") {
    assignAttemptsWrap.classList.add("hidden");
    assignPctWrap.classList.remove("hidden");
  } else {
    assignPctWrap.classList.add("hidden");
    assignAttemptsWrap.classList.remove("hidden");
  }
});

document.getElementById("btn-open-assign-quiz").addEventListener("click", async () => {
  assignQuizCard.classList.toggle("hidden");
  if (!assignQuizCard.classList.contains("hidden")) {
    const sel = document.getElementById("assign-quiz-select");
    sel.innerHTML = `<option value="">⏳ Ładuję Twoje quizy...</option>`;
    const qSnap = await getDocs(query(collection(db, "quizzes"), where("ownerUid", "==", currentUser.uid)));
    const list = [];
    qSnap.forEach((d) => list.push({ id: d.id, ...d.data() }));
    list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    sel.innerHTML = `<option value="">— Wybierz quiz z biblioteki —</option>`;
    list.forEach((q) => {
      const opt = document.createElement("option");
      opt.value = q.id;
      opt.textContent = `${q.tytul} (${Array.isArray(q.pytania) ? q.pytania.length : 0} pyt.)`;
      sel.appendChild(opt);
    });
  }
});

document.getElementById("btn-close-assign-quiz").addEventListener("click", () => {
  assignQuizCard.classList.add("hidden");
});

document.getElementById("assign-quiz-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selectedTeacherClassId) return;

  const btn = document.getElementById("btn-submit-assign-quiz");
  btn.disabled = true;
  btn.textContent = "⏳ Publikuję zadanie...";

  try {
    const quizId = document.getElementById("assign-quiz-select").value;
    const qSnap = await getDoc(doc(db, "quizzes", quizId));
    if (!qSnap.exists()) throw new Error("Nie znaleziono wybranego quizu.");
    const qData = qSnap.data();

    const deadlineVal = document.getElementById("assign-deadline").value;
    const deadlineMs = deadlineVal ? new Date(deadlineVal).getTime() : null;
    const ruleType = assignRuleSelect.value;
    const maxAttempts = ruleType === "attempts" ? Number(document.getElementById("assign-max-attempts").value) : null;
    const minPct = ruleType === "min_pct" ? Number(document.getElementById("assign-min-pct").value) : null;

    await addDoc(collection(db, "class_assignments"), {
      classId: selectedTeacherClassId,
      teacherUid: currentUser.uid,
      quizId: quizId,
      quizTitle: qData.tytul || "Quiz",
      quizSubject: qData.przedmiot || "Ogólny",
      questionsCount: Array.isArray(qData.pytania) ? qData.pytania.length : 0,
      deadlineMs: deadlineMs,
      ruleType: ruleType,
      maxAttempts: maxAttempts,
      minPct: minPct,
      createdAtMs: Date.now()
    });

    document.getElementById("assign-quiz-form").reset();
    assignAttemptsWrap.classList.remove("hidden");
    assignPctWrap.classList.add("hidden");
    assignQuizCard.classList.add("hidden");
    await renderTeacherWorkspace();
  } catch (err) {
    alert("❌ Błąd publikacji zadania: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "📤 Opublikuj zadanie dla klasy";
  }
});

// Przełączanie podzakładek Nauczyciela (Zadania i statystyki / Uczniowie)
document.querySelectorAll(".teacher-subtab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".teacher-subtab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const sub = btn.getAttribute("data-subtab");
    document.getElementById("teacher-subtab-assignments").classList.toggle("hidden", sub !== "assignments");
    document.getElementById("teacher-subtab-students").classList.toggle("hidden", sub !== "students");
  });
});

document.getElementById("btn-copy-class-invite").addEventListener("click", async () => {
  const cls = teacherClasses.find((c) => c.id === selectedTeacherClassId);
  if (!cls) return;
  const url = new URL("klasa.html", window.location.origin).href;
  const msg = `🏫 Dołącz do mojej wirtualnej klasy „${cls.name}” w APEX Quiz!\n1. Wejdź na: ${url}\n2. Wybierz Tryb Ucznia -> Dołącz do klasy kodem\n3. Wpisz kod: ${cls.code}`;
  try {
    await navigator.clipboard.writeText(msg);
    alert(`✅ Skopiowano zaproszenie do klasy „${cls.name}” (Kod: ${cls.code})!`);
  } catch (_) {
    prompt("Skopiuj zaproszenie dla uczniów:", msg);
  }
});

document.getElementById("btn-delete-class").addEventListener("click", async () => {
  const cls = teacherClasses.find((c) => c.id === selectedTeacherClassId);
  if (!cls) return;
  if (!confirm(`Czy na pewno usunąć klasę „${cls.name}”?`)) return;
  await deleteDoc(doc(db, "classes", cls.id));
  await refreshAllClassesData();
  populateTopbarClassDropdown();
  renderTeacherWorkspace();
});

async function renderTeacherWorkspace() {
  const emptyBox = document.getElementById("teacher-empty-box");
  const detailsBox = document.getElementById("teacher-class-details");
  const heading = document.getElementById("teacher-class-heading");

  if (teacherClasses.length === 0 || !selectedTeacherClassId) {
    heading.textContent = "Twoje Wirtualne Klasy";
    emptyBox.classList.remove("hidden");
    detailsBox.classList.add("hidden");
    return;
  }

  const cls = teacherClasses.find((c) => c.id === selectedTeacherClassId);
  heading.textContent = `${cls.name}${cls.subject ? " • " + cls.subject : ""}`;
  document.getElementById("teacher-class-code").textContent = cls.code;
  emptyBox.classList.add("hidden");
  detailsBox.classList.remove("hidden");

  // Pobierz członków klasy, zadania i wszystkie podejścia do zadań tej klasy
  const [membersSnap, assignSnap, attemptsSnap] = await Promise.all([
    getDocs(query(collection(db, "class_members"), where("classId", "==", cls.id))),
    getDocs(query(collection(db, "class_assignments"), where("classId", "==", cls.id))),
    getDocs(query(collection(db, "quiz_attempts"), where("classId", "==", cls.id)))
  ]);

  const members = [];
  membersSnap.forEach((d) => members.push({ id: d.id, ...d.data() }));
  const activeMembers = members.filter((m) => m.status === "active");

  const assignments = [];
  assignSnap.forEach((d) => assignments.push({ id: d.id, ...d.data() }));
  assignments.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const attempts = [];
  attemptsSnap.forEach((d) => attempts.push({ id: d.id, ...d.data() }));

  document.getElementById("teacher-assign-count").textContent = assignments.length;
  document.getElementById("teacher-students-count").textContent = members.length;

  // A) Renderowanie listy zadań + dziennika wyników uczniów
  const assignContainer = document.getElementById("teacher-subtab-assignments");
  if (assignments.length === 0) {
    assignContainer.innerHTML = `<div class="empty-state"><p>Brak zadanych quizów w tej klasie. Kliknij <strong>„📝 Zadaj quiz klasie”</strong> powyżej.</p></div>`;
  } else {
    assignContainer.innerHTML = assignments.map((asg) => {
      const ruleTxt = asg.ruleType === "min_pct"
        ? `🎯 Próg zaliczenia: min. ${asg.minPct}%`
        : `🔢 Limit podejść: maks. ${asg.maxAttempts}×`;
      const deadlineTxt = asg.deadlineMs
        ? `⏰ Termin: ${new Date(asg.deadlineMs).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`
        : "⏰ Bez terminu";

      const asgAttempts = attempts.filter((a) => a.assignId === asg.id);
      const studentRows = activeMembers.map((st) => {
        const stAttempts = asgAttempts.filter((a) => a.studentUid === st.studentUid);
        const evalRes = evaluateAssignmentProgress(asg, stAttempts);

        let statusBadge = `<span style="color: #8b949e;">📌 Do zrobienia</span>`;
        if (evalRes.status === "done") {
          statusBadge = `<span style="color: #56d364; font-weight: 700;">✅ Zrobione${evalRes.late ? " (po terminie)" : ""}</span>`;
        } else if (evalRes.status === "in_progress") {
          statusBadge = `<span style="color: #fbbf24; font-weight: 700;">⏳ W trakcie</span>`;
        }

        const bestTxt = stAttempts.length > 0 ? `<strong>${evalRes.bestPct}%</strong> (${evalRes.bestScore}/${evalRes.total})` : "—";
        return `
          <tr style="border-bottom: 1px solid #21262d;">
            <td style="padding: 8px 10px;">👤 ${st.studentName}</td>
            <td style="padding: 8px 10px;">${statusBadge}</td>
            <td style="padding: 8px 10px;">${stAttempts.length}${asg.ruleType === "attempts" ? " / " + asg.maxAttempts : ""}</td>
            <td style="padding: 8px 10px;">${bestTxt}</td>
          </tr>
        `;
      }).join("");

           return `
        <div style="background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 16px; margin-bottom: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;">
            <div>
              <h4 style="margin: 0 0 4px; color: #ffffff;">📘 ${asg.quizTitle}</h4>
              <div style="font-size: 0.85rem; color: #8b949e; display: flex; gap: 14px; flex-wrap: wrap;">
                <span>${ruleTxt}</span>
                <span>${deadlineTxt}</span>
              </div>
            </div>
            <button type="button" class="btn-ghost btn-del-assign" data-id="${asg.id}" style="color: #f87171; font-size: 0.84rem;">🗑️ Usuń zadanie</button>
          </div>
          ${activeMembers.length === 0
            ? `<p class="muted-text" style="margin: 0;">Brak zatwierdzonych uczniów w klasie.</p>`
            : `<div style="overflow-x: auto; background: #0d1117; border: 1px solid #30363d; border-radius: 8px;">
                <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 0.9rem;">
                  <thead>
                    <tr style="border-bottom: 1px solid #30363d; color: #8b949e; font-size: 0.82rem;">
                      <th style="padding: 8px 10px;">Uczeń</th>
                      <th style="padding: 8px 10px;">Status</th>
                      <th style="padding: 8px 10px;">Podejścia</th>
                      <th style="padding: 8px 10px;">Najlepszy wynik</th>
                    </tr>
                  </thead>
                  <tbody>${studentRows}</tbody>
                </table>
              </div>`}
        </div>
      `;
    }).join("");

    assignContainer.querySelectorAll(".btn-del-assign").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Usunąć to zadanie z klasy?")) return;
        await deleteDoc(doc(db, "class_assignments", btn.getAttribute("data-id")));
        renderTeacherWorkspace();
      });
    });
  }

  // B) Renderowanie listy uczniów (akceptacja oczekujących / usuwanie)
  const studentsContainer = document.getElementById("teacher-subtab-students");
  if (members.length === 0) {
    studentsContainer.innerHTML = `<div class="empty-state"><p>Żaden uczeń nie dołączył jeszcze kodem <strong>${cls.code}</strong>.</p></div>`;
  } else {
    studentsContainer.innerHTML = members.map((m) => `
      <div style="background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 12px 16px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
        <div>
          <strong>👤 ${m.studentName}</strong>
          <span style="margin-left: 10px; font-size: 0.84rem; color: ${m.status === "active" ? "#56d364" : "#fbbf24"};">
            ${m.status === "active" ? "✅ Aktywny w klasie" : "⏳ Oczekuje na akceptację"}
          </span>
        </div>
        <div style="display: flex; gap: 8px;">
          ${m.status !== "active" ? `<button type="button" class="btn-primary btn-approve-member" data-id="${m.id}" style="padding: 6px 12px; font-size: 0.84rem;">✅ Akceptuj</button>` : ""}
          <button type="button" class="btn-ghost btn-remove-member" data-id="${m.id}" style="color: #f87171; font-size: 0.84rem;">✖ Usuń</button>
        </div>
      </div>
    `).join("");

    studentsContainer.querySelectorAll(".btn-approve-member").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await setDoc(doc(db, "class_members", btn.getAttribute("data-id")), { status: "active" }, { merge: true });
        renderTeacherWorkspace();
      });
    });

    studentsContainer.querySelectorAll(".btn-remove-member").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Usunąć ucznia z klasy?")) return;
        await deleteDoc(doc(db, "class_members", btn.getAttribute("data-id")));
        renderTeacherWorkspace();
      });
    });
  }
}
// 5. POMOCNICZA OCENA POSTĘPU ZADANIA (DO ZROBIENIA / W TRAKCIE / ZROBIONE)
function evaluateAssignmentProgress(asg, attemptsList) {
  if (!attemptsList || attemptsList.length === 0) {
    return { status: "todo", bestPct: 0, bestScore: 0, total: asg.questionsCount || 0, late: false };
  }

  let bestPct = 0;
  let bestScore = 0;
  let total = asg.questionsCount || 0;
  let passedInTime = false;
  let passedLate = false;

  attemptsList.forEach((a) => {
    const p = Number(a.pct) || 0;
    if (p >= bestPct) {
      bestPct = p;
      bestScore = Number(a.score) || 0;
      total = Number(a.total) || total;
    }
    const isLate = asg.deadlineMs && Number(a.finishedAtMs) > Number(asg.deadlineMs);
    if (asg.ruleType === "min_pct" && p >= Number(asg.minPct || 80)) {
      if (isLate) passedLate = true;
      else passedInTime = true;
    }
  });

  if (asg.ruleType === "min_pct") {
    if (passedInTime) return { status: "done", bestPct, bestScore, total, late: false };
    if (passedLate) return { status: "done", bestPct, bestScore, total, late: true };
    return { status: "in_progress", bestPct, bestScore, total, late: false };
  } else {
    const maxAtt = Number(asg.maxAttempts || 1);
    if (attemptsList.length >= maxAtt) {
      const lastAttempt = attemptsList[attemptsList.length - 1];
      const isLastLate = asg.deadlineMs && Number(lastAttempt?.finishedAtMs) > Number(asg.deadlineMs);
      return { status: "done", bestPct, bestScore, total, late: Boolean(isLastLate) };
    }
    return { status: "in_progress", bestPct, bestScore, total, late: false };
  }
}

// 6. PULPIT UCZNIA: DOŁĄCZANIE KODEM ORAZ 3 SEKCJE ZADAŃ
const joinClassCard = document.getElementById("join-class-card");
document.getElementById("btn-open-join-class").addEventListener("click", () => {
  joinClassCard.classList.toggle("hidden");
});
document.getElementById("btn-close-join-class").addEventListener("click", () => {
  joinClassCard.classList.add("hidden");
});

document.getElementById("join-class-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-submit-join-class");
  btn.disabled = true;
  btn.textContent = "⏳ Sprawdzam kod...";

  try {
    const rawCode = document.getElementById("join-class-code-input").value.trim().toUpperCase();
    const cSnap = await getDocs(query(collection(db, "classes"), where("code", "==", rawCode)));
    if (cSnap.empty) {
      alert("❌ Nie znaleziono klasy o podanym kodzie. Sprawdź literówki i spróbuj ponownie.");
      return;
    }

    const classDoc = cSnap.docs[0];
    const classData = classDoc.data();

    if (studentMemberships.some((m) => m.classData.id === classDoc.id)) {
      alert("ℹ️ Już wysłałeś zgłoszenie lub należysz do tej klasy.");
      joinClassCard.classList.add("hidden");
      return;
    }

    const initialStatus = classData.autoApprove ? "active" : "pending";
    await addDoc(collection(db, "class_members"), {
      classId: classDoc.id,
      teacherUid: classData.teacherUid,
      studentUid: currentUser.uid,
      studentName: currentUserNick,
      status: initialStatus,
      joinedAtMs: Date.now()
    });

    document.getElementById("join-class-form").reset();
    joinClassCard.classList.add("hidden");
    await refreshAllClassesData();
    if (initialStatus === "active") {
      selectedStudentClassId = classDoc.id;
      alert(`🎉 Dołączyłeś do klasy „${classData.name}”! Zadania są już aktywne.`);
    } else {
      alert(`⏳ Zgłoszenie do klasy „${classData.name}” zostało wysłane! Gdy nauczyciel je zaakceptuje, klasa pojawi się na Twojej liście.`);
    }
    populateTopbarClassDropdown();
    renderStudentWorkspace();
  } catch (err) {
    alert("❌ Błąd dołączania do klasy: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Dołącz do klasy";
  }
});
async function renderStudentWorkspace() {
  const emptyBox = document.getElementById("student-empty-box");
  const detailsBox = document.getElementById("student-class-details");
  const heading = document.getElementById("student-class-heading");

  const activeList = studentMemberships.filter((m) => m.status === "active");
  const pendingList = studentMemberships.filter((m) => m.status === "pending");

  if (activeList.length === 0 || !selectedStudentClassId) {
    heading.textContent = "Moje Klasy i Zadania";
    emptyBox.classList.remove("hidden");
    if (pendingList.length > 0) {
      emptyBox.innerHTML = `<p>⏳ Masz <strong>${pendingList.length}</strong> zgłoszenie oczekujące na akceptację przez nauczyciela (${pendingList.map((p) => p.classData.name).join(", ")}).</p>`;
    }
    detailsBox.classList.add("hidden");
    return;
  }

  const currentMember = activeList.find((m) => m.classData.id === selectedStudentClassId);
  const cls = currentMember.classData;
  heading.textContent = `🎒 ${cls.name} (Nauczyciel: ${cls.teacherName || "Prowadzący"})`;
  emptyBox.classList.add("hidden");
  detailsBox.classList.remove("hidden");

  const [assignSnap, attemptsSnap] = await Promise.all([
    getDocs(query(collection(db, "class_assignments"), where("classId", "==", cls.id))),
    getDocs(query(collection(db, "quiz_attempts"), where("studentUid", "==", currentUser.uid)))
  ]);

  const assignments = [];
  assignSnap.forEach((d) => assignments.push({ id: d.id, ...d.data() }));
  assignments.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const myAttempts = [];
  attemptsSnap.forEach((d) => myAttempts.push({ id: d.id, ...d.data() }));

  const todoList = [];
  const progressList = [];
  const doneList = [];
  let sumBestPct = 0;
  let attemptedTasksCount = 0;

  assignments.forEach((asg) => {
    const taskAttempts = myAttempts.filter((a) => a.assignId === asg.id);
    const evalRes = evaluateAssignmentProgress(asg, taskAttempts);
    if (taskAttempts.length > 0) {
      sumBestPct += evalRes.bestPct;
      attemptedTasksCount++;
    }
    const item = { asg, taskAttempts, evalRes };
    if (evalRes.status === "done") doneList.push(item);
    else if (evalRes.status === "in_progress") progressList.push(item);
    else todoList.push(item);
  });

  document.getElementById("stat-student-todo").textContent = todoList.length;
  document.getElementById("stat-student-progress").textContent = progressList.length;
  document.getElementById("stat-student-done").textContent = doneList.length;
  document.getElementById("stat-student-avg").textContent = attemptedTasksCount > 0 ? `${Math.round(sumBestPct / attemptedTasksCount)}%` : "—";

  document.getElementById("count-todo").textContent = todoList.length;
  document.getElementById("count-progress").textContent = progressList.length;
  document.getElementById("count-done").textContent = doneList.length;

  renderStudentTaskCards("list-student-todo", todoList, cls.id, "todo");
  renderStudentTaskCards("list-student-progress", progressList, cls.id, "in_progress");
  renderStudentTaskCards("list-student-done", doneList, cls.id, "done");
}

function renderStudentTaskCards(containerId, items, classId, sectionType) {
  const el = document.getElementById(containerId);
  if (items.length === 0) {
    el.innerHTML = `<p class="muted-text" style="grid-column: 1 / -1; margin: 0 0 8px;">Brak zadań w tej sekcji.</p>`;
    return;
  }

  el.innerHTML = items.map(({ asg, taskAttempts, evalRes }) => {
    const ruleTxt = asg.ruleType === "min_pct"
      ? `🎯 Cel: min. ${asg.minPct}% (Twój rekord: ${evalRes.bestPct}%)`
      : `🔢 Podejścia: ${taskAttempts.length} / ${asg.maxAttempts}`;
    const deadlineTxt = asg.deadlineMs
      ? `⏰ Termin: ${new Date(asg.deadlineMs).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
      : "⏰ Bez terminu";

    const playHref = `quiz.html?id=${encodeURIComponent(asg.quizId)}&assignId=${encodeURIComponent(asg.id)}&classId=${encodeURIComponent(classId)}`;
    const btnLabel = sectionType === "todo" ? "🚀 Rozpocznij zadanie" : sectionType === "in_progress" ? "🔄 Kontynuuj / Popraw wynik" : "👀 Zobacz / Ćwicz dalej";

    return `
      <article class="quiz-tile">
        <div>
          <div class="quiz-meta">
            <span>📘 ${asg.quizSubject || "Ogólny"}</span>
            <span>${asg.questionsCount || "?"} pytań</span>
          </div>
          <h4>${asg.quizTitle}</h4>
          <p class="muted-text" style="margin-bottom: 6px;">${ruleTxt}</p>
          <p class="muted-text" style="font-size: 0.84rem;">${deadlineTxt}</p>
        </div>
        <div class="quiz-tile-actions">
          <a href="${playHref}" class="btn-primary" style="text-decoration: none; text-align: center;">${btnLabel}</a>
        </div>
      </article>
    `;
  }).join("");
}
