// dashboard.js — Logika autoryzacji, bazy Firestore i odtwarzacza quizów (APEX Quiz)
import { APEX_CONFIG, compressImagesBatch, submitHotPayCheckout, parseProInviteName, fetchQuizWithRetry } from "./apex-config.js";
import { auth, db, googleProvider } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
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
let baseQuizForRestart = null; 
let wrongQuestions = [];       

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
  const userMenuWrapper = document.getElementById("user-menu-wrapper");
  const topbarPlanPill = document.getElementById("topbar-plan-pill");
  const topbarCountPill = document.getElementById("topbar-count-pill");
  const btnToggleCreator = document.getElementById("btn-toggle-dash-creator");
  const btnNavClasses = document.getElementById("btn-nav-classes");
  
  if (!user) {
    authSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    playerSection.classList.add("hidden");
    if (userMenuWrapper) userMenuWrapper.classList.add("hidden");
    if (topbarPlanPill) topbarPlanPill.classList.add("hidden");
    if (topbarCountPill) topbarCountPill.classList.add("hidden");
    if (btnToggleCreator) btnToggleCreator.classList.add("hidden");
    if (btnNavClasses) btnNavClasses.classList.add("hidden");
    return;
  }

  authSection.classList.add("hidden");
  playerSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
  if (userMenuWrapper) userMenuWrapper.classList.remove("hidden");
  if (topbarPlanPill) topbarPlanPill.classList.remove("hidden");
  if (topbarCountPill) topbarCountPill.classList.remove("hidden");
  if (btnToggleCreator) btnToggleCreator.classList.remove("hidden");
  if (btnNavClasses) btnNavClasses.classList.remove("hidden");

  const defaultNick = user.displayName ? user.displayName.split(" ")[0] : user.email.split("@")[0];
  document.getElementById("topbar-username").textContent = defaultNick;

  await ensureUserProfile(user);
  await claimPendingTempQuiz(user.uid);
  await loadUserQuizzes(user.uid);
});

