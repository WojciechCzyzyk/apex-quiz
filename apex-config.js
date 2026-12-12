// apex-config.js — Centralna konfiguracja SaaS i silnik kompresji zdjęć (Single Source of Truth)
import { firebaseConfig } from "./firebase-config.js";
export const APEX_CONFIG = {
  // 1. Limity darmowego planu Start
  FREE_MAX_QUIZZES: 1,         // Ile quizów może zapisać konto darmowe (0 zł)
  FREE_DELETE_LIMIT: 10,       // Ile razy konto darmowe może usunąć quiz (docelowo np. 1 lub 2)

  // 2. Limity skanowania zdjęć podręcznika (Ścieżka B)
  FREE_MAX_PHOTOS: 2,          // Maks. liczba zdjęć w wersji darmowej i dla gościa
  PRO_MAX_PHOTOS: 10,          // Maks. liczba zdjęć w planach płatnych / PRO
  MAX_SINGLE_FILE_KB: 400,     // Maks. waga pojedynczego zdjęcia po kompresji (KB)
  MAX_TOTAL_BATCH_MB: 2,       // Maks. łączna waga paczki w wersji darmowej (MB)
  PRO_MAX_BATCH_MB: 5,       // <-- DOPISZ TĘ LINIJKĘ (maks. waga paczki dla PRO/płatnych w MB)
  TARGET_WIDTH_PX: 1024,       // Szerokość skalowania w przeglądarce (czytelny druk)


  // 3. Cennik (gotowy do podpięcia pod dynamiczne etykiety w przyszłości)
  PRICING: {
    FREE: 0,
    MONTHLY: 9.90,
    YEARLY: 49.90,
    PRO_LIFETIME: 199.00,
    VIP_SINGLE: 49.00
  },

 // Konfiguracja kodu VIP/PRO w polu Imię/Nick (np. "PRO Janek" lub "VIP2026 Ania")
  PRO_INVITE: {
    ENABLED: true,    // Ustaw na false, aby całkowicie wyłączyć aktywację konta PRO prefiksem
    PREFIX: "PRO"     // Dowolne tajne słowo-klucz (bez rozróżniania wielkości liter)
  },
  
  // Promocja startowa dla pierwszych 100 testerów (30 dni pełnego dostępu za 0 zł)
  EARLY_ADOPTERS: {
    ENABLED: true,
    MAX_USERS: 100,
    TRIAL_DAYS: 30
  },
  
  // 4. Bramka płatności HotPay (BLIK / Przelew online) — Circuit Breaker
  HOTPAY: {
    ENABLED: false, // Zmień na true po akceptacji konta i wklejeniu klucza SEKRET
    ENDPOINT: "https://platnosci.hotpay" + ".pl/",
    SEKRET: "V1hGa01Ud0ZoNGFFUm1nM3p5QkNVbWlwdHR1MzFtSlY4N0htb2FIZTRRcz0",  //TU_WKLEISZ_SWOJ_SEKRET_Z_HOTPAY
    RETURN_URL: "https://quiz-apex.pages" + ".dev/dashboard.html?payment=return",
    DISABLED_MSG: "⏳ Bramka płatności BLIK/Przelew jest w trakcie końcowej aktywacji operatorskiej. Jeśli chcesz odblokować pakiet od razu, napisz na kontakt@apex-quiz.pl!",
    PLANS: {
      monthly: {
        id: "monthly",
        name: "APEX Quiz — Abonament Miesięczny (30 dni)",
        amount: "9.90"
      },
      yearly: {
        id: "yearly",
        name: "APEX Quiz — Pakiet Rok Szkolny (12 miesięcy)",
        amount: "49.90"
      },
      pro: {
        id: "pro",
        name: "APEX Quiz — Konto PRO No-Limit (Bezterminowo)",
        amount: "199.00"
      }
    }
  }

  
};

