// dashboard.js — Logika autoryzacji, bazy Firestore i odtwarzacza quizów (APEX Quiz)
import { auth, db, googleProvider } from "./firebase-config.js";
import { APEX_CONFIG, compressImagesBatch } from "./apex-config.js";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";  

const authSection = document.getElementById("auth-section");
const dashboardSection = document.getElementById("dashboard-section");
const playerSection = document.getElementById("player-section");
const btnLogout = document.getElementById("btn-logout");
const authError = document.getElementById("auth-error");

const quizzesGrid = document.getElementById("quizzes-grid");
const emptyState = document.getElementById("empty-state");
const quizzesCountEl = document.getElementById("quizzes-count");

const FREE_DELETE_LIMIT = APEX_CONFIG.FREE_DELETE_LIMIT; // Łatwa zmiana limitu kasowania dla planu Start (docelowo np. 1 lub 2)

let currentUser = null;
let currentUserPlan = "free";
let freeDeletesUsed = 0;
let userQuizzes = [];
let activeQuiz = null;
let currentQIndex = 0;
let score = 0;

function showError(msg) {
  authError.textContent = msg;
  authError.classList.remove("hidden");
}
function clearError() {
  authError.textContent = "";
  authError.classList.add("hidden");
}

// 1. LOGOWANIE GOOGLE / E-MAIL
document.getElementById("btn-google-login").addEventListener("click", async () => {
  clearError();
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    showError("Błąd logowania Google: " + err.message);
  }
});

document.getElementById("email-auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;
  try {
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (err) {
    showError("Nie udało się zalogować (sprawdź e-mail/hasło lub kliknij Załóż konto).");
  }
});

document.getElementById("btn-email-register").addEventListener("click", async () => {
  clearError();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;
  if (!email || pass.length < 6) {
    showError("Wpisz poprawny adres e-mail i hasło (minimum 6 znaków).");
    return;
  }
  try {
    await createUserWithEmailAndPassword(auth, email, pass);
  } catch (err) {
    showError("Błąd rejestracji: " + err.message);
  }
});

btnLogout.addEventListener("click", () => signOut(auth));

// 2. OBSERWATOR STANU ZALOGOWANIA
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (!user) {
    authSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    playerSection.classList.add("hidden");
    btnLogout.classList.add("hidden");
    return;
  }

  authSection.classList.add("hidden");
  playerSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
  btnLogout.classList.remove("hidden");

  const displayName = user.displayName || user.email.split("@")[0];
  document.getElementById("user-greeting").textContent = `Cześć, ${displayName}! 👋`;
  document.getElementById("user-email-label").textContent = user.email;

  await ensureUserProfile(user);
  await claimPendingTempQuiz(user.uid);
  await loadUserQuizzes(user.uid);
});

async function ensureUserProfile(user) {
  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);
  const planBadge = document.getElementById("user-plan-badge");
  const hasProInvite = localStorage.getItem("apex_unlock_pro") === "1";

  const labels = {
    free: "Start (1. quiz 0 zł)",
    monthly: "Abonament Miesięczny",
    yearly: "Pakiet Rok Szkolny",
    pro: "👑 Konto PRO (Bez limitu)"
  };

  if (!snap.exists()) {
    const startPlan = hasProInvite ? "pro" : "free";
    currentUserPlan = startPlan;
    freeDeletesUsed = 0;

    await setDoc(userRef, {
      email: user.email,
      imie_ucznia: user.displayName || "",
      plan: startPlan,
      darmowy_quiz_uzyty: false,
      usuniete_quizy_count: 0,
      utworzono: serverTimestamp()
    });
    if (hasProInvite) localStorage.removeItem("apex_unlock_pro");
    planBadge.textContent = labels[startPlan];
    if (startPlan === "pro") planBadge.classList.add("plan-pro");
  } else {
    const data = snap.data();
    let currentPlan = data.plan || "free";
    freeDeletesUsed = Number(data.usuniete_quizy_count || 0);

    if (hasProInvite && currentPlan !== "pro") {
      currentPlan = "pro";
      await setDoc(userRef, { plan: "pro" }, { merge: true });
    }
    if (hasProInvite) localStorage.removeItem("apex_unlock_pro");
    currentUserPlan = currentPlan;
    planBadge.textContent = labels[currentPlan] || labels.free;
    if (currentPlan === "pro") planBadge.classList.add("plan-pro");
  }
}