async function ensureUserProfile(user) {
  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);
  const planPill = document.getElementById("topbar-plan-pill");
  const upgradeBanner = document.getElementById("upgrade-banner");
  const hasProInvite = localStorage.getItem("apex_unlock_pro") === "1";

  const labels = {
    free: "Start (1. quiz 0 zł)",
    monthly: "📅 Abonament Miesięczny",
    yearly: "⭐ Pakiet Rok Szkolny",
    pro: "👑 Konto PRO (Bez limitu)"
  };

  let currentPlan = "free";
  let planLabelText = "";

  if (!snap.exists()) {
    freeDeletesUsed = 0;
    let trialEndsAtMs = null;

    // Sprawdzamy pulę pierwszych 100 darmowych kont testowych na 30 dni
    const ea = APEX_CONFIG.EARLY_ADOPTERS;
    if (hasProInvite) {
      currentPlan = "pro";
    } else if (ea && ea.ENABLED) {
      const allUsersSnap = await getDocs(collection(db, "users"));
      if (allUsersSnap.size < (ea.MAX_USERS || 100)) {
        currentPlan = "monthly";
        const days = ea.TRIAL_DAYS || 30;
        trialEndsAtMs = Date.now() + days * 24 * 60 * 60 * 1000;
        planLabelText = `🎁 Darmowy Miesiąc Testowy (pozostało ${days} dni)`;
      }
    }

    await setDoc(userRef, {
      email: user.email,
      imie_ucznia: user.displayName || "",
      avatar: "🦊",
      plan: currentPlan,
      trialEndsAtMs: trialEndsAtMs,
      darmowy_quiz_uzyty: false,
      usuniete_quizy_count: 0,
      utworzono: serverTimestamp()
    });
 // Powiadomienie dla nowego użytkownika o statusie puli 100 kont testowych
    if (ea && ea.ENABLED && !hasProInvite) {
      const infoBanner = document.createElement("div");
      if (trialEndsAtMs) {
        infoBanner.style.cssText = "background:rgba(86,211,100,0.15); border:1px solid #56d364; color:#dcfce7; padding:14px 16px; border-radius:10px; margin-bottom:16px; font-size:0.93rem;";
        infoBanner.innerHTML = `🎉 <strong>Gratulacje! Załapałeś się do puli pierwszych ${ea.MAX_USERS || 100} testerów APEX Quiz!</strong><br>Aktywowaliśmy dla Ciebie <strong>30 dni pełnego dostępu za 0 zł</strong> (nielimitowane quizy, do 10 zdjęć naraz oraz wydruk Testu i Klucza PDF).`;
      } else {
        infoBanner.style.cssText = "background:rgba(245,158,11,0.15); border:1px solid #f59e0b; color:#fde68a; padding:14px 16px; border-radius:10px; margin-bottom:16px; font-size:0.93rem;";
        infoBanner.innerHTML = `ℹ️ <strong>Pula ${ea.MAX_USERS || 100} darmowych kont testowych na 30 dni została już wyczerpana.</strong><br>Twoje konto działa w bezpłatnym planie <strong>Start (1 pełny quiz + PDF za 0 zł)</strong> — możesz go od razu wypróbować!`;
      }
      dashboardSection.insertBefore(infoBanner, dashboardSection.firstChild);
    }

    
    if (hasProInvite) localStorage.removeItem("apex_unlock_pro");
  } else {
    const data = snap.data();
    currentPlan = data.plan || "free";
    freeDeletesUsed = Number(data.usuniete_quizy_count || 0);

    // Weryfikacja, czy darmowy miesiąc testowy jeszcze trwa lub już wygasł
    if (data.trialEndsAtMs && currentPlan === "monthly") {
      const msLeft = Number(data.trialEndsAtMs) - Date.now();
      if (msLeft > 0) {
        const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
        planLabelText = `🎁 Darmowy Miesiąc Testowy (pozostało ${daysLeft} dni)`;
      } else {
        currentPlan = "free";
        await setDoc(userRef, { plan: "free" }, { merge: true });
      }
    }

    if (hasProInvite && currentPlan !== "pro") {
      currentPlan = "pro";
      planLabelText = "";
      await setDoc(userRef, { plan: "pro" }, { merge: true });
    }
    if (hasProInvite) localStorage.removeItem("apex_unlock_pro");

    if (data.imie_ucznia) {
      document.getElementById("topbar-username").textContent = data.imie_ucznia;
    }
    if (data.avatar) {
      document.getElementById("topbar-avatar").textContent = data.avatar;
    }
    renderDashboardBioPreview(data.bio_text || "", data.bio_photo || "");
  }

  currentUserPlan = currentPlan;
  if (planPill) {
    planPill.textContent = planLabelText || labels[currentPlan] || labels.free;
  }
  if (upgradeBanner) {
    if (currentPlan === "free") {
      upgradeBanner.classList.remove("hidden");
    } else {
      upgradeBanner.classList.add("hidden");
    }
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
    const isPublicChecked = quiz.isPublic === true ? "checked" : ""; // <-- DOPISZ TĘ LINIJKĘ

    tile.innerHTML = `
      <div>
        <div class="quiz-meta">
          <span>📘 ${quiz.przedmiot || "Ogólny"} • Klasa ${quiz.klasa || "4-6"}</span>
          <span>${count} pytań</span>
        </div>
        <h4>${quiz.tytul}</h4>
        <p class="muted-text">${quiz.opis || "Interaktywny trener przed sprawdzianem + ściągawka A4."}</p>
        <label style="display: inline-flex; align-items: center; gap: 8px; margin-top: 8px; padding: 5px 10px; background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; cursor: pointer; font-size: 0.84rem; color: #e0f2fe;">
          <input type="checkbox" class="chk-public-quiz" ${isPublicChecked} style="width: 16px; height: 16px; accent-color: #38bdf8; cursor: pointer;">
          <span>🌐 Widoczny na mojej stronie publicznej</span>
        </label>
      </div>
      <div class="quiz-tile-actions">
        <button class="btn-primary btn-play" type="button">🚀 Uruchom</button>
        <button class="btn-primary btn-live-host" type="button" style="background: #2563eb; border-color: #3b82f6;" title="Otwórz turniej klasowy na żywo (PIN + QR)">🎮 Gra na żywo</button>
        <button class="btn-secondary btn-stats" type="button" style="border-color: #38bdf8; color: #38bdf8;" title="Zobacz, kto i z jakim wynikiem rozwiązał ten quiz">📊 Statystyki</button>
        <button class="btn-secondary btn-share" type="button" title="Skopiuj link do wysłania kolegom z klasy">📤 Udostępnij</button>
        <button class="btn-secondary btn-pdf" type="button">📄 Ściągawka</button>
        <button class="btn-secondary btn-test-pdf" type="button">📝 Test PDF</button>
        <button class="btn-secondary btn-key-pdf" type="button">🔑 Klucz PDF</button>
        <button class="btn-secondary btn-shuffle" type="button" title="Zmienia układ A/B/C/D i aktualizuje klucz">🔀 Przetasuj odpowiedzi i klucze</button>
        <button class="btn-secondary btn-variant" type="button" title="Generuje nowy zestaw pytań do tego samego tematu">🔄 Kolejna wersja</button>
        ${canDelete ? `<button class="btn-ghost btn-del" type="button" title="Usuń quiz" style="color:#f87171; padding:8px 10px;">🗑️</button>` : ""}
      </div>
    `;
     
    const publicChk = tile.querySelector(".chk-public-quiz");
    if (publicChk) {
      publicChk.addEventListener("change", async () => {
        const newState = publicChk.checked;
        try {
          await setDoc(doc(db, "quizzes", quiz.id), { isPublic: newState }, { merge: true });
          quiz.isPublic = newState;
        } catch (err) {
          publicChk.checked = !newState;
          alert("Nie udało się zmienić widoczności quizu: " + err.message);
        }
      });
    }
    tile.querySelector(".btn-play").addEventListener("click", () => startQuiz(quiz));
    tile.querySelector(".btn-live-host").addEventListener("click", () => {
      window.open(`live-host.html?quizId=${encodeURIComponent(quiz.id)}`, "_blank");
    });
    tile.querySelector(".btn-stats").addEventListener("click", () => openQuizStatsModal(quiz));
    tile.querySelector(".btn-pdf").addEventListener("click", () => openCheatsheet(quiz));
    tile.querySelector(".btn-test-pdf").addEventListener("click", () => openTestSheet(quiz));
    tile.querySelector(".btn-key-pdf").addEventListener("click", () => openAnswerKey(quiz));

    tile.querySelector(".btn-share").addEventListener("click", async () => {
      const shareUrl = new URL(`quiz.html?id=${encodeURIComponent(quiz.id)}`, window.location.href).href;
      try {
        await navigator.clipboard.writeText(shareUrl);
        alert(`✅ Link do quizu został skopiowany do schowka!\n\nMożesz go teraz wkleić kolegom z klasy (Messenger, WhatsApp, Discord):\n${shareUrl}`);
      } catch (_) {
        prompt("Skopiuj poniższy link i wyślij kolegom z klasy:", shareUrl);
      }

      if (navigator.share) {
        navigator.share({
          title: quiz.tytul,
          text: `Sprawdź swój wynik w quizie: ${quiz.tytul}`,
          url: shareUrl
        }).catch(() => {});
      }
    });

    tile.querySelector(".btn-shuffle").addEventListener("click", async () => {
      const ok = confirm(
        `Czy przetasować kolejność odpowiedzi (A/B/C/D) w quizie „${quiz.tytul}”?\n\n⚠️ UWAGA: Spowoduje to utworzenie nowego układu odpowiedzi dla gry oraz wydruków Test PDF i Klucz PDF.\nJeśli wydrukowałeś już wcześniej sam Test PDF, wygeneruj najpierw do niego stary Klucz PDF!`
      );
      if (!ok) return;

      try {
        const shuffled = shuffleQuizQuestions(quiz.pytania);
        await setDoc(doc(db, "quizzes", quiz.id), { pytania: shuffled }, { merge: true });
        await loadUserQuizzes(currentUser.uid);
        alert("✅ Gotowe! Kolejność odpowiedzi i dopasowany Klucz PDF zostały zaktualizowane.");
      } catch (err) {
        alert("Nie udało się przetasować odpowiedzi: " + err.message);
      }
    });

    const variantBtn = tile.querySelector(".btn-variant");
    if (variantBtn) {
      variantBtn.addEventListener("click", () => generateAlternativeVariant(quiz, variantBtn));
    }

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



// GENERATOR ALTERNATYWNEGO ZESTAWU PYTAŃ (WERSJA v2 / v3) DO ISTNIEJĄCEGO QUIZU // <-- DOPISZ OD TEGO MIEJSCA
async function generateAlternativeVariant(quiz, btnEl) {
  if (!currentUser) return;

  if (currentUserPlan === "free") {
    alert("🔒 Generowanie alternatywnych zestawów pytań (Wersja v2 / Grupa B) jest dostępne w pakietach bez limitu (Miesięczny 9,90 zł, Rok Szkolny 49,90 zł lub Konto PRO).");
    return;
  }

  const userHint = prompt(
    `🔄 Generowanie nowego, alternatywnego zestawu pytań do testu:\n„${quiz.tytul}”\n\nWpisz opcjonalną wskazówkę dla AI (np. „użyj innych liczb w zadaniach”, „trudniejsze pytania i zaprzeczenia”, „inne przykłady z tego działu”) lub kliknij OK, aby AI samo przygotowało nowy wariant:`,
    ""
  );
  if (userHint === null) return; // Użytkownik kliknął Anuluj

  const origText = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = "⏳ Tworzę nowy wariant...";

  try {
    const cleanBaseTitle = String(quiz.tytul || "Quiz").replace(/\s*\(v\d+\)\s*$/i, "").trim();
    const existingVersions = userQuizzes.filter((q) =>
      String(q.tytul || "").startsWith(cleanBaseTitle)
    ).length;
    const nextVersion = Math.max(2, existingVersions + 1);

    const oldQuestionsList = (Array.isArray(quiz.pytania) ? quiz.pytania : [])
      .map((q, i) => `${i + 1}. ${q.pytanie}`)
      .join("\n");

    const plainNotes = String(quiz.sciagawka_html || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1800);

    const hintInstruction = userHint.trim()
      ? `DODATKOWA WSKAZÓWKA UŻYTKOWNIKA: ${userHint.trim()}.`
      : "Ułóż inne przykłady, inne liczby, inne sformułowania lub pytania odwrócone/zaprzeczone z tego samego zakresu.";

    const combinedScope = [
      `ZADANIE SPECJALNE — ALTERNATYWNY ZESTAW PYtań (WARIANT ${nextVersion} / GRUPA B) DO TEMATU: "${cleanBaseTitle}".`,
      hintInstruction,
      plainNotes ? `MATERIAŁ ŹRÓDŁOWY (ŚCIĄGAWKA): ${plainNotes}` : "",
      oldQuestionsList ? `ZAKAZ POWTARZANIA — PONIŻSZE PYTANIA JUŻ BYŁY W WERSJI 1 (NIE POWIELAJ ICH 1:1):\n${oldQuestionsList}` : ""
    ].filter(Boolean).join("\n\n");

    const countLabel = Array.isArray(quiz.pytania) && quiz.pytania.length > 0
      ? `${quiz.pytania.length} pytań`
      : "Auto (AI dobierze pod materiał)";

    const payload = {
      projekt: "APEX_Quiz_Kreator",
      tryb_wejscia: "Wariant alternatywny v2",
      imie_dziecka: document.getElementById("topbar-username")?.textContent.trim() || "Ucznia",
      klasa: quiz.klasa || "Szkoła podstawowa (klasy 4–8)",
      przedmiot: quiz.przedmiot || "Przedmiot",
      liczba_pytan: countLabel,
      pakiet: currentUserPlan,
      email: currentUser.email,
      zakres_tematu: combinedScope
    };

    const parsed = await fetchQuizWithRetry(
      dashForm.action,
      payload,
      (msg) => { btnEl.textContent = msg; }
    );

    await addDoc(collection(db, "quizzes"), {
      ownerUid: currentUser.uid,
      tytul: `${cleanBaseTitle} (v${nextVersion})`,
      przedmiot: parsed.przedmiot || quiz.przedmiot || "Ogólny",
      klasa: parsed.klasa || quiz.klasa || "4-6",
      opis: parsed.opis || quiz.opis || "",
      createdAtMs: Date.now(),
      pytania: shuffleQuizQuestions(parsed.pytania),
      sciagawka_html: parsed.sciagawka_html || quiz.sciagawka_html || ""
    });

    await loadUserQuizzes(currentUser.uid);
    alert(`✅ Gotowe! Utworzono nowy zestaw pytań: „${cleanBaseTitle} (v${nextVersion})”.`);
  } catch (err) {
    alert("❌ Nie udało się wygenerować alternatywnego zestawu: " + err.message);
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = origText;
  }
}
 
// 8. OBSŁUGA PRZYCISKÓW ZAKUPU PAKIETÓW (HOTPAY)
document.querySelectorAll(".btn-buy-plan").forEach((btn) => {
  btn.addEventListener("click", () => {
    const planKey = btn.getAttribute("data-plan");
    submitHotPayCheckout(planKey, currentUser);
  });
});

// Powiadomienie po powrocie z bramki HotPay
if (new URLSearchParams(window.location.search).get("payment") === "return") {
  window.history.replaceState({}, document.title, window.location.pathname);
  setTimeout(() => {
    alert("✅ Dziękujemy za płatność! Jeśli wpłata została zatwierdzona, Twój nowy pakiet zostanie aktywowany automatycznie w ciągu kilkunastu sekund (odśwież stronę, jeśli status jeszcze się nie zmienił).");
  }, 600);
}

//---------------------------------------------------------------------------------------------------------------
// 3. ROZWIJANE MENU UŻYTKOWNIKA W GÓRNYM PASKU
const btnUserMenu = document.getElementById("btn-user-menu");
const userDropdown = document.getElementById("user-dropdown");

if (btnUserMenu && userDropdown) {
  btnUserMenu.addEventListener("click", (e) => {
    e.stopPropagation();
    userDropdown.classList.toggle("hidden");
  });

  document.addEventListener("click", () => {
    userDropdown.classList.add("hidden");
  });
}

document.getElementById("menu-open-plans")?.addEventListener("click", () => {
  userDropdown.classList.add("hidden");
  const upgradeBanner = document.getElementById("upgrade-banner");
  if (upgradeBanner) {
    upgradeBanner.classList.toggle("hidden");
    upgradeBanner.scrollIntoView({ behavior: "smooth" });
  }
});

// MODAL ZMIANY NICKU I AWATARA
// MODAL ZMIANY NICKU, AWATARA ORAZ WIZYTÓWKI (OPIS + ZDJĘCIE)
const profileModal = document.getElementById("profile-modal");
const editNicknameInput = document.getElementById("edit-nickname");
const editAvatarInput = document.getElementById("edit-avatar");
const editBioTextInput = document.getElementById("edit-bio-text");
const editBioPhotoInput = document.getElementById("edit-bio-photo");
const editBioPhotoPreviewWrap = document.getElementById("edit-bio-photo-preview-wrap");
const editBioPhotoPreview = document.getElementById("edit-bio-photo-preview");

let currentBioText = "";
let currentBioPhoto = "";

function renderDashboardBioPreview(bioText, bioPhoto) {
  currentBioText = bioText || "";
  currentBioPhoto = bioPhoto || "";

  const previewBox = document.getElementById("dash-bio-preview");
  const previewImg = document.getElementById("dash-bio-img");
  const previewText = document.getElementById("dash-bio-text");
  if (!previewBox) return;

  if (!currentBioText && !currentBioPhoto) {
    previewBox.classList.add("hidden");
    return;
  }

  previewBox.classList.remove("hidden");
  if (currentBioPhoto) {
    previewImg.src = currentBioPhoto;
    previewImg.classList.remove("hidden");
  } else {
    previewImg.src = "";
    previewImg.classList.add("hidden");
  }

  previewText.textContent = currentBioText || "Twoja wizytówka ze zdjęciem jest widoczna na Twojej stronie publicznej.";
}

function compressBioPhotoToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Nie udało się odczytać zdjęcia."));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Uszkodzony plik obrazu."));
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