// Pomocnicza funkcja kompresji listy plików <input type="file"> do lekkich JPEG Base64
export async function compressImagesBatch(fileList, isPro = false) {
  const maxPhotos = isPro ? APEX_CONFIG.PRO_MAX_PHOTOS : APEX_CONFIG.FREE_MAX_PHOTOS;
  const files = Array.from(fileList || []);

  if (files.length === 0) {
    throw new Error("Wybierz przynajmniej jedno zdjęcie strony z podręcznika.");
  }
  if (files.length > maxPhotos) {
    throw new Error(
      isPro
        ? `Możesz wgrać maksymalnie ${maxPhotos} stron naraz.`
        : `W darmowym pakiecie możesz wgrać maksymalnie ${maxPhotos} zdjęcia naraz (w koncie PRO do ${APEX_CONFIG.PRO_MAX_PHOTOS}).`
    );
  }

  const results = [];
  let totalBytes = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file.type.startsWith("image/")) {
      throw new Error(`Plik „${file.name}” nie jest zdjęciem.`);
    }

    const compressed = await resizeSingleImage(file);
    const sizeKB = Math.round(compressed.bytes / 1024);

    if (sizeKB > APEX_CONFIG.MAX_SINGLE_FILE_KB) {
      throw new Error(
        `Zdjęcie „${file.name}” po kompresji waży ${sizeKB} KB (limit: ${APEX_CONFIG.MAX_SINGLE_FILE_KB} KB). Zrób zdjęcie w nieco mniejszej rozdzielczości.`
      );
    }

    totalBytes += compressed.bytes;
    results.push({
      nazwa: `strona_${i + 1}.jpg`,
      mime: "image/jpeg",
      sizeKB,
      data: compressed.base64
    });
  }

  const maxBatchMB = isPro ? (APEX_CONFIG.PRO_MAX_BATCH_MB || 4.5) : APEX_CONFIG.MAX_TOTAL_BATCH_MB;
  const totalMB = +(totalBytes / (1024 * 1024)).toFixed(2);
  if (totalMB > maxBatchMB) {
    throw new Error(
      `Łączna waga paczki wynosi ${totalMB} MB (maksymalny limit w Twoim pakiecie to ${maxBatchMB} MB). Zmniejsz liczbę zdjęć.`
    );
  }


  return { images: results, totalMB };
}

function resizeSingleImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Nie udało się odczytać pliku zdjęcia."));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Uszkodzony plik obrazu."));
      img.onload = () => {
        const maxBytes = (APEX_CONFIG.MAX_SINGLE_FILE_KB || 500) * 1024;
        const steps = [
          { width: APEX_CONFIG.TARGET_WIDTH_PX || 1024, quality: APEX_CONFIG.JPEG_QUALITY || 0.78 },
          { width: APEX_CONFIG.TARGET_WIDTH_PX || 1024, quality: 0.65 },
          { width: 880, quality: 0.62 },
          { width: 780, quality: 0.55 }
        ];

        let bestResult = null;

        for (const step of steps) {
          const scale = Math.min(1, step.width / img.width);
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);

          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);

          const dataUrl = canvas.toDataURL("image/jpeg", step.quality);
          const base64 = dataUrl.split(",")[1];
          const bytes = Math.round((base64.length * 3) / 4);
          bestResult = { base64, bytes };

          if (bytes <= maxBytes) {
            break; // Udało się zmieścić w limicie!
          }
        }

        resolve(bestResult);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// Wysyłka bezpiecznego formularza płatności do HotPay (BLIK / Przelewy)
export function submitHotPayCheckout(planKey, user) {
  const cfg = APEX_CONFIG.HOTPAY;
  if (!cfg || !cfg.ENABLED) {
    alert(cfg?.DISABLED_MSG || "Płatności online są chwilowo wyłączone.");
    return false;
  }
  if (!user || !user.uid) {
    alert("Zaloguj się najpierw na swoje konto, aby przypisać pakiet.");
    return false;
  }
  const planObj = cfg.PLANS[planKey];
  if (!planObj) {
    alert("Nieznany pakiet płatności.");
    return false;
  }

  // Kodujemy UID oraz klucz pakietu w ID_ZAMOWIENIA: np. "uid123|yearly|1733290000"
  const orderId = `${user.uid}|${planObj.id}|${Date.now()}`;

  const fields = {
    SEKRET: cfg.SEKRET,
    KWOTA: planObj.amount,
    NAZWA_USLUGI: planObj.name,
    ADRES_WWW: cfg.RETURN_URL,
    ID_ZAMOWIENIA: orderId,
    EMAIL: user.email || "",
    DANE_OSOBOWE: user.displayName || ""
  };

  const form = document.createElement("form");
  form.method = "POST";
  form.action = cfg.ENDPOINT;
  form.style.display = "none";

  Object.entries(fields).forEach(([key, val]) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = key;
    input.value = val;
    form.appendChild(input);
  });

  document.body.appendChild(form);
  form.submit();
  return true;
}
// Rozpoznaje prefiks z APEX_CONFIG.PRO_INVITE (np. "PRO Janek" -> { isPro: true, cleanName: "Janek" })
export function parseProInviteName(rawName, fallbackName = "Uczeń") {
  const trimmed = (rawName || "").trim();
  const cfg = APEX_CONFIG.PRO_INVITE;

  if (!cfg || !cfg.ENABLED || !cfg.PREFIX) {
    return { isPro: false, cleanName: trimmed || fallbackName };
  }

  const escapedPrefix = cfg.PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`^${escapedPrefix}(?:\\s*:|\\s+|-)`, "i");

  if (regex.test(trimmed)) {
    const cleaned = trimmed.replace(regex, "").trim() || fallbackName;
    return { isPro: true, cleanName: cleaned };
  }

  return { isPro: false, cleanName: trimmed || fallbackName };
}

