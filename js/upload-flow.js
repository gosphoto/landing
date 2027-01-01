(function () {
  "use strict";
  const TRACK_CONVERSIONS = true;
  const METRIKA_ID = 111303098;
  const UTM_STORAGE_KEY = "gosphoto_utm";
  const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "yclid"];
  try {
    const sp = new URLSearchParams(window.location.search);
    const captured = {};
    for (const k of UTM_KEYS) {
      const v = sp.get(k);
      if (v) captured[k] = v.slice(0, 200);
    }
    if (Object.keys(captured).length) {
      const raw = JSON.stringify(captured);
      try { sessionStorage.setItem(UTM_STORAGE_KEY, raw); } catch (_) {}
      try { localStorage.setItem(UTM_STORAGE_KEY, raw); } catch (_) {}
    }
    // First landing of this browser session: remember where the visitor came from.
    const ATTR_KEY = "gosphoto_attr";
    let attr = null;
    try { attr = JSON.parse(sessionStorage.getItem(ATTR_KEY) || "null"); } catch (_) {}
    if (!attr || !attr.landing_path) {
      attr = {
        landing_path: (window.location.pathname || "/").slice(0, 200),
        landing_referrer: (document.referrer || "").slice(0, 500),
      };
      try { sessionStorage.setItem(ATTR_KEY, JSON.stringify(attr)); } catch (_) {}
    }
  } catch (_) {}
const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/heic-sequence",
]);
const PROCESS_API = "/api/process/stream";
const VALIDATE_API = "/api/validate";
const DOC_TYPE_KEY = "gosphoto_doc_type";
const DOC_TYPES = new Set(["passport_rf", "zagran"]);
const CLOTHING_KEY = "gosphoto_clothing";
const CLOTHING_COLOR_KEY = "gosphoto_clothing_color";
const CLOTHING_OPTIONS = new Set([
  "business_suit",
  "shirt_blouse",
  "casual_neutral",
  "original",
]);
const CLOTHING_COLORS = new Set([
  "navy",
  "black",
  "gray",
  "white",
  "beige",
  "brown",
  "burgundy",
]);
const DEFAULT_CLOTHING = "business_suit";
const DEFAULT_CLOTHING_COLOR = "navy";

function getStoredDocType() {
  try {
    const v = sessionStorage.getItem(DOC_TYPE_KEY);
    return DOC_TYPES.has(v) ? v : null;
  } catch (_) {
    return null;
  }
}

function setStoredDocType(docType) {
  if (!DOC_TYPES.has(docType)) return;
  try {
    sessionStorage.setItem(DOC_TYPE_KEY, docType);
  } catch (_) {}
}

function getStoredClothing() {
  try {
    const c = sessionStorage.getItem(CLOTHING_KEY);
    return CLOTHING_OPTIONS.has(c) ? c : DEFAULT_CLOTHING;
  } catch (_) {
    return DEFAULT_CLOTHING;
  }
}

function getStoredClothingColor() {
  try {
    const c = sessionStorage.getItem(CLOTHING_COLOR_KEY);
    return CLOTHING_COLORS.has(c) ? c : DEFAULT_CLOTHING_COLOR;
  } catch (_) {
    return DEFAULT_CLOTHING_COLOR;
  }
}

function setStoredClothing(clothing, color) {
  try {
    if (CLOTHING_OPTIONS.has(clothing)) {
      sessionStorage.setItem(CLOTHING_KEY, clothing);
    }
    if (CLOTHING_COLORS.has(color)) {
      sessionStorage.setItem(CLOTHING_COLOR_KEY, color);
    }
  } catch (_) {}
}


const FIXED_DOC_TYPE = (function () {
  const fromBody = document.body && document.body.getAttribute("data-doc-type");
  const fromWindow = window.GOSPHOTO_DOC_TYPE;
  const raw = fromBody || fromWindow || "";
  const alias = raw === "passport" ? "passport_rf" : raw;
  return DOC_TYPES.has(alias) ? alias : null;
})();
if (FIXED_DOC_TYPE) setStoredDocType(FIXED_DOC_TYPE);


(function applyDocFromQuery() {
  try {
    const raw = new URLSearchParams(location.search).get("doc");
    if (!raw) return;
    const alias = raw === "passport" ? "passport_rf" : raw;
    if (DOC_TYPES.has(alias)) setStoredDocType(alias);
  } catch (_) {}
})();

const toggle = document.querySelector(".nav-toggle");
const nav = document.querySelector(".nav");
toggle?.addEventListener("click", () => {
  const open = nav.classList.toggle("is-open");
  toggle.setAttribute("aria-expanded", String(open));
});