document.getElementById("menu-open-profile")?.addEventListener("click", () => {
  userDropdown.classList.add("hidden");
  editNicknameInput.value = document.getElementById("topbar-username").textContent.trim();
  const currentAv = document.getElementById("topbar-avatar").textContent.trim() || "🦊";
  editAvatarInput.value = currentAv;

  if (editBioTextInput) editBioTextInput.value = currentBioText;
  if (editBioPhotoInput) editBioPhotoInput.value = "";
  if (editBioPhotoPreviewWrap && editBioPhotoPreview) {
    if (currentBioPhoto) {
      editBioPhotoPreview.src = currentBioPhoto;
      editBioPhotoPreviewWrap.classList.remove("hidden");
    } else {
      editBioPhotoPreview.src = "";
      editBioPhotoPreviewWrap.classList.add("hidden");
    }
  }

  document.querySelectorAll(".avatar-choice").forEach((btn) => {
    btn.style.borderColor = btn.getAttribute("data-avatar") === currentAv ? "#56d364" : "#30363d";
  });
  profileModal.classList.remove("hidden");
});

editBioPhotoInput?.addEventListener("change", async () => {
  const file = editBioPhotoInput.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    alert("Wybierz poprawny plik graficzny (JPG, PNG, WebP).");
    editBioPhotoInput.value = "";
    return;
  }
  try {
    const compressedUrl = await compressBioPhotoToDataUrl(file);
    currentBioPhoto = compressedUrl;
    editBioPhotoPreview.src = compressedUrl;
    editBioPhotoPreviewWrap.classList.remove("hidden");
  } catch (err) {
    alert(err.message);
  }
});

