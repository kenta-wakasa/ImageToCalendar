"use strict";

/* =========================================================
 * Snap2Cal Web — 写真から予定を読み取り Google カレンダーへ
 * OCR は Tesseract.js (WASM) によりすべてブラウザ内で実行。
 * 画像・テキストが外部サーバーに送信されることはない。
 * ========================================================= */

// ---------- DOM ----------
const video = document.getElementById("video");
const shutterBtn = document.getElementById("shutter-btn");
const pickBtn = document.getElementById("pick-btn");
const fileInput = document.getElementById("file-input");
const cameraFallback = document.getElementById("camera-fallback");
const processing = document.getElementById("processing");
const processingText = document.getElementById("processing-text");
const sheetBackdrop = document.getElementById("sheet-backdrop");
const retakeBtn = document.getElementById("retake-btn");
const previewImg = document.getElementById("preview-img");
const fTitle = document.getElementById("f-title");
const fAllday = document.getElementById("f-allday");
const fStart = document.getElementById("f-start");
const fStartDate = document.getElementById("f-start-date");
const fEnd = document.getElementById("f-end");
const endField = document.getElementById("end-field");
const fLocation = document.getElementById("f-location");
const fDetails = document.getElementById("f-details");
const addBtn = document.getElementById("add-btn");
const toast = document.getElementById("toast");
const canvas = document.getElementById("capture-canvas");

// ---------- カメラ ----------

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showCameraFallback("この環境ではカメラを利用できません。\n下のボタンから画像を選択してください。");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1920 } },
      audio: false,
    });
    video.srcObject = stream;
    shutterBtn.disabled = false;
    cameraFallback.classList.add("hidden");
  } catch (err) {
    const denied = err && (err.name === "NotAllowedError" || err.name === "SecurityError");
    showCameraFallback(
      denied
        ? "カメラへのアクセスが許可されていません。\nブラウザの設定で許可するか、下のボタンから画像を選択してください。"
        : "カメラを起動できませんでした。\n下のボタンから画像を選択してください。"
    );
  }
}

function showCameraFallback(message) {
  document.getElementById("camera-fallback-text").innerText = message;
  cameraFallback.classList.remove("hidden");
  shutterBtn.disabled = true;
}

function captureFrame() {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
}

// ---------- OCR (Tesseract.js / ブラウザ内 WASM) ----------

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await Tesseract.createWorker("jpn", 1);
      await worker.setParameters({
        tessedit_pageseg_mode: "3",     // ページ全体の自動レイアウト解析
        preserve_interword_spaces: "1",
        user_defined_dpi: "300",
      });
      return worker;
    })();
  }
  return workerPromise;
}

// 認識前の画像前処理:
// 拡大 → グレースケール → 白抜き文字の自動反転 → 適応二値化。
// スマホで撮ったポスター(色背景・照明ムラ・白抜き文字)への耐性を上げる。
const OCR_MIN_SIDE = 1600;
const OCR_MAX_PIXELS = 6000000;

// 画像を読み込み、拡大 + グレースケール化した画素配列を返す
async function loadGrayscale(source) {
  const bitmap = await createImageBitmap(source);
  let scale = Math.max(1, OCR_MIN_SIDE / Math.min(bitmap.width, bitmap.height));
  if (bitmap.width * bitmap.height * scale * scale > OCR_MAX_PIXELS) {
    scale = Math.sqrt(OCR_MAX_PIXELS / (bitmap.width * bitmap.height));
  }
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    const g = (px[i * 4] * 77 + px[i * 4 + 1] * 151 + px[i * 4 + 2] * 28) >> 8;
    gray[i] = g;
    sum += g;
  }
  return { w, h, gray, mean: sum / gray.length };
}

