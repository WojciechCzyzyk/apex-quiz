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

  // Domyślnie opis tematu jest wymagany
  textareaZakres.setAttribute("required", "required");

  // 2. Asynchroniczna wysyłka formularza (AJAX bez przeładowania)
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    const imie = document.getElementById("imie-dziecka").value.trim() || "Twojego dziecka";

    submitBtn.disabled = true;
    submitBtn.textContent = "⏳ Wysyłanie zgłoszenia...";
    statusBox.textContent = "";

    try {
      const formData = new FormData(form);
      const response = await fetch(form.action, {
        method: "POST",
        body: formData,
        headers: {
          Accept: "application/json",
        },
      });

      if (response.ok) {
        statusBox.style.color = "#56D364";
        statusBox.innerHTML = `✅ <strong>Super! Zgłoszenie dla ${imie} przyjęte!</strong><br>Sprawdź skrzynkę e-mail — wkrótce wyślemy link do gotowego quizu oraz karty powtórzeniowej PDF.`;
        form.reset();
      } else {
        throw new Error("Błąd odpowiedzi serwera");
      }
    } catch (error) {
      statusBox.style.color = "#f87171";
      statusBox.textContent = "❌ Ups! Wystąpił chwilowy problem z połączeniem. Spróbuj ponownie za chwilę.";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  });
});
