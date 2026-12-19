const $ = id => document.getElementById(id);
const state = { pdf: null, image: null, fileName: '', pages: [], busy: false, cancelled: false, ocrWorker: null, ocrLanguage: '', ocrPsm: '' };
const assetUrl = file => new URL('./assets/' + file, location.href).href;

function toast(message, isError) {
  const box = $('msg');
  box.textContent = message;
  box.className = 'show' + (isError ? ' err' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.className = ''; }, 3200);
}

function normalizeDigits(value) {
  return String(value).replace(/[۰-۹]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)).replace(/[٠-٩]/g, digit => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit));
}

function pageTotal() {
  return state.pdf ? state.pdf.numPages : state.image ? 1 : 0;
}

function parsePageSelection(value, total) {
  const normalized = normalizeDigits(value).trim();
  if (!normalized) return Array.from({ length: total }, (_, index) => index + 1);
  const numbers = new Set();
  normalized.split(/[،,;；\s]+/).filter(Boolean).forEach(part => {
    const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const start = Math.max(1, Number(range[1]));
      const end = Math.min(total, Number(range[2]));
      for (let number = start; number <= end; number++) numbers.add(number);
    } else if (/^\d+$/.test(part)) {
      const number = Number(part);
      if (number >= 1 && number <= total) numbers.add(number);
    }
  });
  return [...numbers].sort((a, b) => a - b);
}

function libsStatus() {
  const pdfReady = typeof pdfjsLib !== 'undefined';
  const ocrReady = typeof Tesseract !== 'undefined';
  $('libs').textContent = 'PDF.js: ' + (pdfReady ? 'آماده' : 'بارگذاری نشده') + ' · Tesseract.js: ' + (ocrReady ? 'آماده' : 'بارگذاری نشده') + ' · همه منابع محلی هستند';
  if (!pdfReady) $('libs').className = 'hint err';
  if (window.desktopAPI && window.desktopAPI.isDesktop) {
    $('desktopHint').textContent = 'نسخه desktop آماده است: OCR و ذخیره فایل بدون Python و بدون اینترنت اجرا می‌شود.';
  } else if (location.protocol === 'file:') {
    $('desktopHint').textContent = 'برای OCR اسکن‌ها نسخه ویندوز قابل‌حمل را اجرا کنید؛ باز کردن مستقیم فایل برای OCR محدودیت مرورگر دارد.';
  } else {
    $('desktopHint').textContent = 'برای تجربه کامل desktop، فایل pdf-extractor.exe را از بسته ویندوز اجرا کنید.';
  }
}

function setBusy(busy) {
  state.busy = busy;
  $('go').disabled = busy || !pageTotal();
  $('cancel').hidden = !busy;
  ['mode', 'language', 'pages', 'scale', 'processing', 'psm'].forEach(id => { $(id).disabled = busy; });
}

function setProgress(value, title, status) {
  $('prog').hidden = false;
  $('pbar').value = Math.max(0, Math.min(100, Math.round(value)));
  $('ptitle').textContent = title || 'در حال پردازش…';
  if (status !== undefined) {
    $('status').textContent = status;
    $('status').className = '';
  }
}

async function handleFile(file) {
  if (!file) return;
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(file.name);
  if (!isPdf && !isImage) {
    toast('لطفاً فایل PDF یا تصویر انتخاب کنید', true);
    return;
  }
  if (typeof pdfjsLib === 'undefined' && isPdf) {
    toast('کتابخانه PDF.js بارگذاری نشده است', true);
    return;
  }
  try {
    if (state.pdf) await state.pdf.destroy();
    state.pdf = null;
    state.image = null;
    state.pages = [];
    state.fileName = file.name;
    $('results').textContent = '';
    if (isPdf) {
      if (pdfjsLib.GlobalWorkerOptions && location.protocol !== 'file:') pdfjsLib.GlobalWorkerOptions.workerSrc = './assets/pdf.worker.min.js';
      const data = await file.arrayBuffer();
      state.pdf = await pdfjsLib.getDocument({ data }).promise;
      $('fileInfo').textContent = file.name + ' · ' + state.pdf.numPages + ' صفحه';
    } else {
      state.image = file;
      $('fileInfo').textContent = file.name + ' · یک تصویر';
    }
    setBusy(false);
    toast('فایل آماده پردازش است');
  } catch (error) {
    state.pdf = null;
    state.image = null;
    setBusy(false);
    toast('این فایل خوانا نیست: ' + error.message, true);
  }
}