const uploadBtn = document.getElementById("upload-btn");
const chooserDialog = document.getElementById("chooser-dialog");
const docTypeDialog = document.getElementById("doc-type-dialog");
const docTypeClose = document.getElementById("doc-type-close");
const docTypePassport = document.getElementById("doc-type-passport");
const docTypeZagran = document.getElementById("doc-type-zagran");
const cameraDialog = document.getElementById("camera-dialog");
const updateDialog = document.getElementById("update-dialog");
const tooCloseDialog = document.getElementById("too-close-dialog");
const tooCloseOk = document.getElementById("too-close-ok");
const resultDialog = document.getElementById("result-dialog");
const resultStatus = document.getElementById("result-status");
const resultStage = document.getElementById("result-stage");
const resultImage = document.getElementById("result-image");
const resultProgress = document.getElementById("result-progress");
const resultProgressBar = document.getElementById("result-progress-bar");
const resultProgressStep = document.getElementById("result-progress-step");
const resultProgressList = document.getElementById("result-progress-list");
const resultError = document.getElementById("result-error");
const resultClose = document.getElementById("result-close");
let resultPreviewUrl = null;
let pendingDocFile = null;
let pendingDocSource = "unknown";
let pendingTooCloseContinue = null;
let pendingProcessFile = null;
let pendingProcessSource = "unknown";
let pendingClothingFile = null;
let pendingClothingSource = "unknown";
let pendingClothingDocType = null;
let selectedClothing = getStoredClothing();
let selectedClothingColor = getStoredClothingColor();
let chooserReviewUrl = null;
let clothingDialog = null;
let clothingColorBlock = null;
let hairDialog = null;
let hairFixAccepted = false;
let hairCheckBusy = false;

function isMobileClient() {
  try {
    return window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
  } catch (_) {
    return false;
  }
}

function revokeResultPreview() {
  if (resultPreviewUrl) {
    URL.revokeObjectURL(resultPreviewUrl);
    resultPreviewUrl = null;
  }
}

function phaseFromPct(pct) {
  if (pct < 30) return 0;
  if (pct < 55) return 1;
  if (pct < 80) return 2;
  return 3;
}

function syncProgressList(activeIndex) {
  if (!resultProgressList) return;
  resultProgressList.querySelectorAll("li").forEach((li) => {
    const i = Number(li.getAttribute("data-step"));
    li.classList.toggle("is-done", i < activeIndex);
    li.classList.toggle("is-current", i === activeIndex);
  });
}

function applyServerProgress(text, pct) {
  const label = text || "Обрабатываем снимок…";
  const p = Math.max(1, Math.min(99, Number(pct) || 1));
  if (resultProgressStep) resultProgressStep.textContent = label;
  if (resultStatus) resultStatus.textContent = label;
  if (resultProgressBar) {
    resultProgressBar.style.width = `${p}%`;
    resultProgressBar.classList.add("is-waiting");
  }
  syncProgressList(phaseFromPct(p));
}

function startProgress() {
  stopProgress(false);
  if (resultStage) resultStage.classList.add("is-processing");
  if (resultProgress) {
    resultProgress.hidden = false;
    resultProgress.classList.add("is-active");
  }
  applyServerProgress("Проверяем лицо и качество снимка…", 5);
}

function stopProgress(success) {
  if (resultProgressBar) {
    resultProgressBar.classList.remove("is-waiting");
    if (success) resultProgressBar.style.width = "100%";
  }
  if (resultStage) resultStage.classList.remove("is-processing");
  if (resultProgress) {
    resultProgress.hidden = true;
    resultProgress.classList.remove("is-active");
  }
}

async function readProcessSse(response) {
  if (!response.body || !response.body.getReader) {
    throw new Error("Браузер не поддерживает поток ответа.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalEvent = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const lines = raw.split("\n");
      let eventName = "message";
      const dataLines = [];
      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (!dataLines.length) continue;
      let data = {};
      try {
        data = JSON.parse(dataLines.join("\n"));
      } catch (_) {
        continue;
      }
      if (eventName === "progress") {
        applyServerProgress(data.text, data.pct);
      } else if (eventName === "done" || eventName === "error") {
        finalEvent = { event: eventName, data };
      }
    }
  }
  return finalEvent;
}
const chooserClose = document.getElementById("chooser-close");
const cameraClose = document.getElementById("camera-close");
const cameraBack = document.getElementById("camera-back");
const cameraShutter = document.getElementById("camera-shutter");
const cameraVideo = document.getElementById("camera-video");
const cameraCanvas = document.getElementById("camera-canvas");
const cameraError = document.getElementById("camera-error");
const slotChoose = document.getElementById("slot-choose");
const slotCamera = document.getElementById("slot-camera");
const inputChoose = document.getElementById("input-choose");
const previewChoose = document.getElementById("preview-choose");
const previewCamera = document.getElementById("preview-camera");
const chooserError = document.getElementById("chooser-error");
const chooserConsent = document.getElementById("chooser-consent");
const chooserConsentBox = document.querySelector(".chooser-consent");
const chooserSlots = document.querySelector("#chooser-dialog .chooser-slots");
const chooserLead = document.querySelector("#chooser-dialog .chooser-lead");
const chooserTitle = document.getElementById("chooser-dialog-title");
const chooserReview = document.getElementById("chooser-review");
const chooserReviewImage = document.getElementById("chooser-review-image");
const chooserProcess = document.getElementById("chooser-process");
const chooserReviewChange = document.getElementById("chooser-review-change");

function clearConsentError() {
  setError(chooserError, "");
  chooserConsentBox?.classList.remove("is-error");
}

function requireConsent() {
  if (chooserConsent && !chooserConsent.checked) {
    setError(chooserError, "Необходимо согласие на обработку персональных данных.");
    chooserConsentBox?.classList.add("is-error");
    chooserConsentBox?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    chooserConsent.focus({ preventScroll: true });
    reachGoal("photo_consent_missing");
    return false;
  }
  clearConsentError();
  return true;
}
const endpoint = "https://formspree.io/f/mvkpprkk";
const SEND_FORMSPREE = false; // временно отключено
let cameraStream = null;

