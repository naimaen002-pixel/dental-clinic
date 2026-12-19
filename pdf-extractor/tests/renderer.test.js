const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'app/renderer.js'), 'utf8');
const errors = [];
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://127.0.0.1/', pretendToBeVisual: true });
const w = dom.window;
const d = w.document;
const $ = id => d.getElementById(id);
const assert = (condition, message) => { if (!condition) errors.push(message); else console.log('ok - ' + message); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const blobText = blob => new Promise((resolve, reject) => {
  const reader = new w.FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsText(blob);
});

const textItems = [
  { str: 'سلام', transform: [1, 0, 0, 1, 10, 100] },
  { str: 'دنیا', transform: [1, 0, 0, 1, 50, 100] },
  { str: 'خط دوم', transform: [1, 0, 0, 1, 10, 80] }
];
const makePage = items => ({
  getTextContent: async () => ({ items }),
  getViewport: () => ({ width: 100, height: 200 }),
  render: () => ({ promise: Promise.resolve() })
});
const fakePdf = {
  numPages: 2,
  getPage: async number => makePage(number === 1 ? textItems : []),
  destroy: async () => {}
};
let ocrCalls = 0;
let createCalls = 0;
let terminateCalls = 0;
let lastCreateArgs = null;
let lastParameters = null;
let loadedLanguage = null;
let initializedLanguage = null;
w.HTMLCanvasElement.prototype.getContext = () => null;
w.HTMLAnchorElement.prototype.click = () => {};
w.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve(fakePdf) }) };
w.Tesseract = {
  createWorker: async (...args) => {
    createCalls++;
    lastCreateArgs = args;
    return {
      loadLanguage: async language => { loadedLanguage = language; },
      initialize: async (language, oem) => { initializedLanguage = language + ':' + oem; },
      setParameters: async parameters => { lastParameters = parameters; },
      recognize: async () => {
        ocrCalls++;
        return { data: { text: 'متن شناسایی‌شده با OCR', confidence: 91 } };
      },
      terminate: async () => { terminateCalls++; }
    };
  }
};
let clipboardText = '';
Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => { clipboardText = text; } }, configurable: true });
const blobs = [];
w.URL.createObjectURL = blob => { blobs.push(blob); return 'blob:mock-' + blobs.length; };
w.URL.revokeObjectURL = () => {};
w.eval(renderer + '\nwindow.__test = { state, handleFile, processFile, hasBrokenTextLayer };');