function hasBrokenTextLayer(text) {
  return /[\uFFFD\u25A1\u25AF\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text);
}

async function extractPageText(page) {
  const content = await page.getTextContent();
  const lines = new Map();
  content.items.forEach(item => {
    if (!item.str || !item.str.trim() || !item.transform) return;
    const y = Math.round(item.transform[5] / 2) * 2;
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item);
  });
  return [...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, items]) => items.sort((a, b) => a.transform[4] - b.transform[4]).map(item => item.str).join(' ')).join('\n').trim();
}

function preprocessCanvas(source, mode) {
  if (mode === 'color') return source;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d');
  if (!context) return source;
  context.filter = mode === 'gray' ? 'grayscale(1)' : 'grayscale(1) contrast(1.35)';
  context.drawImage(source, 0, 0);
  if (mode !== 'bw') return canvas;
  try {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = image.data;
    const gray = new Uint8Array(data.length / 4);
    const histogram = new Array(256).fill(0);
    let sum = 0;
    for (let index = 0; index < gray.length; index++) {
      const offset = index * 4;
      const value = Math.round(data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114);
      gray[index] = value;
      histogram[value]++;
      sum += value;
    }
    let backgroundWeight = 0;
    let backgroundSum = 0;
    let maximum = 0;
    let threshold = 127;
    const total = gray.length;
    for (let value = 0; value < 256; value++) {
      backgroundWeight += histogram[value];
      if (!backgroundWeight) continue;
      const foregroundWeight = total - backgroundWeight;
      if (!foregroundWeight) break;
      backgroundSum += value * histogram[value];
      const backgroundMean = backgroundSum / backgroundWeight;
      const foregroundMean = (sum - backgroundSum) / foregroundWeight;
      const between = backgroundWeight * foregroundWeight * Math.pow(backgroundMean - foregroundMean, 2);
      if (between > maximum) {
        maximum = between;
        threshold = value;
      }
    }
    for (let index = 0; index < gray.length; index++) {
      const offset = index * 4;
      const value = gray[index] > threshold ? 255 : 0;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  } catch (error) {
    return canvas;
  }
  return canvas;
}

async function renderPdfPage(page, scale, processing) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const context = canvas.getContext('2d');
  const render = page.render({ canvasContext: context, viewport });
  if (render && render.promise) await render.promise;
  return context ? preprocessCanvas(canvas, processing) : canvas;
}

async function loadImageCanvas(file, scale, processing) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('تصویر قابل خواندن نیست'));
      element.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas در این مرورگر در دسترس نیست');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return preprocessCanvas(canvas, processing);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function getOcrWorker(language, psm) {
  if (state.ocrWorker && state.ocrLanguage === language && state.ocrPsm === psm) return state.ocrWorker;
  if (state.ocrWorker) {
    try { await state.ocrWorker.terminate(); } catch (error) {}
    state.ocrWorker = null;
  }
  const worker = await Tesseract.createWorker({
    workerPath: assetUrl('worker.min.js'),
    corePath: assetUrl('tesseract-core.wasm.js'),
    langPath: assetUrl(''),
    gzip: true,
    workerBlobURL: false,
    cacheMethod: 'none'
  });
  await worker.loadLanguage(language);
  await worker.initialize(language, 1);
  state.ocrWorker = worker;
  state.ocrLanguage = language;
  state.ocrPsm = psm;
  if (worker.setParameters) {
    await worker.setParameters({
      tessedit_pageseg_mode: String(psm),
      preserve_interword_spaces: '1',
      user_defined_dpi: '300'
    });
  }
  return worker;
}