function showDialog(el) {
  if (typeof el.showModal === "function") {
    el.showModal();
  } else {
    el.setAttribute("open", "");
  }
}

function closeDialog(el) {
  if (typeof el.close === "function") {
    el.close();
  } else {
    el.removeAttribute("open");
  }
}

function reachGoal(name, params, done) {
  if (!TRACK_CONVERSIONS || !name) {
    if (typeof done === "function") done();
    return;
  }
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (typeof done === "function") done();
  };
  // Fallback: даже если callback Metrika не вызовется — не зависаем.
  const timer =
    typeof done === "function" ? window.setTimeout(finish, 400) : null;
  try {
    if (typeof ym === "function") {
      if (typeof done === "function") {
        ym(METRIKA_ID, "reachGoal", name, params || {}, finish);
      } else if (params) {
        ym(METRIKA_ID, "reachGoal", name, params);
      } else {
        ym(METRIKA_ID, "reachGoal", name);
      }
      return;
    }
  } catch (_) {}
  if (timer) window.clearTimeout(timer);
  finish();
}

function trackFormspreeClick() {
  if (!SEND_FORMSPREE || !TRACK_CONVERSIONS) return;
  const clickData = new FormData();
  const params = new URLSearchParams(location.search);
  clickData.append("_subject", "Госфото: клик «Загрузить селфи»");
  clickData.append("event", "photo_upload_click");
  clickData.append("page_url", location.href);
  clickData.append("referrer", document.referrer || "direct");
  for (const [key, value] of params) {
    if (key.startsWith("utm_")) clickData.append(key, value);
  }
  fetch(endpoint, {
    method: "POST",
    body: clickData,
    headers: { Accept: "application/json" },
  }).catch(() => {});
}

// Делегированный трекинг всех data-metrika-goal (кнопки и ссылки).
document.addEventListener(
  "click",
  (event) => {
    const target = event.target.closest("[data-metrika-goal]");
    if (!target) return;
    const goal = target.getAttribute("data-metrika-goal");
    const param = target.getAttribute("data-metrika-param");
    reachGoal(goal, param ? { item: param } : undefined);
  },
  true
);

function setError(el, message) {
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = message;
}

function setPreview(previewEl, slotEl, file) {
  if (!previewEl || !slotEl || !file) return;
  const url = URL.createObjectURL(file);
  previewEl.style.backgroundImage = `url("${url}")`;
  previewEl.hidden = false;
  slotEl.classList.add("has-preview");
}

function revokeChooserReview() {
  if (chooserReviewUrl) {
    URL.revokeObjectURL(chooserReviewUrl);
    chooserReviewUrl = null;
  }
}

function clearChooserReview() {
  pendingProcessFile = null;
  pendingProcessSource = "unknown";
  hairFixAccepted = false;
  revokeChooserReview();
  if (chooserReviewImage) {
    chooserReviewImage.removeAttribute("src");
    chooserReviewImage.alt = "Выбранное фото";
  }
  if (chooserSlots) chooserSlots.hidden = false;
  if (chooserConsentBox) chooserConsentBox.hidden = false;
  if (chooserLead) {
    chooserLead.hidden = false;
    chooserLead.textContent =
      "Выберите снимок из галереи или сделайте новое селфи.";
  }
  if (chooserReview) chooserReview.hidden = true;
  if (chooserTitle) chooserTitle.textContent = "Добавьте фото";
  [previewChoose, previewCamera].forEach((el) => {
    if (!el) return;
    el.hidden = true;
    el.style.backgroundImage = "";
  });
  slotChoose?.classList.remove("has-preview");
  slotCamera?.classList.remove("has-preview");
}

function showChooserReview(file, source) {
  pendingProcessFile = file;
  pendingProcessSource = source || "unknown";
  hairFixAccepted = false;
  revokeChooserReview();
  chooserReviewUrl = URL.createObjectURL(file);
  if (chooserReviewImage) {
    chooserReviewImage.src = chooserReviewUrl;
    chooserReviewImage.alt = "Выбранное фото";
  }
  if (chooserSlots) chooserSlots.hidden = true;
  if (chooserConsentBox) chooserConsentBox.hidden = true;
  if (chooserLead) chooserLead.hidden = true;
  if (chooserReview) chooserReview.hidden = false;
  if (chooserTitle) chooserTitle.textContent = "Проверьте фото";
  stopCamera();
  closeDialog(cameraDialog);
  showDialog(chooserDialog);
}

function validateImage(file) {
  if (!file) return "Файл не выбран.";
  const typeOk =
    ALLOWED_TYPES.has(file.type) ||
    /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "");
  if (!typeOk) return "Нужен файл JPG, PNG, WebP или HEIC.";
  if (file.size > MAX_BYTES) return "Файл больше 20 МБ.";
  return null;
}

function warnTooCloseBeforeCamera(continueFn) {
  if (!isMobileClient() || !tooCloseDialog) {
    continueFn();
    return;
  }
  reachGoal("too_close_warn_shown", { mobile: 1, source: "camera" });
  pendingTooCloseContinue = continueFn;
  closeDialog(chooserDialog);
  showDialog(tooCloseDialog);
}