setTimeout(async () => {
  try {
    const sources = [...d.querySelectorAll('script[src]')].map(element => element.getAttribute('src'));
    assert(sources.length === 3 && sources.every(source => !/^https?:/.test(source)), 'all runtime scripts are local');
    assert(d.querySelector('#file').accept.includes('image'), 'image input is enabled');

    await w.__test.handleFile({name:'note.txt',type:'text/plain',arrayBuffer:()=>Promise.resolve(new ArrayBuffer(1))});
    assert(w.__test.state.pdf === null && w.__test.state.image === null, 'non-PDF and non-image files are rejected');

    await w.__test.handleFile({name:'test.pdf',type:'application/pdf',arrayBuffer:()=>Promise.resolve(new ArrayBuffer(8))});
    assert(w.__test.state.pdf !== null, 'PDF is loaded');
    assert($('go').disabled === false, 'start button is enabled');
    assert(w.__test.hasBrokenTextLayer('متن □ خراب') && w.__test.hasBrokenTextLayer('متن � خراب'), 'broken PDF text layers are detected');
    assert(!w.__test.hasBrokenTextLayer('متن سالم فارسی'), 'healthy text layers are not rejected');

    $('mode').value = 'auto';
    $('processing').value = 'color';
    await w.__test.processFile();
    assert(w.__test.state.pages.length === 2, 'both pages are processed');
    assert(w.__test.state.pages[0].text.includes('سلام دنیا'), 'text layer is extracted');
    assert(w.__test.state.pages[0].text.indexOf('خط دوم') > w.__test.state.pages[0].text.indexOf('سلام'), 'lines are ordered');
    assert(w.__test.state.pages[1].text === 'متن شناسایی‌شده با OCR', 'empty page uses OCR in auto mode');
    assert(ocrCalls === 1, 'OCR runs only when needed in auto mode');
    assert(d.querySelectorAll('#results .page').length === 2, 'results are rendered per page');
    assert(lastCreateArgs[0].workerPath === 'http://127.0.0.1/assets/worker.min.js' && lastCreateArgs[0].corePath === 'http://127.0.0.1/assets/tesseract-core.wasm.js' && lastCreateArgs[0].langPath === 'http://127.0.0.1/assets/', 'OCR assets use absolute local paths');
    assert(!lastCreateArgs[0].corePath.includes('assets/assets') && !lastCreateArgs[0].langPath.includes('assets/assets'), 'OCR worker paths do not duplicate assets directory');
    assert(lastCreateArgs[0].workerBlobURL === false && lastCreateArgs[0].cacheMethod === 'none', 'desktop OCR worker settings are applied');
    assert(loadedLanguage === 'fas+eng' && initializedLanguage === 'fas+eng:1', 'OCR language is loaded and initialized explicitly');
    assert(lastParameters.tessedit_pageseg_mode === '3', 'OCR page segmentation is applied');

    await w.eval(`document.querySelector('#results .actions button').click()`);
    await sleep(20);
    assert(clipboardText.includes('صفحه 1') && clipboardText.includes('متن شناسایی‌شده'), 'copy all copies the results');

    await w.eval(`document.querySelectorAll('#results .actions button')[1].click()`);
    assert(blobs.length === 1 && blobs[0].type.startsWith('text/plain'), 'TXT download is created');
    const txt = await blobText(blobs[0]);
    assert(txt.includes('صفحه 1') && txt.includes('سلام'), 'TXT contains extracted text');

    await w.eval(`document.querySelectorAll('#results .actions button')[2].click()`);
    assert(blobs.length === 2 && blobs[1].type === 'application/msword', 'Word download is created');
    const word = await blobText(blobs[1]);
    assert(word.includes('<h2>صفحه 1</h2>') && word.includes('dir="rtl"'), 'Word output is RTL and page-aware');

    const editor = d.querySelector('#results .page-text');
    editor.value = 'متن ویرایش‌شده';
    editor.dispatchEvent(new w.Event('input'));
    assert(w.__test.state.pages[0].text === 'متن ویرایش‌شده', 'page results are editable');

    $('pages').value = '2';
    $('mode').value = 'text';
    await w.__test.processFile();
    assert(w.__test.state.pages.length === 1 && w.__test.state.pages[0].page === 2, 'page range selection works');
    assert(ocrCalls === 1, 'text-only mode does not run OCR');

    $('pages').value = '';
    $('mode').value = 'ocr';
    const createsBefore = createCalls;
    await w.__test.processFile();
    assert(ocrCalls === 3, 'OCR mode processes every selected page');
    assert(createCalls === createsBefore + 1, 'one OCR worker is shared during a run');
    assert(terminateCalls >= 2, 'OCR workers are terminated after runs');

    const main = fs.readFileSync(path.join(root, 'app/desktop/main.js'), 'utf8');
    assert(main.includes("server.listen(0, '127.0.0.1'"), 'desktop server is loopback-only');
    assert(!main.includes('python') && !html.includes('start.bat'), 'desktop version has no Python dependency');
  } catch (error) {
    errors.push(error.stack);
  }
  if (errors.length) {
    console.error('\nFAILURES:');
    errors.forEach(error => console.error(' - ' + error));
    process.exit(1);
  }
  console.log('\nALL RENDERER TESTS PASSED');
  process.exit(0);
}, 100);