async function recognizeCanvas(canvas, language, psm, onProgress) {
  const worker = await getOcrWorker(language, psm);
  const result = await worker.recognize(canvas, { logger: onProgress });
  return {
    text: result.data && result.data.text ? result.data.text.trim() : '',
    confidence: result.data && typeof result.data.confidence === 'number' ? result.data.confidence : null
  };
}

function cancelProcessing() {
  if (!state.busy) return;
  state.cancelled = true;
  $('status').textContent = 'در حال لغو پردازش…';
  if (state.ocrWorker) {
    const worker = state.ocrWorker;
    state.ocrWorker = null;
    worker.terminate().catch(() => {});
  }
}

async function processFile() {
  if (state.busy || !pageTotal()) return;
  const total = pageTotal();
  const numbers = parsePageSelection($('pages').value, total);
  if (!numbers.length) {
    toast('شماره صفحه معتبر نیست', true);
    return;
  }
  const mode = $('mode').value;
  const language = $('language').value;
  const scale = Number($('scale').value);
  const processing = $('processing').value;
  const psm = $('psm').value;
  const pages = [];
  state.cancelled = false;
  setBusy(true);
  $('results').textContent = '';
  try {
    for (let index = 0; index < numbers.length; index++) {
      if (state.cancelled) break;
      const number = numbers[index];
      let text = '';
      let confidence = null;
      let pageError = '';
      setProgress((index / numbers.length) * 100, 'صفحه ' + number + ' از ' + total, 'در حال خواندن صفحه…');
      try {
        if (mode !== 'ocr' && state.pdf) text = await extractPageText(await state.pdf.getPage(number));
        if (mode === 'ocr' || (mode === 'auto' && (text.trim().length < 10 || hasBrokenTextLayer(text)))) {
          setProgress((index / numbers.length) * 100, 'صفحه ' + number + ' از ' + total, 'OCR با مدل محلی در حال اجرا…');
          const canvas = state.pdf ? await renderPdfPage(await state.pdf.getPage(number), scale, processing) : await loadImageCanvas(state.image, scale, processing);
          const result = await recognizeCanvas(canvas, language, psm, message => {
            if (message.status === 'recognizing text') {
              const ocrProgress = Math.max(0, Math.min(100, message.progress || 0));
              setProgress((index + ocrProgress / 100) / numbers.length * 100, 'صفحه ' + number + ' از ' + total, 'OCR: ' + Math.round(ocrProgress) + '%');
            }
          });
          if (result.text || !text) text = result.text;
          confidence = result.confidence;
        }
      } catch (error) {
        if (state.cancelled) break;
        pageError = error.message || String(error);
      }
      pages.push({ page: number, text, confidence, error: pageError });
      setProgress((index + 1) / numbers.length * 100, 'صفحه ' + number + ' از ' + total, pageError ? 'این صفحه با خطا پردازش شد' : 'صفحه آماده شد');
    }
    state.pages = pages;
    renderResults();
    if (state.cancelled) setProgress(0, 'پردازش لغو شد', pages.length + ' صفحه تا این مرحله ذخیره شده است');
    else setProgress(100, 'تکمیل شد', pages.length + ' صفحه آماده ویرایش و ذخیره است');
    toast(state.cancelled ? 'پردازش لغو شد' : 'استخراج تکمیل شد');
  } catch (error) {
    $('status').textContent = 'خطا: ' + error.message;
    $('status').className = 'err';
    toast('پردازش با خطا مواجه شد', true);
  } finally {
    if (state.ocrWorker) {
      const worker = state.ocrWorker;
      state.ocrWorker = null;
      try { await worker.terminate(); } catch (error) {}
    }
    setBusy(false);
  }
}