document.getElementById("btn-remove-bio-photo")?.addEventListener("click", () => {
  currentBioPhoto = "";
  if (editBioPhotoInput) editBioPhotoInput.value = "";
  if (editBioPhotoPreview) editBioPhotoPreview.src = "";
  editBioPhotoPreviewWrap?.classList.add("hidden");
});

document.getElementById("btn-close-profile-modal")?.addEventListener("click", () => {
  profileModal.classList.add("hidden");
});

document.querySelectorAll(".avatar-choice").forEach((btn) => {
  btn.addEventListener("click", () => {
    const chosen = btn.getAttribute("data-avatar");
    editAvatarInput.value = chosen;
    document.querySelectorAll(".avatar-choice").forEach((b) => {
      b.style.borderColor = b === btn ? "#56d364" : "#30363d";
    });
  });
});

document.getElementById("profile-edit-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const rawNick = editNicknameInput.value.trim() || "Uczeń";
  const newAvatar = editAvatarInput.value || "🦊";
  const newBioText = editBioTextInput ? editBioTextInput.value.trim() : "";
  const { isPro: isProInvite, cleanName: newNick } = parseProInviteName(rawNick, "Uczeń");

  const nickSlug = newNick
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9_-]/g, "");

  try {
    if (nickSlug.length >= 2) {
      const slugQ = query(collection(db, "users"), where("nick_slug", "==", nickSlug));
      const slugSnap = await getDocs(slugQ);
      let takenByOther = false;
      slugSnap.forEach((docItem) => {
        if (docItem.id !== currentUser.uid) takenByOther = true;
      });
      if (takenByOther) {
        alert(`⚠️ Nick „@${newNick}” jest już zajęty przez innego twórcę. Wybierz inną nazwę (np. dopisz cyfrę)!`);
        return;
      }
    }

    const updateData = {
      imie_ucznia: newNick,
      nick_slug: nickSlug,
      avatar: newAvatar,
      bio_text: newBioText,
      bio_photo: currentBioPhoto
    };
    if (isProInvite) {
      updateData.plan = "pro";
    }

    await setDoc(doc(db, "users", currentUser.uid), updateData, { merge: true });
    document.getElementById("topbar-username").textContent = newNick;
    document.getElementById("topbar-avatar").textContent = newAvatar;
    renderDashboardBioPreview(newBioText, currentBioPhoto);

    if (isProInvite) {
      currentUserPlan = "pro";
      const planPill = document.getElementById("topbar-plan-pill");
      if (planPill) planPill.textContent = "👑 Konto PRO (Bez limitu)";
      document.getElementById("upgrade-banner")?.classList.add("hidden");
      alert(`👑 Gratulacje ${newNick}! Aktywowano Konto PRO (Bez limitu).`);
    }

    profileModal.classList.add("hidden");
  } catch (err) {
    alert("Nie udało się zapisać profilu: " + err.message);
  }
});



// Pomocnicza funkcja tasująca odpowiedzi (Fisher-Yates) bez nadpisywania oryginału w bazie
let lastPreparedQuiz = null;