function finishWithFile(file, { goal, source, previewEl, slotEl, errorEl }) {
  if (!requireConsent()) return;
  const error = validateImage(file);
  if (error) {
    setError(errorEl, error);
    const reason =
      !file
        ? "empty"
        : file.size > MAX_BYTES
          ? "too_large"
          : "bad_type";
    reachGoal("photo_file_reject", { reason, source: source || "unknown" });
    return;
  }
  setError(errorEl, "");
  if (goal) reachGoal(goal);
  showChooserReview(file, source || "unknown");
}

tooCloseOk?.addEventListener("click", () => {
  reachGoal("too_close_warn_ok", { mobile: 1 });
  const fn = pendingTooCloseContinue;
  pendingTooCloseContinue = null;
  closeDialog(tooCloseDialog);
  if (fn) fn();
});

function ensureClothingDialog() {
  clothingDialog = document.getElementById("clothing-dialog");
  if (clothingDialog) {
    clothingColorBlock = document.getElementById("clothing-color-block");
    return clothingDialog;
  }
  const dlg = document.createElement("dialog");
  dlg.id = "clothing-dialog";
  dlg.className = "chooser-dialog";
  dlg.setAttribute("aria-labelledby", "clothing-dialog-title");
  dlg.innerHTML = `
      <div class="chooser-dialog-inner clothing-dialog-inner">
        <div class="chooser-head">
          <h2 id="clothing-dialog-title">Одежда</h2>
          <button class="chooser-close" type="button" id="clothing-close" aria-label="Закрыть">×</button>
        </div>
        <p class="chooser-lead">Выберите вариант до обработки — он попадёт в промпт.</p>
        <div class="clothing-grid" role="radiogroup" aria-label="Вариант одежды">
          <button class="clothing-card is-selected" type="button" data-clothing="business_suit" aria-pressed="true">
            <img class="clothing-visual" src="/assets/clothing-business-suit.jpg" alt="" /><strong>Деловой костюм</strong><small>Строго и универсально</small>
          </button>
          <button class="clothing-card" type="button" data-clothing="shirt_blouse" aria-pressed="false">
            <img class="clothing-visual" src="/assets/clothing-shirt-blouse.jpg" alt="" /><strong>Рубашка или блузка</strong><small>Светлый аккуратный образ</small>
          </button>
          <button class="clothing-card" type="button" data-clothing="casual_neutral" aria-pressed="false">
            <img class="clothing-visual" src="/assets/clothing-casual-neutral.jpg" alt="" /><strong>Нейтральная одежда</strong><small>Спокойный smart-casual</small>
          </button>
          <button class="clothing-card" type="button" data-clothing="original" aria-pressed="false">
            <img class="clothing-visual" src="/assets/clothing-original-clothing.jpg" alt="" /><strong>Оставить исходную</strong><small>Без изменения одежды</small>
          </button>
        </div>
        <div id="clothing-color-block">
          <h3 class="clothing-color-heading">Цвет</h3>
          <div class="clothing-colors" role="radiogroup" aria-label="Цвет одежды">
            <button class="clothing-color is-selected" type="button" data-color="navy" aria-pressed="true"><span style="--swatch:#1f365c"></span>Тёмно-синий</button>
            <button class="clothing-color" type="button" data-color="black" aria-pressed="false"><span style="--swatch:#171717"></span>Чёрный</button>
            <button class="clothing-color" type="button" data-color="gray" aria-pressed="false"><span style="--swatch:#858585"></span>Серый</button>
            <button class="clothing-color" type="button" data-color="white" aria-pressed="false"><span style="--swatch:#fff"></span>Белый</button>
            <button class="clothing-color" type="button" data-color="beige" aria-pressed="false"><span style="--swatch:#d9c19f"></span>Бежевый</button>
            <button class="clothing-color" type="button" data-color="brown" aria-pressed="false"><span style="--swatch:#654633"></span>Коричневый</button>
            <button class="clothing-color" type="button" data-color="burgundy" aria-pressed="false"><span style="--swatch:#7b2638"></span>Бордовый</button>
          </div>
        </div>
        <div class="clothing-dialog-actions">
          <button class="btn btn-primary" type="button" id="clothing-continue">Обработать</button>
        </div>
      </div>`;
  document.body.appendChild(dlg);
  clothingDialog = dlg;
  clothingColorBlock = document.getElementById("clothing-color-block");

  const syncSelected = (buttons, value, attr) => {
    buttons.forEach((btn) => {
      const on = btn.getAttribute(attr) === value;
      btn.classList.toggle("is-selected", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  };
  const syncColorVisibility = () => {
    const hide = selectedClothing === "original";
    if (clothingColorBlock) clothingColorBlock.hidden = hide;
  };
  const clothingButtons = dlg.querySelectorAll("[data-clothing]");
  const colorButtons = dlg.querySelectorAll("[data-color]");
  syncSelected(clothingButtons, selectedClothing, "data-clothing");
  syncSelected(colorButtons, selectedClothingColor, "data-color");
  syncColorVisibility();

  clothingButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedClothing = btn.getAttribute("data-clothing") || DEFAULT_CLOTHING;
      syncSelected(clothingButtons, selectedClothing, "data-clothing");
      syncColorVisibility();
      setStoredClothing(selectedClothing, selectedClothingColor);
      reachGoal("clothing_select", { item: selectedClothing });
    });
  });
  colorButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedClothingColor = btn.getAttribute("data-color") || DEFAULT_CLOTHING_COLOR;
      syncSelected(colorButtons, selectedClothingColor, "data-color");
      setStoredClothing(selectedClothing, selectedClothingColor);
      reachGoal("clothing_color_select", { item: selectedClothingColor });
    });
  });

  document.getElementById("clothing-close")?.addEventListener("click", () => {
    pendingClothingFile = null;
    closeDialog(clothingDialog);
  });
  document.getElementById("clothing-continue")?.addEventListener("click", () => {
    confirmClothingAndProcess();
  });
  clothingDialog.addEventListener("click", (event) => {
    if (event.target === clothingDialog) {
      pendingClothingFile = null;
      closeDialog(clothingDialog);
    }
  });
  return clothingDialog;
}

