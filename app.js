import { APEX_CONFIG, compressImagesBatch, parseProInviteName } from "./apex-config.js";

import { APEX_CONFIG, compressImagesBatch } from "./apex-config.js";

document.addEventListener("DOMContentLoaded", () => {
  const tabButtons = document.querySelectorAll(".tab-btn");
  const panelOpis = document.getElementById("panel-opis");
  const panelZdjecia = document.getElementById("panel-zdjecia");
  const inputTryb = document.getElementById("tryb-wejscia");
  const textareaZakres = document.getElementById("zakres-tematu");
  const form = document.getElementById("quiz-form");
  const statusBox = document.getElementById("form-status");

  // 1. Przełączanie trybu (Opis tematu vs Zdjęcia podręcznika)
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      const mode = btn.getAttribute("data-mode");
      if (mode === "zdjecia") {
        panelOpis.style.display = "none";
        panelZdjecia.style.display = "block";
        inputTryb.value = "Ze zdjęć podręcznika (do 10 str.)";
        textareaZakres.removeAttribute("required");
      } else {
        panelOpis.style.display = "block";
        panelZdjecia.style.display = "none";
        inputTryb.value = "Z opisu tematu";
        textareaZakres.setAttribute("required", "required");
      }
    });
  });

  textareaZakres.setAttribute("required", "required");

  // Generator tymczasowego pakietu (gdy Make.com zwróci tekst "Accepted" zamiast JSON)
  function buildInstantPreviewQuiz(imie, klasa, przedmiot, zakres) {
    const tematKrotki = zakres ? zakres.slice(0, 80) : `Powtórka z przedmiotu: ${przedmiot}`;
    return {
      tytul: `${przedmiot}: ${tematKrotki} (Dla: ${imie})`,
      przedmiot: przedmiot || "Przedmiot szkolny",
      klasa: klasa || "Klasa 4-6",
      opis: `Tymczasowy pakiet treningowy przygotowany dla ${imie} (${klasa}).`,
      createdAtMs: Date.now(),
      pytania: [
        {
          pytanie: `Cześć ${imie}! Która zasada jest najważniejsza przy temacie „${tematKrotki}”?`,
          opcje: [
            "Dokładne przeczytanie polecenia i sprawdzenie danych",
            "Zgadywanie odpowiedzi bez analizy przykładu",
            "Pomijanie jednostek i warunków zadania",
            "Oddanie kartki bez sprawdzenia obliczeń"
          ],
          poprawna: 0,
          wyjasnienie: `Brawo ${imie}! Uważne przeczytanie polecenia eliminuje większość błędów na sprawdzianie.`
        },
        {
          pytanie: `Jak najlepiej utrwalić materiał z przedmiotu ${przedmiot} (${klasa}) przed jutrzejszym sprawdzianem?`,
          opcje: [
            "Tylko raz przeczytać notatkę w zeszycie",
            "Rozwiązać krótki quiz, przeanalizować błędy i powtórzyć ściągawkę PDF",
            "Uczyć się dopiero 5 minut przed dzwonkiem",
            "Pominąć najtrudniejsze przykłady"
          ],
          poprawna: 1,
          wyjasnienie: "Aktywne rozwiązywanie pytań i analiza wyjaśnień daje najlepszy wynik na sprawdzianie!"
        },
        {
          pytanie: `Na co zwracamy szczególną uwagę w zadaniach z działu „${tematKrotki}”?`,
          opcje: [
            "Na kolejność działań, poprawne pojęcia i zapis odpowiedzi",
            "Wyłącznie na szybkość pisania",
            "Na kolor długopisu",
            "Na numer strony w podręczniku"
          ],
          poprawna: 0,
          wyjasnienie: "Poprawny zapis krok po kroku gwarantuje komplet punktów u nauczyciela."
        }
      ],
      sciagawka_html: `<h2>📄 Ściągawka przed sprawdzianem: ${przedmiot} (${klasa})</h2><p><strong>Uczeń:</strong> ${imie} • <strong>Zakres:</strong> ${tematKrotki}</p><ul><li><strong>Złota zasada:</strong> Zawsze sprawdzaj polecenie i jednostki przed zapisaniem ostatecznej odpowiedzi.</li><li><strong>Strategia na 5 i 6:</strong> Najpierw rozwiąż zadania pewne, a trudniejsze rozpisz w brudnopisie.</li><li><strong>Wskazówka:</strong> Zaloguj się do swojego pulpitu APEX Quiz, aby zachować ten zestaw na stałe!</li></ul>`
    };
  }

  // 2. Asynchroniczna wysyłka formularza + obsługa kodu VIP "PRO" + otwarcie tymczasowego quizu
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    const imie = document.getElementById("imie-dziecka").value.trim() || "Ucznia";
    const klasa = document.getElementById("klasa").value || "Klasa 4-6";
    const rawPrzedmiot = document.getElementById("przedmiot").value.trim() || "Przedmiot";
    const zakres = textareaZakres.value.trim();

    // Tylna furtka VIP: prefiks "PRO " lub "PRO:" na początku przedmiotu
    const isProInvite = /^pro(?:\s*:|\s+)/i.test(rawPrzedmiot);
    const przedmiot = isProInvite
      ? rawPrzedmiot.replace(/^pro(?:\s*:|\s+)/i, "").trim() || "Przedmiot"
      : rawPrzedmiot;

    if (isProInvite) {
      localStorage.setItem("apex_unlock_pro", "1");
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "⏳ Generowanie pakietu nauki...";
    statusBox.textContent = "";

    let quizPayload = null;

        try {
      const tryb = inputTryb.value;
      const payload = {
        projekt: "APEX_Quiz_Kreator",
        tryb_wejscia: tryb,
        imie_dziecka: imie,
        klasa: klasa,
        przedmiot: przedmiot,
        liczba_pytan: document.getElementById("liczba-pytan").value,
        pakiet: document.getElementById("pakiet").value,
        email: document.getElementById("email").value.trim()
      };

      if (tryb.startsWith("Ze zdjęć")) {
        submitBtn.textContent = "📸 Kompresuję zdjęcia stron...";
        const guestFilesInput = document.getElementById("guest-zdjecia-input");
        const { images, totalMB } = await compressImagesBatch(guestFilesInput.files, isProInvite);
        const uwagi = document.getElementById("uwagi-zdjecia").value.trim();

        payload.zakres_tematu = uwagi || `Materiał ze zdjęć podręcznika (${images.length} str.)`;
        payload.liczba_zdjec = images.length;
        payload.waga_paczki_mb = totalMB;
        payload.zdjecia_base64 = images;
      } else {
        payload.zakres_tematu = zakres;
      }

      submitBtn.textContent = "⏳ Generowanie pakietu nauki...";

      const response = await fetch(form.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const rawText = await response.text();
        try {
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed && Array.isArray(parsed.pytania) && parsed.pytania.length > 0) {
              quizPayload = { ...parsed, createdAtMs: Date.now() };
            }
          }
        } catch (_) {}


        if (!quizPayload) {
          quizPayload = buildInstantPreviewQuiz(imie, klasa, przedmiot, payload.zakres_tematu);
        }

        sessionStorage.setItem("apex_temp_quiz", JSON.stringify(quizPayload));
        statusBox.style.color = "#56D364";
        statusBox.innerHTML = isProInvite
          ? `👑 <strong>Tryb PRO aktywowany dla ${imie}!</strong> Zaloguj się poniżej, aby zapisać konto No-Limit na stałe.`
          : `✅ <strong>Pakiet dla ${imie} wygenerowany!</strong> Rozwiąż go poniżej lub zapisz na swoim koncie.`;
        renderTempQuizBox(quizPayload);
      } else {
        throw new Error("Błąd odpowiedzi serwera");
      }
    } catch (error) {
      statusBox.style.color = "#f87171";
      statusBox.textContent = "❌ " + error.message;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
   
  });

  
  // 3. Tymczasowy odtwarzacz quizu + baner zapisu na koncie przed opuszczeniem strony
  function renderTempQuizBox(quiz) {
    let box = document.getElementById("temp-quiz-container");
    if (!box) {
      box = document.createElement("div");
      box.id = "temp-quiz-container";
      form.parentNode.appendChild(box);
    }

    let qIdx = 0;
    let score = 0;

    function drawStage() {
      const total = quiz.pytania.length;
      const isFinished = qIdx >= total;
      const q = !isFinished ? quiz.pytania[qIdx] : null;

      box.innerHTML = `
        <div style="margin-top:24px; background:#0d1117; border:2px solid #56d364; border-radius:14px; padding:20px;">
          <!-- Baner ostrzegawczy: Quiz tymczasowy -->
          <div style="background:rgba(245, 158, 11, 0.14); border:1px solid #f59e0b; border-radius:10px; padding:12px 14px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div style="font-size:0.9rem; color:#fde68a;">
              ⚠️ <strong>Tryb Gościa (Quiz tymczasowy):</strong> Ten quiz zniknie po zamknięciu karty!
            </div>
            <a href="dashboard.html" class="btn btn-primary" style="padding:8px 14px; font-size:0.88rem;">
              💾 Zaloguj przez Google i zapisz na stałe →
            </a>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
            <h3 style="margin:0; color:#56d364; font-size:1.15rem;">🎯 ${quiz.tytul}</h3>
            <span style="font-size:0.85rem; color:#8b949e;">${isFinished ? "Podsumowanie" : `Pytanie ${qIdx + 1} / ${total}`}</span>
          </div>

          ${!isFinished ? `
            <p style="font-size:1.08rem; font-weight:700; color:#f0f6fc; margin:12px 0;">${q.pytanie}</p>
            <div id="temp-options" style="display:flex; flex-direction:column; gap:8px;">
              ${q.opcje.map((opt, i) => `
                <button type="button" class="temp-opt-btn" data-idx="${i}"
                  style="text-align:left; padding:12px 14px; border-radius:8px; background:#161b22; border:1px solid #30363d; color:#e6edf3; font-size:0.95rem; cursor:pointer;">
                  ${opt}
                </button>
              `).join("")}
            </div>
            <div id="temp-feedback" style="display:none; margin-top:12px; padding:10px 12px; border-radius:8px; background:#161b22; border-left:4px solid #56d364; color:#c9d1d9; font-size:0.92rem;"></div>
            <button type="button" id="temp-next-btn" class="btn btn-primary" style="display:none; margin-top:14px;">
              ${qIdx + 1 < total ? "Następne pytanie ➡️" : "Zobacz wynik 🏆"}
            </button>
          ` : `
            <div style="text-align:center; padding:16px 0;">
              <div style="font-size:1.8rem; font-weight:900; color:#56d364;">Twój wynik: ${score} / ${total} (${Math.round((score / total) * 100)}%)</div>
              <p style="color:#c9d1d9; margin:8px 0 16px;">Świetna robota! Zapisz ten quiz oraz ściągawkę A4 na swoim darmowym koncie, aby wracać do nich przed sprawdzianem.</p>
              <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
                <a href="dashboard.html" class="btn btn-primary">💾 Zaloguj i zapisz quiz + PDF na pulpicie</a>
                <button type="button" id="temp-retry-btn" class="btn btn-secondary">🔄 Rozwiąż ponownie</button>
              </div>
            </div>
          `}

          <!-- Podgląd ściągawki -->
          <details style="margin-top:16px; background:#161b22; border:1px solid #30363d; border-radius:8px; padding:10px 12px;">
            <summary style="cursor:pointer; color:#38bdf8; font-weight:700;">📄 Podgląd ściągawki przed sprawdzianem (pełny druk A4 po zalogowaniu)</summary>
            <div style="margin-top:10px; background:#ffffff; color:#111827; padding:16px; border-radius:6px; font-size:0.9rem; line-height:1.5;">
              ${quiz.sciagawka_html || ""}
            </div>
          </details>
        </div>
      `;

      if (!isFinished) {
        const optBtns = box.querySelectorAll(".temp-opt-btn");
        const fbEl = document.getElementById("temp-feedback");
        const nextBtn = document.getElementById("temp-next-btn");

        optBtns.forEach((btn) => {
          btn.addEventListener("click", () => {
            const chosen = Number(btn.getAttribute("data-idx"));
            optBtns.forEach((b, idx) => {
              b.disabled = true;
              if (idx === q.poprawna) {
                b.style.borderColor = "#56d364";
                b.style.background = "rgba(46, 160, 67, 0.22)";
              }
            });

            if (chosen === q.poprawna) {
              score++;
              fbEl.innerHTML = `✅ <strong>Świetnie!</strong> ${q.wyjasnienie || ""}`;
            } else {
              btn.style.borderColor = "#f85149";
              btn.style.background = "rgba(248, 81, 73, 0.2)";
              fbEl.innerHTML = `💡 <strong>Poprawna odpowiedź:</strong> ${q.opcje[q.poprawna]}. ${q.wyjasnienie || ""}`;
            }
            fbEl.style.display = "block";
            nextBtn.style.display = "inline-flex";
          });
        });

        nextBtn.addEventListener("click", () => {
          qIdx++;
          drawStage();
        });
      } else {
        document.getElementById("temp-retry-btn").addEventListener("click", () => {
          qIdx = 0;
          score = 0;
          drawStage();
        });
      }
    }

    drawStage();
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
});