// Pomocnicza funkcja tasująca tablicę pytań (Fisher-Yates) — używana tylko przy tworzeniu quizu lub na przycisk
function shuffleQuizQuestions(pytaniaList) {
  return (Array.isArray(pytaniaList) ? pytaniaList : []).map((q) => {
    const rawOpts = Array.isArray(q.opcje) ? q.opcje : [];
    const correctIdx = Number(q.poprawna) || 0;

    const tagged = rawOpts.map((opt, idx) => ({
      text: String(opt).replace(/^[A-Fa-f][).]\s*/, "").trim(),
      isCorrect: idx === correctIdx
    }));

    for (let i = tagged.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
    }

    const newCorrectIdx = tagged.findIndex((item) => item.isCorrect);
    return {
      ...q,
      opcje: tagged.map((item) => item.text),
      poprawna: newCorrectIdx >= 0 ? newCorrectIdx : 0
    };
  });
}


// 4. ODTWARZACZ QUIZU
function startQuiz(quiz, isRetryMistakes = false) {
  if (!isRetryMistakes) {
    baseQuizForRestart = quiz;
  }
  wrongQuestions = [];
  activeQuiz = quiz;
  currentQIndex = 0;
  score = 0;

  dashboardSection.classList.add("hidden");
  playerSection.classList.remove("hidden");
  document.getElementById("player-title").textContent = isRetryMistakes
    ? `🎯 Dogrywka (błędne pytania): ${quiz.tytul}`
    : quiz.tytul;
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
    wrongQuestions.push(qData); 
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
      : "Dobra rozgrzewka! Popraw błędne pytania albo zajrzyj do ściągawki PDF.";

  // Dynamiczny przycisk „Popraw swoje błędy”
  const restartBtn = document.getElementById("btn-restart-quiz");
  let retryBtn = document.getElementById("btn-retry-mistakes");
  if (!retryBtn && restartBtn && restartBtn.parentNode) {
    retryBtn = document.createElement("button");
    retryBtn.id = "btn-retry-mistakes";
    retryBtn.type = "button";
    retryBtn.className = "btn-primary";
    retryBtn.style.marginRight = "8px";
    restartBtn.parentNode.insertBefore(retryBtn, restartBtn);
  }

  if (retryBtn) {
    if (wrongQuestions.length > 0) {
      retryBtn.textContent = `🎯 Popraw swoje błędy (${wrongQuestions.length})`;
      retryBtn.classList.remove("hidden");
      retryBtn.onclick = () => {
        startQuiz({ ...baseQuizForRestart, pytania: [...wrongQuestions] }, true);
      };
    } else {
      retryBtn.classList.add("hidden");
    }
  }
}

function backToDashboard() {
  playerSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");
}


document.getElementById("btn-back-to-grid").addEventListener("click", backToDashboard);
document.getElementById("btn-summary-back").addEventListener("click", backToDashboard);
document.getElementById("btn-restart-quiz").addEventListener("click", () => startQuiz(baseQuizForRestart || activeQuiz));

// 5. MODAL DRUKU PDF A4: ŚCIĄGAWKA / CZYSTY TEST UCZNIA / OSOBNY KLUCZ ODPOWIEDZI
const modal = document.getElementById("cheatsheet-modal");

function openCheatsheet(quiz) { // <-- DOPISZ OD TEGO MIEJSCA
  document.getElementById("modal-cheatsheet-title").textContent = `📄 Ściągawka przed sprawdzianem: ${quiz.tytul}`;
  document.getElementById("modal-cheatsheet-body").innerHTML = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #111827;">
      <div style="border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 14px;">
        <h2 style="margin: 0; font-size: 1.2rem; color: #111827;">📄 Ściągawka: ${quiz.tytul}</h2>
        <div style="font-size: 0.85rem; color: #4b5563; margin-top: 3px;">Przedmiot: ${quiz.przedmiot || "Ogólny"} • Klasa: ${quiz.klasa || "4-6"}</div>
      </div>
      ${quiz.sciagawka_html || "<p>Brak wygenerowanej ściągawki dla tego quizu.</p>"}
    </div>
  `;
  modal.classList.remove("hidden");
} 

function openTestSheet(quiz) {
  const letters = ["A", "B", "C", "D", "E", "F"];
  const pytania = Array.isArray(quiz.pytania) ? quiz.pytania : [];

  const questionsHtml = pytania.map((q, idx) => {
    const optsHtml = (q.opcje || []).map((opt, oIdx) => `
      <div style="margin: 5px 0 5px 14px; font-size: 0.96rem; color: #111827;">
        <span style="display: inline-block; width: 14px; height: 14px; border: 1.5px solid #111827; margin-right: 8px; vertical-align: middle;"></span>
        <strong>${letters[oIdx] || oIdx + 1})</strong> ${opt}
      </div>
    `).join("");

    return `
      <div style="margin-bottom: 14px; page-break-inside: avoid;">
        <div style="font-weight: 700; margin-bottom: 4px; color: #111827;">${idx + 1}. ${q.pytanie}</div>
        ${optsHtml}
      </div>
    `;
  }).join("");

  document.getElementById("modal-cheatsheet-title").textContent = `📝 Arkusz testu (dla ucznia): ${quiz.tytul}`;
  document.getElementById("modal-cheatsheet-body").innerHTML = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #111827;">
      <div class="no-print" style="background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 8px 12px; border-radius: 6px; font-size: 0.85rem; margin-bottom: 12px;">
        💡 <strong>Wskazówka:</strong> Ten arkusz odpowiada aktualnemu Kluczowi PDF w Twoim pulpicie. Jeśli planujesz później użyć przycisku <em>„Przetasuj odpowiedzi i klucze”</em>, wygeneruj najpierw pasujący Klucz PDF do tego wydruku.
      </div>
      <div style="border-bottom: 2px solid #111827; padding-bottom: 10px; margin-bottom: 16px;">
        <div style="display: flex; justify-content: space-between; font-size: 0.88rem; color: #374151; margin-bottom: 8px;">
          <span><strong>Imię i nazwisko:</strong> ......................................................</span>
          <span><strong>Klasa:</strong> ............. &nbsp;&nbsp; <strong>Data:</strong> ....................</span>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <h2 style="margin: 0; font-size: 1.18rem; color: #111827;">📝 ${quiz.tytul}</h2>
          <span style="border: 1.5px solid #111827; padding: 4px 10px; font-weight: 700; font-size: 0.9rem;">Wynik: _____ / ${pytania.length} pkt</span>
        </div>
        <div style="font-size: 0.82rem; color: #4b5563; margin-top: 4px;">Przedmiot: ${quiz.przedmiot || "Ogólny"} • Zaznacz krzyżykiem [X] jedną prawidłową odpowiedź.</div>
      </div>
      ${questionsHtml}
    </div>
  `;
  modal.classList.remove("hidden");
}