function openClothingThenProcess(file, source, docType) {
  ensureClothingDialog();
  pendingClothingFile = file;
  pendingClothingSource = source || "unknown";
  pendingClothingDocType = docType;
  closeDialog(chooserDialog);
  closeDialog(cameraDialog);
  closeDialog(docTypeDialog);
  showDialog(clothingDialog);
}

function confirmClothingAndProcess() {
  const file = pendingClothingFile;
  const source = pendingClothingSource;
  const docType = pendingClothingDocType;
  pendingClothingFile = null;
  pendingClothingSource = "unknown";
  pendingClothingDocType = null;
  setStoredClothing(selectedClothing, selectedClothingColor);
  closeDialog(clothingDialog);
  if (file) processPhoto(file, source, docType);
}

function ensureDocTypeThenProcess(file, source) {
  // Only skip the chooser on fixed landing pages (data-doc-type / GOSPHOTO_DOC_TYPE).
  // Do not reuse sessionStorage from a previous photo — the next one may be another doc.
  if (FIXED_DOC_TYPE) {
    openClothingThenProcess(file, source, FIXED_DOC_TYPE);
    return;
  }
  pendingDocFile = file;
  pendingDocSource = source || "unknown";
  closeDialog(chooserDialog);
  closeDialog(cameraDialog);
  showDialog(docTypeDialog);
}

function pickDocType(docType) {
  setStoredDocType(docType);
  closeDialog(docTypeDialog);
  const file = pendingDocFile;
  const source = pendingDocSource;
  pendingDocFile = null;
  pendingDocSource = "unknown";
  if (file) openClothingThenProcess(file, source, docType);
}

function failReasonFromProcess(err, res, data) {
  if (err && err.name === "TypeError") return "network";
  if (res && res.status >= 500) return "server_" + res.status;
  if (res && res.status === 413) return "too_large";
  if (res && res.status === 415) return "bad_type";
  if (res && res.status === 422) return "validation";
  if (data && data.ok === false) {
    const code =
      data.code ||
      (data.detail && data.detail.code) ||
      data.gate ||
      "";
    if (code) return String(code).slice(0, 64);
    return "gate_reject";
  }
  if (res && res.status === 400) return "bad_request";
  if (res && !res.ok) return "http_" + res.status;
  return "unknown";
}