// 積分画像を使った適応二値化(照明ムラ・グラデーション背景に強い)。
// invert=true なら明るい文字(白抜き)を黒文字として取り出す。
function binarize({ w, h, gray }, invert) {
  const n = w * h;
  const src = invert
    ? Uint8Array.from(gray, (v) => 255 - v)
    : gray;

  const iw = w + 1;
  const integral = new Uint32Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += src[y * w + x];
      integral[(y + 1) * iw + (x + 1)] = integral[y * iw + (x + 1)] + rowSum;
    }
  }

  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  const imageData = ctx.createImageData(w, h);
  const px = imageData.data;
  const half = Math.max(12, Math.round(Math.min(w, h) / 24));
  const C = 12; // 局所平均よりこの分だけ暗い画素を文字とみなす
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h, y + half + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w, x + half + 1);
      const area = (y1 - y0) * (x1 - x0);
      const total = integral[y1 * iw + x1] - integral[y0 * iw + x1] - integral[y1 * iw + x0] + integral[y0 * iw + x0];
      const value = src[y * w + x] * area <= total - C * area ? 0 : 255;
      const p = (y * w + x) * 4;
      px[p] = value;
      px[p + 1] = value;
      px[p + 2] = value;
      px[p + 3] = 255;
    }
  }
  ctx.putImageData(imageData, 0, 0);
  return cv;
}

const JAPANESE_CHAR = /[぀-ヿ㐀-鿿]/;

function cleanLine(line) {
  return line
    .normalize("NFKC") // 全角英数字・記号を半角に統一(日付パースの前提)
    .replace(/(?<=[^\x00-\x7F])\s+(?=[^\x00-\x7F])/g, "") // 日本語文字間の余計な空白を詰める
    .replace(/\s{2,}/g, " ")
    .trim();
}

// 日本語も数字も含まない短い行は誤検出ノイズとみなす
function isNoiseLine(line) {
  return line.length < 8 && !JAPANESE_CHAR.test(line) && !/\d/.test(line);
}

async function ocrOnce(canvas) {
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas);
  const lines = data.text
    .split("\n")
    .map(cleanLine)
    .filter((line) => line.length > 0 && !isNoiseLine(line));
  // 文字量 × 信頼度で結果の良さを採点する
  const chars = lines.join("").length;
  return { lines, confidence: data.confidence, score: chars * Math.max(1, data.confidence) };
}

async function recognizeLines(imageSource) {
  const grayImage = await loadGrayscale(imageSource);

  // まず黒文字と仮定して認識(全体が暗い画像は白抜きと仮定)
  const firstInvert = grayImage.mean < 128;
  let best = await ocrOnce(binarize(grayImage, firstInvert));

  // 結果が乏しければ極性を反転して再認識し、良い方を採用する
  // (明るい色背景 + 白文字のポスターはこちらで拾える)
  if (best.confidence < 70 || best.lines.length < 2) {
    const flipped = await ocrOnce(binarize(grayImage, !firstInvert));
    if (flipped.score > best.score) best = flipped;
  }
  return best.lines;
}

// ---------- イベント抽出(iOS 版 EventParser の移植) ----------

function parseEvent(lines, referenceDate = new Date()) {
  const fullText = lines.join("\n");

  // --- 日付 ---
  let dateParts = null; // { year?, month, day }
  for (const line of lines) {
    dateParts = extractDate(line);
    if (dateParts) break;
  }

  // --- 時刻(開始・終了) ---
  let startTime = null;
  let endTime = null;
  for (const line of lines) {
    const times = extractTimes(line);
    if (times.length > 0) {
      startTime = times[0];
      if (times.length >= 2) endTime = times[1];
      break;
    }
  }

  // --- 日付 + 時刻を合成 ---
  let start, end, isAllDay;
  if (dateParts) {
    const hadExplicitYear = dateParts.year != null;
    const year = dateParts.year ?? referenceDate.getFullYear();
    isAllDay = !startTime;
    start = new Date(
      year, dateParts.month - 1, dateParts.day,
      startTime ? startTime.hour : 0, startTime ? startTime.minute : 0
    );
    // 年の記載がなく過去日になる場合は翌年と解釈する
    const yesterday = new Date(referenceDate.getTime() - 24 * 3600 * 1000);
    if (!hadExplicitYear && start < yesterday) {
      start = new Date(
        year + 1, dateParts.month - 1, dateParts.day,
        startTime ? startTime.hour : 0, startTime ? startTime.minute : 0
      );
    }
    if (endTime) {
      end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), endTime.hour, endTime.minute);
      if (end <= start) end = new Date(start.getTime() + 3600 * 1000);
    } else {
      end = new Date(start.getTime() + (isAllDay ? 0 : 3600 * 1000));
    }
  } else {
    // 日付が見つからない場合は明日の同時刻を仮置き
    isAllDay = false;
    start = new Date(referenceDate.getTime() + 24 * 3600 * 1000);
    start.setSeconds(0, 0);
    end = new Date(start.getTime() + 3600 * 1000);
  }

  return {
    title: guessTitle(lines),
    start,
    end,
    isAllDay,
    location: extractLocation(lines),
    details: fullText,
  };
}