function openAnswerKey(quiz) {
  const letters = ["A", "B", "C", "D", "E", "F"];
  const pytania = Array.isArray(quiz.pytania) ? quiz.pytania : [];

  const keyListHtml = pytania.map((q, idx) => {
    const correctLetter = letters[q.poprawna] || "?";
    const correctText = (q.opcje && q.opcje[q.poprawna]) ? q.opcje[q.poprawna] : "";
    return `
      <div style="margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid #e5e7eb; page-break-inside: avoid;">
        <div style="font-weight: 700; color: #111827;">${idx + 1}. Odpowiedź: <span style="background: #dcfce7; border: 1px solid #16a34a; padding: 1px 7px; border-radius: 4px;">${correctLetter}</span> — ${correctText}</div>
        ${q.wyjasnienie ? `<div style="font-size: 0.88rem; color: #374151; margin-top: 3px;">💡 <em>${q.wyjasnienie}</em></div>` : ""}
      </div>
    `;
  }).join("");

  document.getElementById("modal-cheatsheet-title").textContent = `🔑 Klucz odpowiedzi (Nauczyciel / Rodzic): ${quiz.tytul}`;
  document.getElementById("modal-cheatsheet-body").innerHTML = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #111827;">
      <div style="border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 14px;">
        <h2 style="margin: 0; font-size: 1.18rem; color: #111827;">🔑 Klucz odpowiedzi — ${quiz.tytul}</h2>
        <div style="font-size: 0.85rem; color: #4b5563; margin-top: 3px;">Przedmiot: ${quiz.przedmiot || "Ogólny"} • Klasa: ${quiz.klasa || "4-6"} • Liczba pytań: ${pytania.length}</div>
      </div>
      ${keyListHtml}
    </div>
  `;
  modal.classList.remove("hidden");
}


document.getElementById("btn-close-modal").addEventListener("click", () => modal.classList.add("hidden"));
//document.getElementById("btn-print-cheatsheet").addEventListener("click", () => window.print());

document.getElementById("btn-print-cheatsheet").addEventListener("click", () => {
  const paperContent = document.getElementById("modal-cheatsheet-body").innerHTML;
  const printFrame = document.createElement("iframe");
  printFrame.style.cssText = "position:fixed; right:0; bottom:0; width:0; height:0; border:0;";
  document.body.appendChild(printFrame);

  const doc = printFrame.contentWindow.document;
  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8">
  <title>Wydruk A4 — APEX Quiz</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 14mm; }
    body { margin: 0; padding: 0; background: #ffffff; color: #111827; font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.5; }
    .no-print { display: none !important; }
  </style>
</head>
<body>${paperContent}</body>
</html>`);
  doc.close();

  printFrame.contentWindow.focus();
  printFrame.contentWindow.print();
  setTimeout(() => printFrame.remove(), 1000);
});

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
      pytania: shuffleQuizQuestions(tempQuiz.pytania),
      sciagawka_html: tempQuiz.sciagawka_html || ""
    });
  } catch (err) {
    console.warn("Błąd zapisu tymczasowego quizu:", err);
  }
}

// 7. GENERATOR NOWEGO QUIZU WEWNĄTRZ PULPITU (OPIS LUB ZDJĘCIA PODRĘCZNIKA)
const dashCreatorBox = document.getElementById("dash-creator-box");
const dashForm = document.getElementById("dash-quiz-form");
const dashStatus = document.getElementById("dash-creator-status");
const dashPanelOpis = document.getElementById("dash-panel-opis");
const dashPanelZdjecia = document.getElementById("dash-panel-zdjecia");
const dashTrybInput = document.getElementById("dash-tryb");
const dashZakresInput = document.getElementById("dash-zakres");
const dashZdjeciaInput = document.getElementById("dash-zdjecia-input");
const dashZdjeciaLabel = document.getElementById("dash-zdjecia-label");