// Cicha telemetria generowania quizów do Firestore REST API (bez blokowania użytkownika)
async function sendGenerationTelemetry(entry) {
  try {
     const projectId = firebaseConfig?.projectId;
     const apiKey = firebaseConfig?.apiKey;

    if (!projectId || !apiKey) return;

    const host = "firestore." + "googleapis.com";
    const url = `https://${host}/v1/projects/${projectId}/databases/(default)/documents/generation_logs?key=${apiKey}`;

    const body = {
      fields: {
        status: { stringValue: String(entry.status || "unknown") },
        attempts: { integerValue: String(entry.attempts || 1) },
        durationMs: { integerValue: String(Math.round(entry.durationMs || 0)) },
        tryb: { stringValue: String(entry.tryb || "Tekst") },
        przedmiot: { stringValue: String(entry.przedmiot || "-") },
        liczba_pytan: { stringValue: String(entry.liczba_pytan || "Auto") },
        email: { stringValue: String(entry.email || "gosc") },
        errorMessage: { stringValue: String(entry.errorMessage || "") },
        createdAtMs: { integerValue: String(Date.now()) }
      }
    };

    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).catch(() => {});
  } catch (_) {}
}


// Niezawodne wywołanie Make.com + Gemini AI z automatycznym ponawianiem (3 próby) przy przeciążeniu
export async function fetchQuizWithRetry(url, payload, onStatusUpdate = null, maxAttempts = 3) {
  let lastError = null;
  const startedAt = performance.now();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (attempt > 1 && typeof onStatusUpdate === "function") {
        onStatusUpdate(`⏳ Serwer AI jest chwilowo obciążony — ponawiam próbę (${attempt}/${maxAttempts})...`);
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 55000); // 55s limit czasu

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const rawText = await response.text();
      if (!rawText || rawText.trim() === "Accepted") {
        throw new Error("Przekroczono czas oczekiwania na odpowiedź AI (Accepted)");
      }

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error("Niekompletna odpowiedź z generatora AI");
      }

      const parsed = JSON.parse(jsonMatch[0]);
      if (!parsed || !Array.isArray(parsed.pytania) || parsed.pytania.length === 0) {
        throw new Error("AI zwróciło pustą listę pytań");
      }

  sendGenerationTelemetry({
  status: "success",
  attempts: attempt,
  durationMs: performance.now() - startedAt,
  tryb: payload?.tryb_wejscia,
  przedmiot: payload?.przedmiot,
  liczba_pytan: payload?.liczba_pytan,
  email: payload?.email
});

      return parsed; // Sukces!
    } catch (err) {
      lastError = err;
      console.warn(`[APEX Retry] Próba ${attempt}/${maxAttempts} nieudana:`, err.message);

      if (attempt < maxAttempts) {
        const waitMs = attempt * 3000; // Odczekaj 3s po 1. próbie, 6s po 2. próbie
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }
   sendGenerationTelemetry({
    status: "error",
    attempts: maxAttempts,
    durationMs: performance.now() - startedAt,
    tryb: payload?.tryb_wejscia,
    przedmiot: payload?.przedmiot,
    liczba_pytan: payload?.liczba_pytan,
    email: payload?.email,
    errorMessage: lastError?.message || "timeout"
  });
  throw new Error(
    `Serwer AI jest obecnie bardzo obciążony (nie udało się po ${maxAttempts} próbach: ${lastError?.message || "timeout"}). Odczekaj 10 sekund i kliknij ponownie.`
  );
}