async function loadUserQuizzes(uid) {
  const q = query(collection(db, "quizzes"), where("ownerUid", "==", uid));
  const snapshot = await getDocs(q);
  userQuizzes = [];

   snapshot.forEach((docSnap) => {
    userQuizzes.push({ id: docSnap.id, ...docSnap.data() });
  });

  userQuizzes.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  renderQuizzesGrid();
}
//------------------------renderQuizzesGrid-------------------------------------------------

 function renderQuizzesGrid() {
  quizzesCountEl.textContent = userQuizzes.length;
  quizzesGrid.innerHTML = "";

  if (userQuizzes.length === 0) {
    emptyState.classList.remove("hidden");
    return;
  }
  emptyState.classList.add("hidden");

  userQuizzes.forEach((quiz) => {
    const tile = document.createElement("article");
    tile.className = "quiz-tile";
    const count = Array.isArray(quiz.pytania) ? quiz.pytania.length : 0;

    const remainingDeletes = Math.max(0, FREE_DELETE_LIMIT - freeDeletesUsed);
    const canDelete = currentUserPlan !== "free" || remainingDeletes > 0;

    tile.innerHTML = `
      <div>
        <div class="quiz-meta">
          <span>📘 ${quiz.przedmiot || "Ogólny"} • Klasa ${quiz.klasa || "4-6"}</span>
          <span>${count} pytań</span>
        </div>
        <h4>${quiz.tytul}</h4>
        <p class="muted-text">${quiz.opis || "Interaktywny trener przed sprawdzianem + ściągawka A4."}</p>
      </div>
      <div class="quiz-tile-actions">
        <button class="btn-primary btn-play" type="button">🚀 Uruchom Quiz</button>
        <button class="btn-secondary btn-pdf" type="button">📄 Ściągawka</button>
        ${canDelete ? `<button class="btn-ghost btn-del" type="button" title="Usuń quiz" style="color:#f87171; padding:8px 10px;">🗑️</button>` : ""}
      </div>
    `;

    tile.querySelector(".btn-play").addEventListener("click", () => startQuiz(quiz));
    tile.querySelector(".btn-pdf").addEventListener("click", () => openCheatsheet(quiz));

    const delBtn = tile.querySelector(".btn-del");
    if (delBtn) {
      delBtn.addEventListener("click", async () => {
        const promptMsg =
          currentUserPlan === "free"
            ? `Czy na pewno usunąć quiz „${quiz.tytul}”?\n\nℹ️ Plan Start (Darmowy): po tym usunięciu zostanie Ci ${remainingDeletes - 1} z ${FREE_DELETE_LIMIT} darmowych usunięć.`
            : `Czy na pewno usunąć quiz „${quiz.tytul}”?`;

        if (!confirm(promptMsg)) return;

        try {
          await deleteDoc(doc(db, "quizzes", quiz.id));

          if (currentUserPlan === "free") {
            freeDeletesUsed += 1;
            await setDoc(
              doc(db, "users", currentUser.uid),
              { usuniete_quizy_count: freeDeletesUsed },
              { merge: true }
            );
          }

          await loadUserQuizzes(currentUser.uid);
        } catch (err) {
          alert("Nie udało się usunąć quizu: " + err.message);
        }
      });
    }

    quizzesGrid.appendChild(tile);
  });
}