document.querySelectorAll(".dash-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".dash-tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const mode = btn.getAttribute("data-mode");
    const isPro = currentUserPlan !== "free";
    const maxPhotos = isPro ? APEX_CONFIG.PRO_MAX_PHOTOS : APEX_CONFIG.FREE_MAX_PHOTOS;
    const maxBatchMB = isPro ? (APEX_CONFIG.PRO_MAX_BATCH_MB || 4.5) : APEX_CONFIG.MAX_TOTAL_BATCH_MB; // <-- DOPISZ TĘ LINIJKĘ

    if (mode === "zdjecia") {
      dashPanelOpis.classList.add("hidden");
      dashPanelZdjecia.classList.remove("hidden");
      dashTrybInput.value = "Ze zdjęć podręcznika";
      dashZakresInput.removeAttribute("required");
      dashZdjeciaLabel.textContent = `Wybierz zdjęcia stron z podręcznika (maks. ${maxPhotos} str., paczka do ${maxBatchMB} MB) *`; // <-- ZAMIEŃ MAX_TOTAL_BATCH_MB NA maxBatchMB
    } else {

      dashPanelOpis.classList.remove("hidden");
      dashPanelZdjecia.classList.add("hidden");
      dashTrybInput.value = "Z opisu tematu";
      dashZakresInput.setAttribute("required", "required");
    }
  });
});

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
  dashStatus.textContent = "";

      try {
    const rawImie = document.getElementById("dash-imie").value.trim() || "Ucznia";
    const przedmiot = document.getElementById("dash-przedmiot").value.trim() || "Przedmiot";
    const { isPro: hasProCode, cleanName: imie } = parseProInviteName(rawImie, "Ucznia");

    const userRef = doc(db, "users", currentUser.uid);
    const userSnap = await getDoc(userRef);
    let userPlan = userSnap.exists() ? (userSnap.data().plan || "free") : "free";

    if (hasProCode && userPlan !== "pro") {
      userPlan = "pro";
      currentUserPlan = "pro";
      await setDoc(userRef, { plan: "pro" }, { merge: true });
      const planPill = document.getElementById("topbar-plan-pill");
      if (planPill) planPill.textContent = "👑 Konto PRO (Bez limitu)";
      document.getElementById("upgrade-banner")?.classList.add("hidden");
    }
   


    const isPro = userPlan !== "free";

    if (!isPro && userQuizzes.length >= APEX_CONFIG.FREE_MAX_QUIZZES) {
      dashStatus.style.color = "#fbbf24";
      dashStatus.innerHTML = `🔒 <strong>Limit planu Start (${APEX_CONFIG.FREE_MAX_QUIZZES} darmowy quiz) został wykorzystany.</strong> Aktywuj pakiet bez limitu lub użyj kodu VIP.`;
      return;
    }

    const klasa = document.getElementById("dash-klasa").value;
    const liczba = document.getElementById("dash-liczba").value;
    const tryb = dashTrybInput.value;

    const payload = {
      projekt: "APEX_Quiz_Kreator",
      tryb_wejscia: tryb,
      imie_dziecka: imie,
      klasa: klasa,
      przedmiot: przedmiot,
      liczba_pytan: liczba,
      pakiet: userPlan,
      email: currentUser.email
    };

    if (tryb === "Ze zdjęć podręcznika") {
      btn.textContent = "📸 Kompresuję zdjęcia stron...";
      const { images, totalMB } = await compressImagesBatch(dashZdjeciaInput.files, isPro);
      const uwagi = document.getElementById("dash-uwagi-zdjecia").value.trim();

      payload.zakres_tematu = uwagi || `Materiał ze zdjęć podręcznika (${images.length} str.)`;
      payload.liczba_zdjec = images.length;
      payload.waga_paczki_mb = totalMB;
      payload.zdjecia_base64 = images;
    } else {
      payload.zakres_tematu = dashZakresInput.value.trim();
    }

   btn.textContent = "⏳ AI analizuje materiał i tworzy quiz...";

   const parsed = await fetchQuizWithRetry(
   dashForm.action,
   payload,
   (msg) => { btn.textContent = msg; }
 );



    await addDoc(collection(db, "quizzes"), {
      ownerUid: currentUser.uid,
      tytul: parsed.tytul || `${przedmiot}: ${payload.zakres_tematu.slice(0, 50)}`,
      przedmiot: parsed.przedmiot || przedmiot,
      klasa: parsed.klasa || klasa,
      opis: parsed.opis || "",
      createdAtMs: Date.now(),
      pytania: shuffleQuizQuestions(parsed.pytania),
      sciagawka_html: parsed.sciagawka_html || ""
    });

    dashForm.reset();
    dashCreatorBox.classList.add("hidden");
    await loadUserQuizzes(currentUser.uid);
  } catch (err) {
    dashStatus.style.color = "#f87171";
    dashStatus.textContent = "❌ " + err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
});

// 9. PRZYCISKI PUBLICZNEJ STRONY TWÓRCY (@Nick lub profil.html?uid=...)
// 9. PRZYCISKI PUBLICZNEJ STRONY TWÓRCY (profil?nick=... lub profil?uid=...)
function getMyPublicProfileUrl() {
  const rawName = document.getElementById("topbar-username")?.textContent.trim() || "";
  const cleanHandle = rawName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-zA-Z0-9_-]/g, "");

  const isPagesDev = window.location.hostname.endsWith("pages.dev");
  const basePage = isPagesDev ? "profil" : "profil.html";

  if (cleanHandle.length >= 2) {
    return new URL(`${basePage}?nick=${encodeURIComponent(cleanHandle)}`, window.location.origin).href;
  }
  return new URL(`${basePage}?uid=${encodeURIComponent(currentUser.uid)}`, window.location.origin).href;
}

document.getElementById("btn-copy-public-profile")?.addEventListener("click", async () => {
  if (!currentUser) return;
  const profileUrl = getMyPublicProfileUrl();
  try {
    await navigator.clipboard.writeText(profileUrl);
    alert(`✅ Stały, krótki link do Twojej publicznej strony quizów został skopiowany!\n\n${profileUrl}\n\nWklej go raz na swoją stronę lub prześlij klasie — każdy quiz z zaznaczonym polem „🌐 Widoczny na mojej stronie publicznej” pojawi się tam automatycznie.`);
  } catch (_) {
    prompt("Skopiuj stały link do swojej publicznej strony quizów:", profileUrl);
  }
});

document.getElementById("btn-open-public-profile")?.addEventListener("click", () => {
  if (!currentUser) return;
  window.open(getMyPublicProfileUrl(), "_blank");
});

//-------------------------------------------------------

document.getElementById("btn-reset-password").addEventListener("click", async () => {
  clearError();
  const email = document.getElementById("auth-email").value.trim();
  if (!email) {
    showError("Wpisz najpierw swój adres e-mail powyżej, aby wysłać link do zmiany hasła.");
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    alert(`✅ Wysłaliśmy wiadomość z linkiem do ustawienia nowego hasła na adres: ${email}`);
  } catch (err) {
    showError("Nie udało się wysłać linku resetującego: " + err.message);
  }
});

// 10. PANEL STATYSTYK QUIZU (LICZBA PODEJŚĆ, UCZNIOWIE, SKUTECZNOŚĆ PYTAŃ)
const statsModal = document.getElementById("stats-modal");
let activeStatsQuiz = null;

document.getElementById("btn-close-stats-modal")?.addEventListener("click", () => {
  statsModal.classList.add("hidden");
});

document.getElementById("btn-clear-quiz-stats")?.addEventListener("click", async () => {
  if (!activeStatsQuiz) return;
  if (!confirm(`Czy na pewno usunąć wszystkie zapisane wyniki uczniów dla quizu „${activeStatsQuiz.tytul}”?`)) return;

  try {
    const qSnap = await getDocs(query(collection(db, "quiz_attempts"), where("quizId", "==", activeStatsQuiz.id)));
    const deletions = [];
    qSnap.forEach((d) => deletions.push(deleteDoc(doc(db, "quiz_attempts", d.id))));
    await Promise.all(deletions);
    await openQuizStatsModal(activeStatsQuiz);
  } catch (err) {
    alert("Błąd czyszczenia statystyk: " + err.message);
  }
});