async function processPhoto(file, source, docType) {
  const resolvedType = DOC_TYPES.has(docType)
    ? docType
    : getStoredDocType() || "passport_rf";
  stopCamera();
  closeDialog(cameraDialog);
  closeDialog(chooserDialog);
  closeDialog(docTypeDialog);
  const allowHairFix = hairFixAccepted;
  clearChooserReview();
  setError(resultError, "");

  revokeResultPreview();
  resultPreviewUrl = URL.createObjectURL(file);
  if (resultImage) {
    resultImage.src = resultPreviewUrl;
    resultImage.alt = "Загруженное фото";
    resultImage.classList.remove("is-passport");
  }
  if (resultStage) resultStage.hidden = false;
  startProgress();
  showDialog(resultDialog);
  const clothing = CLOTHING_OPTIONS.has(selectedClothing)
    ? selectedClothing
    : DEFAULT_CLOTHING;
  const clothingColor = CLOTHING_COLORS.has(selectedClothingColor)
    ? selectedClothingColor
    : DEFAULT_CLOTHING_COLOR;
  reachGoal("photo_process_start", {
    source: source || "unknown",
    doc_type: resolvedType,
    clothing,
    clothing_color: clothingColor,
  });

  const body = new FormData();
  body.append("file", file, file.name || "selfie.jpg");
  body.append("doc_type", resolvedType);
  body.append("clothing", clothing);
  body.append("clothing_color", clothingColor);
  if (allowHairFix) body.append("hair_fix", "1");
  console.info("[hair-check] process hair_fix=%s", allowHairFix ? "1" : "0");
  try {
    const utmRaw =
      sessionStorage.getItem(UTM_STORAGE_KEY) ||
      localStorage.getItem(UTM_STORAGE_KEY);
    if (utmRaw) body.append("utm", utmRaw);
  } catch (_) {}
  try {
    const attr = JSON.parse(sessionStorage.getItem("gosphoto_attr") || "null") || {};
    const ymMatch = document.cookie.match(/(?:^|;\s*)_ym_uid=([^;]+)/);
    if (ymMatch) attr.ym_uid = decodeURIComponent(ymMatch[1]).slice(0, 64);
    if (Object.keys(attr).length) body.append("attribution", JSON.stringify(attr));
  } catch (_) {}
  let res = null;
  let data = {};
  try {
    res = await fetch(PROCESS_API, {
      method: "POST",
      body,
      headers: { Accept: "text/event-stream" },
    });
    if (!res.ok) {
      data = await res.json().catch(() => ({}));
      const msg =
        (data.detail && (data.detail.message || data.detail)) ||
        "Ошибка сервера. Попробуйте другое фото.";
      const err = new Error(
        typeof msg === "string" ? msg : JSON.stringify(msg)
      );
      err._reason = failReasonFromProcess(err, res, data);
      throw err;
    }
    const finalEvent = await readProcessSse(res);
    if (!finalEvent) {
      const err = new Error("Сервер закрыл поток без результата.");
      err._reason = "no_sse_final";
      throw err;
    }
    data = finalEvent.data || {};
    if (finalEvent.event === "error" || !data.ok) {
      const err = new Error(data.message || "Фото не прошло проверку.");
      err._reason = failReasonFromProcess(err, res, data);
      throw err;
    }
    if (!data.result_id) {
      const err = new Error("Сервер не вернул ссылку на результат.");
      err._reason = "no_result_id";
      throw err;
    }
    stopProgress(true);
    const resultId = data.result_id;
    if (window.GosphotoResume) GosphotoResume.setLast(resultId);
    const t = Date.now();
    const doneType =
      (data.doc_type && DOC_TYPES.has(data.doc_type)
        ? data.doc_type
        : null) || resolvedType;
    const processGoal =
      doneType === "zagran" ? "process_zagran" : "process_passport_rf";
    // Ждём отправку цели: иначе location.assign часто убивает hit.
    reachGoal(
      "photo_processed",
      {
        result_id: resultId,
        source: source || "unknown",
        doc_type: doneType,
        compliance: data.compliance?.pass ? "pass" : "soft",
        print_sheet: data.print_sheet ? "yes" : "no",
      },
      () => {
        reachGoal(processGoal, { result_id: resultId }, () =>
          location.assign(`/result/${resultId}?t=${t}`)
        );
      }
    );
  } catch (err) {
    stopProgress(false);
    if (resultStatus) resultStatus.textContent = "Не удалось обработать";
    setError(
      resultError,
      (err && err.message) || "Попробуйте другое фото или позже."
    );
    reachGoal("photo_process_fail", {
      reason: (err && err._reason) || failReasonFromProcess(err, res, data),
      source: source || "unknown",
      http: res ? String(res.status) : "0",
    });
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  if (cameraVideo) cameraVideo.srcObject = null;
}

async function openFrontCamera() {
  setError(cameraError, "");
  if (!navigator.mediaDevices?.getUserMedia) {
    setError(cameraError, "Камера недоступна в этом браузере.");
    showDialog(cameraDialog);
    reachGoal("camera_denied", { reason: "unsupported" });
    return;
  }
  closeDialog(chooserDialog);
  showDialog(cameraDialog);
  cameraShutter.disabled = true;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "user" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    cameraVideo.srcObject = cameraStream;
    await cameraVideo.play();
    cameraShutter.disabled = false;
  } catch (err) {
    cameraShutter.disabled = true;
    const denied =
      err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    setError(
      cameraError,
      denied
        ? "Разрешите доступ к камере в браузере."
        : "Не удалось открыть фронтальную камеру."
    );
    reachGoal("camera_denied", {
      reason: denied ? "permission" : (err && err.name) || "error",
    });
  }
}