function extractDate(text) {
  let m;
  // 例: 2026年7月20日
  if ((m = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/))) {
    return { year: +m[1], month: +m[2], day: +m[3] };
  }
  // 例: 7月20日
  if ((m = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/))) {
    return { month: +m[1], day: +m[2] };
  }
  // 例: 2026/7/20, 2026-7-20
  if ((m = text.match(/(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/))) {
    return { year: +m[1], month: +m[2], day: +m[3] };
  }
  // 例: 7/20 (土)
  if ((m = text.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/))) {
    const month = +m[1], day = +m[2];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { month, day };
    }
  }
  // 英語表記 (例: August 12, 2026 / Aug 12 2026)
  const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  if ((m = text.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?/))) {
    const idx = months.findIndex((name) => name.startsWith(m[1].toLowerCase()));
    const day = +m[2];
    if (idx >= 0 && day >= 1 && day <= 31) {
      return { year: m[3] ? +m[3] : undefined, month: idx + 1, day };
    }
  }
  return null;
}

// "18:00〜20:30"、"18時30分"、"開場17:30 開演18:00" などから時刻を抽出
function extractTimes(text) {
  const results = [];
  for (const m of text.matchAll(/(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?/gi)) {
    let hour = +m[1];
    const minute = +m[2];
    const meridiem = m[3] ? m[3][0].toLowerCase() : null;
    if (meridiem === "p" && hour < 12) hour += 12;
    if (meridiem === "a" && hour === 12) hour = 0;
    if (hour <= 23 && minute <= 59) results.push({ hour, minute });
  }
  if (results.length === 0) {
    for (const m of text.matchAll(/(\d{1,2})\s*時(?:\s*(\d{1,2})\s*分)?/g)) {
      const hour = +m[1];
      if (hour <= 23) results.push({ hour, minute: m[2] ? +m[2] : 0 });
    }
  }
  return results;
}

const LOCATION_KEYWORDS = ["場所", "会場", "開催地", "所在地", "Venue", "Place"];

function guessTitle(lines) {
  // 日付・時刻だけの行や場所の行を除き、先頭に近い「見出しらしい」行を選ぶ
  const candidates = lines.slice(0, 6).filter((line) => {
    const trimmed = line.trim();
    if (trimmed.length < 3) return false;
    if (isMostlyDateTime(trimmed)) return false;
    if (LOCATION_KEYWORDS.some((keyword) => trimmed.includes(keyword))) return false;
    const letters = trimmed.match(/[0-9A-Za-z぀-ヿ㐀-鿿]/g) || [];
    return letters.length >= 3;
  });
  return (candidates[0] || lines[0] || "").trim();
}

function isMostlyDateTime(text) {
  const stripped = text.replace(/[\d年月日時分:/\-.\s〜~()（）曜日月火水木金土日祝amAMpmPM]/g, "");
  return stripped.length <= 1;
}

function extractLocation(lines) {
  for (const line of lines) {
    for (const keyword of LOCATION_KEYWORDS) {
      const index = line.indexOf(keyword);
      if (index >= 0) {
        const value = line.slice(index + keyword.length).replace(/^[:：\s　|]+/, "").trim();
        if (value) return value;
      }
    }
  }
  // 施設名らしい語尾を持つ行
  const suffixes = ["ホール", "会館", "センター", "公園", "体育館", "スタジアム", "劇場", "会議室", "キャンパス"];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length <= 30 && suffixes.some((suffix) => trimmed.endsWith(suffix))) {
      return trimmed;
    }
  }
  return "";
}

// ---------- Google カレンダー URL ----------

const pad = (n) => String(n).padStart(2, "0");