async function openQuizStatsModal(quiz) {
  activeStatsQuiz = quiz;
  const titleEl = document.getElementById("stats-modal-title");
  const bodyEl = document.getElementById("stats-modal-body");

  titleEl.textContent = `📊 Statystyki: ${quiz.tytul}`;
  bodyEl.innerHTML = `<p class="muted-text">⏳ Pobieram wyniki z bazy danych...</p>`;
  statsModal.classList.remove("hidden");

  try {
    const snap = await getDocs(query(collection(db, "quiz_attempts"), where("quizId", "==", quiz.id)));
    const attempts = [];
    snap.forEach((d) => attempts.push({ id: d.id, ...d.data() }));
    attempts.sort((a, b) => (b.finishedAtMs || 0) - (a.finishedAtMs || 0));

    if (attempts.length === 0) {
      bodyEl.innerHTML = `
        <div style="text-align: center; padding: 28px 14px; background: #0d1117; border: 1px dashed #30363d; border-radius: 12px;">
          <div style="font-size: 2.2rem; margin-bottom: 8px;">📭</div>
          <h4 style="margin: 0 0 6px; color: #ffffff;">Brak zapisanych podejść do tego quizu</h4>
          <p class="muted-text" style="margin: 0;">Kliknij <strong>„📤 Udostępnij”</strong> na kafelku quizu i wyślij link uczniom — każdy rozwiązany test pojawi się w tym miejscu wraz z analizą pytań.</p>
        </div>
      `;
      return;
    }

    const totalAttempts = attempts.length;
    const avgPct = Math.round(attempts.reduce((acc, a) => acc + (Number(a.pct) || 0), 0) / totalAttempts);
    const bestPct = Math.max(...attempts.map((a) => Number(a.pct) || 0));

    const pytania = Array.isArray(quiz.pytania) ? quiz.pytania : [];
    const questionsBreakdownHtml = pytania.map((q, idx) => {
      let answeredCount = 0;
      let correctCount = 0;
      attempts.forEach((a) => {
        if (Array.isArray(a.answersResults) && typeof a.answersResults[idx] === "boolean") {
          answeredCount++;
          if (a.answersResults[idx]) correctCount++;
        }
      });
      const qPct = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;
      const barColor = qPct >= 75 ? "#56d364" : qPct >= 45 ? "#fbbf24" : "#f87171";

      return `
        <div style="margin-bottom: 10px; padding: 10px 12px; background: #0d1117; border: 1px solid #30363d; border-radius: 8px;">
          <div style="display: flex; justify-content: space-between; gap: 10px; font-size: 0.88rem; margin-bottom: 5px;">
            <span><strong>${idx + 1}.</strong> ${q.pytanie}</span>
            <strong style="color: ${barColor}; white-space: nowrap;">${qPct}% (${correctCount}/${answeredCount})</strong>
          </div>
          <div style="width: 100%; height: 6px; background: #21262d; border-radius: 999px; overflow: hidden;">
            <div style="width: ${qPct}%; height: 100%; background: ${barColor};"></div>
          </div>
        </div>
      `;
    }).join("");

    const rowsHtml = attempts.map((a) => {
      const dateStr = a.finishedAtMs
        ? new Date(a.finishedAtMs).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "—";
      const badgeColor = a.pct >= 75 ? "#56d364" : a.pct >= 50 ? "#fbbf24" : "#f87171";
      const timeTxt = a.durationSec ? `${a.durationSec} s` : "—";

      return `
        <tr style="border-bottom: 1px solid #21262d;">
          <td style="padding: 8px 10px; font-weight: 600;">👤 ${a.studentName || "Uczeń"}</td>
          <td style="padding: 8px 10px; color: #8b949e; font-size: 0.84rem;">${dateStr}</td>
          <td style="padding: 8px 10px;">${a.score} / ${a.total}</td>
          <td style="padding: 8px 10px;"><strong style="color: ${badgeColor};">${a.pct}%</strong></td>
          <td style="padding: 8px 10px; color: #8b949e; font-size: 0.84rem;">${timeTxt}</td>
        </tr>
      `;
    }).join("");

    bodyEl.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 18px;">
        <div style="background: #0d1117; border: 1px solid #30363d; border-radius: 10px; padding: 12px; text-align: center;">
          <div style="font-size: 0.8rem; color: #8b949e;">Liczba podejść</div>
          <div style="font-size: 1.55rem; font-weight: 800; color: #38bdf8;">${totalAttempts}</div>
        </div>
        <div style="background: #0d1117; border: 1px solid #30363d; border-radius: 10px; padding: 12px; text-align: center;">
          <div style="font-size: 0.8rem; color: #8b949e;">Średnia skuteczność</div>
          <div style="font-size: 1.55rem; font-weight: 800; color: #56d364;">${avgPct}%</div>
        </div>
        <div style="background: #0d1117; border: 1px solid #30363d; border-radius: 10px; padding: 12px; text-align: center;">
          <div style="font-size: 0.8rem; color: #8b949e;">Najlepszy wynik</div>
          <div style="font-size: 1.55rem; font-weight: 800; color: #fbbf24;">${bestPct}%</div>
        </div>
      </div>

      <h4 style="margin: 0 0 10px; color: #ffffff;">🎯 Skuteczność według pytań (co wymaga powtórki)</h4>
      <div style="margin-bottom: 20px;">${questionsBreakdownHtml}</div>

      <h4 style="margin: 0 0 10px; color: #ffffff;">📋 Historia rozwiązań uczniów</h4>
      <div style="overflow-x: auto; background: #0d1117; border: 1px solid #30363d; border-radius: 10px;">
        <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 0.9rem;">
          <thead>
            <tr style="border-bottom: 1px solid #30363d; color: #8b949e; font-size: 0.82rem;">
              <th style="padding: 9px 10px;">Uczeń / Nick</th>
              <th style="padding: 9px 10px;">Data</th>
              <th style="padding: 9px 10px;">Punkty</th>
              <th style="padding: 9px 10px;">Wynik %</th>
              <th style="padding: 9px 10px;">Czas</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  } catch (err) {
    bodyEl.innerHTML = `<p class="error-box">❌ Nie udało się wczytać statystyk: ${err.message}</p>`;
  }
}