function makeButton(label, className, handler) {
  const button = document.createElement('button');
  button.textContent = label;
  if (className) button.className = className;
  button.onclick = handler;
  return button;
}

function allText() {
  return state.pages.map(page => 'صفحه ' + page.page + '\n' + page.text).join('\n\n');
}

function renderResults() {
  const results = $('results');
  results.textContent = '';
  if (!state.pages.length) return;
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    makeButton('کپی همه متن', 'primary', () => copyText(allText())),
    makeButton('دانلود TXT', '', () => downloadTxt()),
    makeButton('دریافت در ورد (.doc)', '', () => downloadWord())
  );
  results.append(actions);
  state.pages.forEach(page => {
    const card = document.createElement('article');
    card.className = 'page';
    const header = document.createElement('div');
    header.className = 'page-head';
    const title = document.createElement('span');
    title.className = 'page-title';
    title.textContent = 'صفحه ' + page.page;
    if (page.confidence !== null) {
      const confidence = document.createElement('span');
      confidence.className = 'confidence';
      confidence.textContent = 'دقت تقریبی OCR: ' + Math.round(page.confidence) + '%';
      title.append(confidence);
    }
    const tools = document.createElement('div');
    tools.className = 'page-tools';
    tools.append(makeButton('کپی این صفحه', 'small', () => copyText(page.text)));
    header.append(title, tools);
    card.append(header);
    if (page.error) {
      const error = document.createElement('div');
      error.className = 'page-error';
      error.textContent = page.error;
      card.append(error);
    }
    const textarea = document.createElement('textarea');
    textarea.className = 'page-text';
    textarea.value = page.text;
    textarea.placeholder = 'متنی پیدا نشد؛ می‌توانید متن را اینجا ویرایش کنید';
    textarea.oninput = () => { page.text = textarea.value; };
    card.append(textarea);
    results.append(card);
  });
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toWordHtml(pages) {
  return '<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"></head><body dir="rtl">' + pages.map(page => '<h2>صفحه ' + page.page + '</h2><div style="white-space:pre-wrap;line-height:2">' + escapeHtml(page.text) + '</div>').join('') + '</body></html>';
}

function baseName() {
  return (state.fileName.replace(/\.[^.]+$/, '') || 'extracted-text').replace(/[\\/:*?"<>|]/g, '_');
}

function downloadBlob(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function saveText(name, content, type) {
  if (window.desktopAPI && window.desktopAPI.saveText) {
    try {
      const result = await window.desktopAPI.saveText(name, content);
      if (!result.canceled) toast('فایل ذخیره شد');
    } catch (error) {
      toast('ذخیره فایل ناموفق بود: ' + error.message, true);
    }
    return;
  }
  downloadBlob(new Blob([content], { type }), name);
}

function downloadTxt() {
  return saveText(baseName() + '.txt', '\ufeff' + allText(), 'text/plain;charset=utf-8');
}

function downloadWord() {
  return saveText(baseName() + '.doc', '\ufeff' + toWordHtml(state.pages), 'application/msword');
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
    else {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast('متن کپی شد');
  } catch (error) {
    toast('کپی موفق نبود؛ متن را انتخاب و کپی کنید', true);
  }
}

const drop = $('drop');
const fileInput = $('file');
drop.onclick = () => fileInput.click();
drop.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') fileInput.click(); };
fileInput.onchange = () => { if (fileInput.files[0]) handleFile(fileInput.files[0]); };
['dragenter', 'dragover'].forEach(eventName => drop.addEventListener(eventName, event => {
  event.preventDefault();
  drop.classList.add('over');
}));
['dragleave', 'drop'].forEach(eventName => drop.addEventListener(eventName, event => {
  event.preventDefault();
  drop.classList.remove('over');
}));
drop.addEventListener('drop', event => {
  const file = event.dataTransfer.files[0];
  if (file) handleFile(file);
});
$('go').onclick = processFile;
$('cancel').onclick = cancelProcessing;
libsStatus();