function captureSelfie() {
  if (!cameraVideo?.videoWidth) {
    setError(cameraError, "Камера ещё не готова.");
    return;
  }
  const width = cameraVideo.videoWidth;
  const height = cameraVideo.videoHeight;
  cameraCanvas.width = width;
  cameraCanvas.height = height;
  const ctx = cameraCanvas.getContext("2d");
  ctx.translate(width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(cameraVideo, 0, 0, width, height);
  cameraCanvas.toBlob(
    (blob) => {
      if (!blob) {
        setError(cameraError, "Не удалось сделать снимок.");
        return;
      }
      const file = new File([blob], "selfie.jpg", { type: "image/jpeg" });
      finishWithFile(file, {
        goal: null,
        source: "camera",
        previewEl: previewCamera,
        slotEl: slotCamera,
        errorEl: cameraError,
      });
    },
    "image/jpeg",
    0.92
  );
}

function leaveCamera() {
  stopCamera();
  closeDialog(cameraDialog);
  showDialog(chooserDialog);
}

chooserConsent?.addEventListener("change", () => {
  if (chooserConsent.checked) clearConsentError();
});

function openUploadChooser() {
  trackFormspreeClick();
  clearConsentError();
  if (pendingProcessFile) {
    showChooserReview(pendingProcessFile, pendingProcessSource);
    return;
  }
  showDialog(chooserDialog);
}
function hairNeedsChoice(data) {
  if (!data) return false;
  if (data.reason === "bangs_on_brows") return true;
  const bangs = data.metrics && data.metrics.bangs;
  return !!(bangs && (bangs.bangs_on_brows || bangs.hair_on_cheek));
}

function pitchNeedsChoice(data) {
  const pose = data && data.metrics && data.metrics.ofiq_pose;
  const pitch = pose && pose.pitch_deg;
  return typeof pitch === "number" && Math.abs(pitch) > 5;
}

function warningCopy(hair, pitch) {
  if (hair && pitch) {
    return {
      title: "Проверьте фото",
      text:
        "Волосы закрывают часть лица. Голова наклонена. Госуслуги могут отклонить.",
    };
  }
  if (pitch) {
    return {
      title: "Голова наклонена",
      text: "Голова наклонена. Госуслуги могут отклонить.",
    };
  }
  return {
    title: "Волосы закрывают лицо",
    text: "Волосы закрывают часть лица. Госуслуги могут отклонить.",
  };
}

function ensureHairDialog() {
  hairDialog = document.getElementById("hair-dialog");
  if (hairDialog) return hairDialog;
  const dlg = document.createElement("dialog");
  dlg.id = "hair-dialog";
  dlg.className = "notice-dialog";
  dlg.setAttribute("aria-labelledby", "hair-dialog-title");
  dlg.innerHTML = `
      <div class="notice-dialog-inner">
        <h2 id="hair-dialog-title">Волосы закрывают лицо</h2>
        <p id="hair-dialog-text">Волосы закрывают часть лица. Госуслуги могут отклонить.</p>
        <div class="hair-dialog-actions">
          <button class="btn btn-dark" type="button" id="hair-retake">Я пересниму или выберу другое фото</button>
          <button class="btn btn-primary" type="button" id="hair-fix">Выправить с помощью ИИ</button>
        </div>
      </div>`;
  document.body.appendChild(dlg);
  hairDialog = dlg;
  document.getElementById("hair-retake")?.addEventListener("click", () => {
    hairFixAccepted = false;
    closeDialog(hairDialog);
    clearChooserReview();
    setError(chooserError, "");
    showDialog(chooserDialog);
    console.info("[hair-check] choice=retake");
    console.info("[pose-check] choice=retake");
    reachGoal("hair_warn_retake");
  });
  document.getElementById("hair-fix")?.addEventListener("click", () => {
    const file = pendingProcessFile;
    const source = pendingProcessSource;
    closeDialog(hairDialog);
    console.info("[hair-check] choice=ai_fix", { source: source || "unknown" });
    console.info("[pose-check] choice=ai_fix", { source: source || "unknown" });
    reachGoal("hair_warn_ai_fix", { source: source || "unknown" });
    if (file) ensureDocTypeThenProcess(file, source);
  });
  return hairDialog;
}

function showHairWarning(hair, pitch) {
  ensureHairDialog();
  const copy = warningCopy(!!hair, !!pitch);
  const titleEl = document.getElementById("hair-dialog-title");
  const textEl = document.getElementById("hair-dialog-text");
  if (titleEl) titleEl.textContent = copy.title;
  if (textEl) textEl.textContent = copy.text;
  hairFixAccepted = !!hair;
  closeDialog(chooserDialog);
  closeDialog(cameraDialog);
  showDialog(hairDialog);
  reachGoal("hair_warn_shown");
}

async function confirmPhotoThenContinue() {
  if (!requireConsent()) return;
  if (!pendingProcessFile) {
    setError(chooserError, "Сначала выберите или сделайте фото.");
    return;
  }
  if (hairCheckBusy) return;
  hairCheckBusy = true;
  const processLabel = chooserProcess ? chooserProcess.textContent : "";
  if (chooserProcess) {
    chooserProcess.disabled = true;
    chooserProcess.textContent = "Проверяем…";
  }
  setError(chooserError, "");
  reachGoal("photo_process_confirm", {
    source: pendingProcessSource || "unknown",
  });
  const file = pendingProcessFile;
  const source = pendingProcessSource;
  try {
    const body = new FormData();
    body.append("file", file, file.name || "selfie.jpg");
    const res = await fetch(VALIDATE_API, { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    const bangs = data.metrics && data.metrics.bangs;
    const pose = data.metrics && data.metrics.ofiq_pose;
    const hairChoice = hairNeedsChoice(data);
    const pitchChoice = pitchNeedsChoice(data);
    console.info("[hair-check]", {
      ok: data.ok,
      reason: data.reason || null,
      bangs_on_brows: !!(bangs && bangs.bangs_on_brows),
      hair_on_cheek: !!(bangs && bangs.hair_on_cheek),
      needs_choice: hairChoice,
      source: source || "unknown",
    });
    console.info("[pose-check]", {
      ok: data.ok,
      pitch_deg: pose && typeof pose.pitch_deg === "number" ? pose.pitch_deg : null,
      yaw_deg: pose && typeof pose.yaw_deg === "number" ? pose.yaw_deg : null,
      needs_choice: pitchChoice,
      source: source || "unknown",
    });
    if (!res.ok) {
      const msg =
        (data.detail && (data.detail.message || data.detail)) ||
        "Не удалось проверить фото. Попробуйте ещё раз.";
      setError(chooserError, typeof msg === "string" ? msg : "Не удалось проверить фото.");
      return;
    }
    if (hairChoice || (data.ok !== false && pitchChoice)) {
      showHairWarning(hairChoice, pitchChoice);
      return;
    }
    if (data.ok === false) {
      setError(chooserError, data.message || "Фото не прошло проверку.");
      reachGoal("photo_file_reject", {
        reason: String(data.reason || "gate_reject").slice(0, 64),
        source: source || "unknown",
      });
      return;
    }
    ensureDocTypeThenProcess(file, source);
  } catch (_) {
    setError(chooserError, "Не удалось проверить фото. Проверьте сеть и попробуйте ещё раз.");
  } finally {
    hairCheckBusy = false;
    if (chooserProcess) {
      chooserProcess.disabled = false;
      chooserProcess.textContent = processLabel || "Обработать";
    }
  }
}

chooserProcess?.addEventListener("click", () => {
  confirmPhotoThenContinue();
});
chooserReviewChange?.addEventListener("click", () => {
  clearChooserReview();
  setError(chooserError, "");
});
uploadBtn?.addEventListener("click", openUploadChooser);
document.querySelectorAll("[data-upload-open]").forEach((el) => {
  el.addEventListener("click", (event) => {
    event.preventDefault();
    openUploadChooser();
  });
});

resultClose?.addEventListener("click", () => {
  stopProgress(false);
  closeDialog(resultDialog);
});
resultDialog?.addEventListener("click", (event) => {
  if (event.target === resultDialog) {
    reachGoal("click_result_close", { item: "backdrop" });
    stopProgress(false);
    closeDialog(resultDialog);
  }
});
resultDialog?.addEventListener("close", () => {
  stopProgress(false);
});

chooserClose?.addEventListener("click", () => {
  clearChooserReview();
  closeDialog(chooserDialog);
});
chooserDialog?.addEventListener("close", () => {
  // Keep pending file if we closed chooser to open doc-type / clothing picker.
  if (pendingDocFile || pendingClothingFile) return;
  if (docTypeDialog && (docTypeDialog.open || docTypeDialog.hasAttribute("open"))) {
    return;
  }
  if (clothingDialog && (clothingDialog.open || clothingDialog.hasAttribute("open"))) {
    return;
  }
});
docTypeClose?.addEventListener("click", () => {
  pendingDocFile = null;
  closeDialog(docTypeDialog);
});
docTypePassport?.addEventListener("click", () => pickDocType("passport_rf"));
docTypeZagran?.addEventListener("click", () => pickDocType("zagran"));
cameraClose?.addEventListener("click", () => {
  stopCamera();
  closeDialog(cameraDialog);
});
cameraBack?.addEventListener("click", leaveCamera);
cameraShutter?.addEventListener("click", captureSelfie);

document.querySelectorAll(".doc-card[data-metrika-param]").forEach((card) => {
  card.addEventListener("click", () => {
    const param = card.getAttribute("data-metrika-param");
    if (DOC_TYPES.has(param)) setStoredDocType(param);
  });
});

chooserDialog?.addEventListener("click", (event) => {
  if (event.target === chooserDialog) {
    reachGoal("click_chooser_close", { item: "backdrop" });
    clearChooserReview();
    closeDialog(chooserDialog);
  }
});
docTypeDialog?.addEventListener("click", (event) => {
  if (event.target === docTypeDialog) {
    reachGoal("click_doc_type_close", { item: "backdrop" });
    pendingDocFile = null;
    closeDialog(docTypeDialog);
  }
});
cameraDialog?.addEventListener("click", (event) => {
  if (event.target === cameraDialog) {
    reachGoal("click_camera_close", { item: "backdrop" });
    stopCamera();
    closeDialog(cameraDialog);
  }
});
cameraDialog?.addEventListener("close", stopCamera);

slotChoose?.addEventListener("click", () => {
  if (!requireConsent()) return;
  inputChoose?.click();
});
slotCamera?.addEventListener("click", () => {
  if (!requireConsent()) return;
  warnTooCloseBeforeCamera(() => openFrontCamera());
});

inputChoose?.addEventListener("change", () => {
  const file = inputChoose.files?.[0];
  inputChoose.value = "";
  finishWithFile(file, {
    goal: "photo_choose",
    source: "gallery",
    previewEl: previewChoose,
    slotEl: slotChoose,
    errorEl: chooserError,
  });
});

(function mountResumeBanner() {
  const resume = window.GosphotoResume;
  const banner = document.getElementById("resume-banner");
  const textEl = document.getElementById("resume-banner-text");
  const linkEl = document.getElementById("resume-banner-link");
  const dismissEl = document.getElementById("resume-banner-dismiss");
  if (!resume || !banner || !textEl || !linkEl) return;

  function hide() {
    banner.hidden = true;
  }

  function showUnpaid(id) {
    if (resume.isBannerDismissed(id)) {
      hide();
      return;
    }
    textEl.textContent =
      "У вас есть незаконченное фото — можно вернуться к нему.";
    linkEl.href = "/result/" + id;
    linkEl.textContent = "Вернуться к фото";
    banner.hidden = false;
  }

  dismissEl?.addEventListener("click", () => {
    const href = (linkEl.getAttribute("href") || "").replace(
      /^\/result\//,
      ""
    );
    if (resume.valid(href)) resume.dismissBanner(href);
    hide();
  });

  const probeId = resume.getProbeId();
  if (!probeId) return;

  fetch("/api/result/" + probeId + "/payment-status")
    .then((res) => {
      if (res.status === 404) {
        resume.clearSeenPaid(probeId);
        hide();
        return null;
      }
      if (!res.ok) return null;
      return res.json();
    })
    .then((data) => {
      if (!data || !data.ok || !data.result_id) return;
      if (data.paid) {
        location.assign("/result/" + data.result_id + "?paid=1");
        return;
      }
      showUnpaid(data.result_id);
    })
    .catch(hide);
})();
})();