function formatDateBasic(d) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function formatDateTimeBasic(d) {
  return `${formatDateBasic(d)}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function googleCalendarURL(event) {
  let dates;
  if (event.isAllDay) {
    // 終日イベントの終了日は排他的(翌日)指定
    const endExclusive = new Date(event.start.getFullYear(), event.start.getMonth(), event.start.getDate() + 1);
    dates = `${formatDateBasic(event.start)}/${formatDateBasic(endExclusive)}`;
  } else {
    const end = event.end > event.start ? event.end : new Date(event.start.getTime() + 3600 * 1000);
    dates = `${formatDateTimeBasic(event.start)}/${formatDateTimeBasic(end)}`;
  }
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title || "無題の予定",
    dates,
    ctz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    location: event.location || "",
    details: event.details || "",
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

// ---------- UI 制御 ----------

function toDatetimeLocalValue(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toDateValue(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function showSheet(event, imageURL) {
  fTitle.value = event.title;
  fAllday.checked = event.isAllDay;
  fStart.value = toDatetimeLocalValue(event.start);
  fStartDate.value = toDateValue(event.start);
  fEnd.value = toDatetimeLocalValue(event.end);
  fLocation.value = event.location;
  fDetails.textContent = event.details;
  if (imageURL) {
    previewImg.src = imageURL;
    previewImg.classList.remove("hidden");
  } else {
    previewImg.classList.add("hidden");
  }
  updateAllDayUI();
  sheetBackdrop.classList.remove("hidden");
}

function updateAllDayUI() {
  const allDay = fAllday.checked;
  fStart.classList.toggle("hidden", allDay);
  fStartDate.classList.toggle("hidden", !allDay);
  endField.classList.toggle("hidden", allDay);
}

function hideSheet() {
  sheetBackdrop.classList.add("hidden");
  if (previewImg.src) {
    URL.revokeObjectURL(previewImg.src);
    previewImg.removeAttribute("src");
  }
}

function collectEventFromForm() {
  const allDay = fAllday.checked;
  const start = allDay ? new Date(`${fStartDate.value}T00:00`) : new Date(fStart.value);
  const end = allDay ? start : new Date(fEnd.value);
  return {
    title: fTitle.value.trim(),
    start,
    end,
    isAllDay: allDay,
    location: fLocation.value.trim(),
    details: fDetails.textContent,
  };
}

let toastTimer = null;

function showToast(message) {
  toast.innerText = message;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 4000);
}

function setProcessing(visible, message = "テキストを読み取り中…") {
  processingText.innerText = message;
  processing.classList.toggle("hidden", !visible);
}

// ---------- メインフロー ----------

async function processImage(imageSource, previewURL) {
  setProcessing(true, "テキストを読み取り中…");
  try {
    const lines = await recognizeLines(imageSource);
    setProcessing(false);
    if (lines.length === 0) {
      showToast("テキストが見つかりませんでした。文字がはっきり写るように撮影してください。");
      return;
    }
    showSheet(parseEvent(lines), previewURL);
  } catch (err) {
    setProcessing(false);
    console.error(err);
    showToast("読み取りに失敗しました。もう一度お試しください。");
  }
}

shutterBtn.addEventListener("click", async () => {
  const blob = await captureFrame();
  if (!blob) {
    showToast("撮影に失敗しました。もう一度お試しください。");
    return;
  }
  processImage(blob, URL.createObjectURL(blob));
});

pickBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (file) processImage(file, URL.createObjectURL(file));
});

retakeBtn.addEventListener("click", hideSheet);

sheetBackdrop.addEventListener("click", (e) => {
  if (e.target === sheetBackdrop) hideSheet();
});

fAllday.addEventListener("change", () => {
  // 切り替え時に日付だけ・日時ありの入力を同期する
  if (fAllday.checked) {
    if (fStart.value) fStartDate.value = fStart.value.slice(0, 10);
  } else if (fStartDate.value) {
    fStart.value = `${fStartDate.value}T09:00`;
    fEnd.value = `${fStartDate.value}T10:00`;
  }
  updateAllDayUI();
});

fStart.addEventListener("change", () => {
  // 終了が開始より前なら 1 時間後に合わせる
  const start = new Date(fStart.value);
  const end = new Date(fEnd.value);
  if (!fEnd.value || end <= start) {
    fEnd.value = toDatetimeLocalValue(new Date(start.getTime() + 3600 * 1000));
  }
});

addBtn.addEventListener("click", () => {
  const event = collectEventFromForm();
  if (Number.isNaN(event.start.getTime())) {
    showToast("開始日時を入力してください。");
    return;
  }
  window.open(googleCalendarURL(event), "_blank", "noopener");
  hideSheet();
});

// 起動: カメラ開始と OCR エンジンの事前ロードを並行して行う
startCamera();
getWorker().catch(() => {
  /* 事前ロード失敗は撮影時に再試行される */
  workerPromise = null;
});