//---------------------------------------------------------------------------------------------------------------
// 3. PRZYCISK UAT: DODANIE PRZYKŁADOWEGO QUIZU DO FIRESTORE
document.getElementById("btn-seed-sample").addEventListener("click", async () => {
  if (!currentUser) return;
  const btn = document.getElementById("btn-seed-sample");
  btn.disabled = true;
  btn.textContent = "⏳ Zapisywanie w chmurze...";

  try {
    await addDoc(collection(db, "quizzes"), {
      ownerUid: currentUser.uid,
      tytul: "Układ Słoneczny i Planety — Powtórka",
      przedmiot: "Przyroda / Geografia",
      klasa: "5",
      opis: "Przykładowy quiz wygenerowany w APEX Quiz do szybkiego przetestowania pulpitu.",
      createdAtMs: Date.now(),
      pytania: [
        {
          pytanie: "Która planeta znajduje się najbliżej Słońca?",
          opcje: ["Wenus", "Merkury", "Mars", "Ziemia"],
          poprawna: 1,
          wyjasnienie: "Merkury jest pierwszą i najmniejszą planetą od Słońca."
        },
        {
          pytanie: "Która planeta słynie z najbardziej efektownego układu pierścieni?",
          opcje: ["Saturn", "Jowisz", "Uran", "Neptun"],
          poprawna: 0,
          wyjasnienie: "Pierścienie Saturna składają się głównie z lodu i okruchów skalnych."
        },
        {
          pytanie: "Co powoduje zmianę pór roku na Ziemi?",
          opcje: [
            "Odległość Ziemi od Księżyca",
            "Nachylenie osi ziemskiej podczas ruchu obiegowego wokół Słońca",
            "Ruch obrotowy Ziemi wokół własnej osi",
            "Fazy Księżyca"
          ],
          poprawna: 1,
          wyjasnienie: "Oś Ziemi jest nachylona pod kątem ok. 23,5 stopnia."
        }
      ],
      sciagawka_html: "<h2>Ściągawka przed sprawdzianem: Układ Słoneczny</h2><p><strong>Kolejność planet od Słońca:</strong> Merkury, Wenus, Ziemia, Mars, Jowisz, Saturn, Uran, Neptun.</p><ul><li><strong>Planety skaliste:</strong> Merkury, Wenus, Ziemia, Mars.</li><li><strong>Gazowe olbrzymy:</strong> Jowisz (największy) i Saturn (pierścienie).</li><li><strong>Ruch obrotowy (24 h):</strong> dzień i noc.</li><li><strong>Ruch obiegowy (365 dni + nachylenie osi):</strong> pory roku.</li></ul>"
    });
    await loadUserQuizzes(currentUser.uid);
  } catch (err) {
    alert("Błąd zapisu w Firestore (sprawdź reguły Security Rules): " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🎁 Dodaj przykładowy quiz testowy";
  }
});

// 4. ODTWARZACZ QUIZU
function startQuiz(quiz) {
  activeQuiz = quiz;
  currentQIndex = 0;
  score = 0;

  dashboardSection.classList.add("hidden");
  playerSection.classList.remove("hidden");
  document.getElementById("player-title").textContent = quiz.tytul;
  document.getElementById("player-question-box").classList.remove("hidden");
  document.getElementById("player-summary").classList.add("hidden");

  renderQuestion();
}

function renderQuestion() {
  const qData = activeQuiz.pytania[currentQIndex];
  const total = activeQuiz.pytania.length;

  document.getElementById("player-progress").textContent = `Pytanie ${currentQIndex + 1} / ${total}`;
  document.getElementById("player-question-text").textContent = qData.pytanie;

  const optionsEl = document.getElementById("player-options");
  const feedbackEl = document.getElementById("player-feedback");
  const nextBtn = document.getElementById("btn-next-question");

  optionsEl.innerHTML = "";
  feedbackEl.classList.add("hidden");
  nextBtn.classList.add("hidden");

  qData.opcje.forEach((optText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.textContent = optText;
    btn.addEventListener("click", () => handleAnswer(idx, btn));
    optionsEl.appendChild(btn);
  });
}

function handleAnswer(selectedIndex, clickedBtn) {
  const qData = activeQuiz.pytania[currentQIndex];
  const allBtns = document.querySelectorAll("#player-options .option-btn");

  allBtns.forEach((b, i) => {
    b.disabled = true;
    if (i === qData.poprawna) b.classList.add("correct");
  });

  const feedbackEl = document.getElementById("player-feedback");
  if (selectedIndex === qData.poprawna) {
    score++;
    feedbackEl.innerHTML = `✅ <strong>Świetnie!</strong> ${qData.wyjasnienie || ""}`;
  } else {
    clickedBtn.classList.add("wrong");
    feedbackEl.innerHTML = `💡 <strong>Prawidłowa odpowiedź:</strong> ${qData.opcje[qData.poprawna]}. ${qData.wyjasnienie || ""}`;
  }

  feedbackEl.classList.remove("hidden");
  const nextBtn = document.getElementById("btn-next-question");
  nextBtn.textContent = currentQIndex + 1 < activeQuiz.pytania.length ? "Następne pytanie ➡️" : "Zobacz wynik 🏆";
  nextBtn.classList.remove("hidden");
}

document.getElementById("btn-next-question").addEventListener("click", () => {
  currentQIndex++;
  if (currentQIndex < activeQuiz.pytania.length) {
    renderQuestion();
  } else {
    showSummary();
  }
});

function showSummary() {
  const total = activeQuiz.pytania.length;
  const pct = Math.round((score / total) * 100);

  document.getElementById("player-question-box").classList.add("hidden");
  document.getElementById("player-summary").classList.remove("hidden");
  document.getElementById("summary-score").textContent = `${score} / ${total} (${pct}%)`;
  document.getElementById("summary-comment").textContent =
    pct >= 80
      ? "Rewelacyjny wynik! Jesteś gotowy na sprawdzian na 5 lub 6! 🚀"
      : "Dobra rozgrzewka! Zajrzyj do ściągawki PDF i spróbuj jeszcze raz.";
}

function backToDashboard() {
  playerSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
}

document.getElementById("btn-back-to-grid").addEventListener("click", backToDashboard);
document.getElementById("btn-summary-back").addEventListener("click", backToDashboard);
document.getElementById("btn-restart-quiz").addEventListener("click", () => startQuiz(activeQuiz));

// 5. MODAL ŚCIĄGAWKI PDF
const modal = document.getElementById("cheatsheet-modal");

function openCheatsheet(quiz) {
  document.getElementById("modal-cheatsheet-title").textContent = `📄 ${quiz.tytul}`;
  document.getElementById("modal-cheatsheet-body").innerHTML =
    quiz.sciagawka_html || "<p>Brak zapisanej ściągawki dla tego quizu.</p>";
  modal.classList.remove("hidden");
}

document.getElementById("btn-close-modal").addEventListener("click", () => modal.classList.add("hidden"));
document.getElementById("btn-print-cheatsheet").addEventListener("click", () => window.print());

// 6. AUTO-PRZEJĘCIE TYMCZASOWEGO QUIZU Z KONTROLĄ LIMITU (1. quiz za 0 zł w planie free)
async function claimPendingTempQuiz(uid) {
  const raw = sessionStorage.getItem("apex_temp_quiz");
  if (!raw) return;

  try {
    const tempQuiz = JSON.parse(raw);
    sessionStorage.removeItem("apex_temp_quiz");
    if (!tempQuiz || !Array.isArray(tempQuiz.pytania)) return;

    // Sprawdzamy plan użytkownika i liczbę już zapisanych quizów
    const userSnap = await getDoc(doc(db, "users", uid));
    const userPlan = userSnap.exists() ? (userSnap.data().plan || "free") : "free";
    const existingSnap = await getDocs(query(collection(db, "quizzes"), where("ownerUid", "==", uid)));

    if (userPlan === "free" && existingSnap.size >= 1) {
      const banner = document.createElement("div");
      banner.style.cssText = "background:rgba(245,158,11,0.15); border:1px solid #f59e0b; color:#fde68a; padding:14px 16px; border-radius:10px; margin-bottom:16px; font-size:0.92rem;";
      banner.innerHTML = `🎁 <strong>Wykorzystałeś już swój 1 darmowy quiz startowy (0 zł)!</strong><br>Aby zapisać kolejny quiz („${tempQuiz.tytul}”) i odblokować nielimitowane zestawy z podręcznika, aktywuj <strong>Abonament Miesięczny (9,90 zł)</strong> lub <strong>Karnet Rok Szkolny (49,90 zł)</strong>.`;
      dashboardSection.insertBefore(banner, dashboardSection.firstChild);
      return;
    }

    await addDoc(collection(db, "quizzes"), {
      ownerUid: uid,
      tytul: tempQuiz.tytul || "Mój Quiz",
      przedmiot: tempQuiz.przedmiot || "Ogólny",
      klasa: tempQuiz.klasa || "4-6",
      opis: tempQuiz.opis || "",
      createdAtMs: Date.now(),
      pytania: tempQuiz.pytania,
      sciagawka_html: tempQuiz.sciagawka_html || ""
    });
  } catch (err) {
    console.warn("Błąd zapisu tymczasowego quizu:", err);
  }
}

// 7. GENERATOR NOWEGO QUIZU WEWNĄTRZ PULPITU (Z KONTROLĄ LIMITU PLANU)
const dashCreatorBox = document.getElementById("dash-creator-box");
const dashForm = document.getElementById("dash-quiz-form");
const dashStatus = document.getElementById("dash-creator-status");

document.getElementById("btn-toggle-dash-creator").addEventListener("click", () => {
  dashCreatorBox.classList.toggle("hidden");
  const imieInput = document.getElementById("dash-imie");
  if (!imieInput.value && currentUser?.displayName) {
    imieInput.value = currentUser.displayName.split(" ")[0];
  }
});

document.getElementById("btn-close-dash-creator").addEventListener("click", () => {
  dashCreatorBox.classList.add("hidden");
});

dashForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;

  const btn = document.getElementById("btn-dash-generate");
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳ AI generuje pytania i ściągawkę...";
  dashStatus.textContent = "";

  try {
    // 1. Sprawdzenie planu użytkownika i limitu dla planu free
    const userSnap = await getDoc(doc(db, "users", currentUser.uid));
    const userPlan = userSnap.exists() ? (userSnap.data().plan || "free") : "free";

    if (userPlan === "free" && userQuizzes.length >= 1) {
      dashStatus.style.color = "#fbbf24";
      dashStatus.innerHTML = `🔒 <strong>Limit planu Start (1 darmowy quiz) został wykorzystany.</strong> Aktywuj pakiet bez limitu lub użyj kodu VIP.`;
      return;
    }

    const imie = document.getElementById("dash-imie").value.trim() || "Ucznia";
    const klasa = document.getElementById("dash-klasa").value;
    const przedmiot = document.getElementById("dash-przedmiot").value.trim();
    const liczba = document.getElementById("dash-liczba").value;
    const zakres = document.getElementById("dash-zakres").value.trim();

    // 2. Wysłanie zapytania do silnika AI na Make.com
    const fd = new FormData();
    fd.append("projekt", "APEX_Quiz_Kreator");
    fd.append("tryb_wejscia", "Z pulpitu (zalogowany)");
    fd.append("imie_dziecka", imie);
    fd.append("klasa", klasa);
    fd.append("przedmiot", przedmiot);
    fd.append("liczba_pytan", liczba);
    fd.append("zakres_tematu", zakres);
    fd.append("pakiet", userPlan);
    fd.append("email", currentUser.email);

    const res = await fetch(dashForm.action, { method: "POST", body: fd });
    if (!res.ok) throw new Error("Błąd połączenia z serwerem AI");

    const rawText = await res.text();
    const parsed = JSON.parse(rawText);
    if (!parsed || !Array.isArray(parsed.pytania) || parsed.pytania.length === 0) {
      throw new Error("Nieprawidłowa odpowiedź z generatora AI");
    }

    // 3. Bezpośredni zapis nowego quizu w Cloud Firestore
    await addDoc(collection(db, "quizzes"), {
      ownerUid: currentUser.uid,
      tytul: parsed.tytul || `${przedmiot}: ${zakres.slice(0, 50)}`,
      przedmiot: parsed.przedmiot || przedmiot,
      klasa: parsed.klasa || klasa,
      opis: parsed.opis || "",
      createdAtMs: Date.now(),
      pytania: parsed.pytania,
      sciagawka_html: parsed.sciagawka_html || ""
    });

    dashForm.reset();
    dashCreatorBox.classList.add("hidden");
    await loadUserQuizzes(currentUser.uid);
  } catch (err) {
    dashStatus.style.color = "#f87171";
    dashStatus.textContent = "❌ Ups! Nie udało się wygenerować quizu: " + err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
});

