const fs = require('fs');
const path = require('path');

const DEFAULT_OUTPUT = 'nato_glossary_fa_ps.json';
const DEFAULT_START_ID = 810;
const DEFAULT_BATCH_SIZE = 5;
const COLUMN_SPLIT_X = 300;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function lineText(items) {
  let text = '';
  for (const item of items) {
    const value = String(item.str || '');
    if (!value) continue;
    if (!text) {
      text = value;
    } else if (/^[,.;:!?)\]}]/.test(value) || /[(\[{]$/.test(text)) {
      text += value;
    } else {
      text += ' ' + value;
    }
  }
  return cleanText(text);
}

function joinLines(lines) {
  let text = '';
  for (const line of lines) {
    const value = lineText(line.items);
    if (!value) continue;
    if (!text) {
      text = value;
    } else if (text.endsWith('-')) {
      text += value;
    } else {
      text += ' ' + value;
    }
  }
  return cleanText(text);
}

function getLines(content) {
  const rows = new Map();
  for (const item of content.items) {
    if (!item.str || !item.str.trim() || !item.transform) continue;
    const y = Math.round(item.transform[5] / 2) * 2;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(item);
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([y, items]) => ({
      y,
      items: items.sort((a, b) => a.transform[4] - b.transform[4])
    }));
}

function splitColumns(lines) {
  const left = [];
  const right = [];
  for (const line of lines) {
    const leftItems = line.items.filter(item => item.transform[4] < COLUMN_SPLIT_X);
    const rightItems = line.items.filter(item => item.transform[4] >= COLUMN_SPLIT_X);
    if (leftItems.length) left.push({ y: line.y, items: leftItems });
    if (rightItems.length) right.push({ y: line.y, items: rightItems });
  }
  return { left, right };
}

function isIgnoredLine(text) {
  const value = cleanText(text);
  const headers = new Set([
    'TERMINOLOGY IN ENGLISH',
    'ALPHABETICAL ORDER',
    "TERMINOLOGIE DANS L'ORDRE",
    'ALPHABÉTIQUE ANGLAIS',
    'TERMINOLOGY IN FRENCH',
    'ALPHABÉTIQUE FRANÇAIS'
  ]);
  return headers.has(value) ||
    /^-\s*\d+\s*\/\s*\d+\s*-$/.test(value) ||
    /^-\s*[A-Z]+(?:\s+[A-Z]+)?\s*-$/.test(value) ||
    /ENGLISH ABBREVIATIONS|ABRÉVIATIONS FRANÇAISES/.test(value);
}

function hasTermFont(items) {
  return items.some(item => /_f1$|bold/i.test(item.fontName || ''));
}

function isAliasLine(text) {
  const value = cleanText(text);
  return /\((?:admitted|obsolete|deprecated|toléré)\)/i.test(value) ||
    (/^[A-Z0-9][A-Z0-9 .\/&'-]*$/.test(value) && /[A-Z]/.test(value));
}

function isSourceOnlyText(text) {
  return /^\[[^\]]+\]\s*$/.test(cleanText(text));
}

function isTermMetadataText(text) {
  const value = cleanText(text);
  return isSourceOnlyText(value) || /^\((?:admitted|obsolete|deprecated|toléré)\)\.?$/i.test(value);
}

function blockToEntry(block) {
  const termLines = [];
  const definitionLines = [];
  let definitionStarted = false;
  for (const line of block) {
    const text = lineText(line.items);
    if (!definitionStarted && hasTermFont(line.items)) {
      termLines.push(line);
    } else if (!definitionStarted && isTermMetadataText(text)) {
      definitionLines.push(line);
    } else {
      definitionStarted = true;
      definitionLines.push(line);
    }
  }
  if (!termLines.length && block.length) {
    termLines.push(block[0]);
    definitionLines.shift();
  }
  const preferredTermLines = [];
  for (let index = 0; index < termLines.length; index += 1) {
    const blockIndex = block.indexOf(termLines[index]);
    const nextText = blockIndex >= 0 && block[blockIndex + 1] ? lineText(block[blockIndex + 1].items) : '';
    if (index > 0 && (isAliasLine(lineText(termLines[index].items)) || isTermMetadataText(nextText))) break;
    preferredTermLines.push(termLines[index]);
  }
  const mainTerm = preferredTermLines.length ? lineText(preferredTermLines[0].items) : '';
  const wordEn = joinLines(preferredTermLines);
  const termCandidates = termLines.map((line, index) =>
    cleanText(termLines.slice(0, index + 1).map(item => lineText(item.items)).join(' '))
  );
  const definitionEn = joinLines(definitionLines);
  if (!wordEn || !definitionEn || isIgnoredLine(wordEn)) return null;
  return { wordEn, mainTerm, termCandidates, definitionEn };
}

function parseEntries(lines) {
  const blocks = [];
  let current = [];
  let termDone = false;
  let skipDate = false;
  const finishBlock = () => {
    if (current.length) blocks.push(current);
    current = [];
    termDone = false;
  };
  for (const line of lines) {
    const text = lineText(line.items);
    if (!text || isIgnoredLine(text)) continue;
    if (skipDate) {
      skipDate = false;
      if (DATE_PATTERN.test(text)) continue;
    }
    const statusWithDate = text.match(/^NATO Agreed\s+(\d{4}-\d{2}-\d{2})$/);
    if (text === 'NATO Agreed' || statusWithDate) {
      finishBlock();
      skipDate = !statusWithDate;
      continue;
    }
    if (!current.length && DATE_PATTERN.test(text)) continue;
    const termLine = hasTermFont(line.items);
    if (termLine && current.length && termDone) finishBlock();
    current.push(line);
    if (!termLine && !isTermMetadataText(text)) termDone = true;
  }
  finishBlock();
  return blocks.map(blockToEntry).filter(Boolean);
}

function normalizeTerm(value) {
  return cleanText(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function preferredTermName(definitionEn) {
  const match = String(definitionEn || '').match(/^(?:\([^)]*\)\s*)*Preferred term:\s*(.+?)\.?$/i);
  return match ? match[1].trim() : null;
}

function entryKey(entry) {
  return cleanText(entry.wordEn + ' ' + entry.definitionEn)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function dedupeEntries(entries) {
  const definitions = new Map();
  for (const entry of entries) {
    if (preferredTermName(entry.definitionEn)) continue;
    for (const term of entry.termCandidates || [entry.mainTerm, entry.wordEn]) {
      const key = normalizeTerm(term);
      if (key && !definitions.has(key)) definitions.set(key, entry.definitionEn);
    }
  }
  const unique = new Map();
  for (const entry of entries) {
    const preferred = preferredTermName(entry.definitionEn);
    const resolved = preferred && definitions.has(normalizeTerm(preferred))
      ? { ...entry, definitionEn: definitions.get(normalizeTerm(preferred)) }
      : entry;
    const key = entryKey(resolved);
    if (key && !unique.has(key)) unique.set(key, resolved);
  }
  return [...unique.values()].sort((a, b) =>
    a.wordEn.localeCompare(b.wordEn, 'en', { sensitivity: 'base' }) ||
    a.definitionEn.localeCompare(b.definitionEn, 'en', { sensitivity: 'base' })
  );
}

function loadPdfJs() {
  const pdfjs = require(path.join(__dirname, 'app/assets/pdf.min.js'));
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(__dirname, 'app/assets/pdf.worker.min.js');
  return pdfjs;
}

async function extractEntries(pdfPath) {
  const pdfjs = loadPdfJs();
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const document = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: pdfjs.VerbosityLevel ? pdfjs.VerbosityLevel.ERRORS : 0
  }).promise;
  const sections = { english: [], french: [] };
  let section = 'skip';
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items.map(item => item.str || '').join(' ');
      if (/ENGLISH ABBREVIATIONS|ABRÉVIATIONS FRANÇAISES/.test(pageText)) {
        section = 'index';
      } else if (pageText.includes('TERMINOLOGY IN FRENCH')) {
        section = 'french';
      } else if (pageText.includes('TERMINOLOGY IN ENGLISH')) {
        section = 'english';
      }
      if (section === 'english' || section === 'french') {
        const columns = splitColumns(getLines(content));
        const englishColumn = section === 'english' ? columns.left : columns.right;
        sections[section].push(...englishColumn);
      }
      if (page.cleanup) page.cleanup();
    }
  } finally {
    await document.destroy();
  }
  return dedupeEntries([...parseEntries(sections.english), ...parseEntries(sections.french)]);
}

function parseModelJson(content) {
  const text = String(content || '').trim();
  if (!text) throw new Error('Empty response from translation API');
  const withoutFence = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const candidates = [withoutFence];
  const arrayStart = withoutFence.indexOf('[');
  const arrayEnd = withoutFence.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(withoutFence.slice(arrayStart, arrayEnd + 1));
  const objectStart = withoutFence.indexOf('{');
  const objectEnd = withoutFence.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(withoutFence.slice(objectStart, objectEnd + 1));
  let lastError;
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('Translation API returned invalid JSON: ' + (lastError ? lastError.message : text.slice(0, 200)));
}

function validateTranslatedItem(item) {
  if (!item || typeof item !== 'object') throw new Error('Invalid translated entry');
  const result = {};
  for (const field of ['word', 'fa', 'faMore', 'ps', 'psMore']) {
    if (typeof item[field] !== 'string' || !item[field].trim()) {
      throw new Error('Missing translated field: ' + field);
    }
    result[field] = item[field].trim();
  }
  for (const field of ['examples', 'psExamples']) {
    if (!Array.isArray(item[field]) || item[field].length !== 3 || item[field].some(value => typeof value !== 'string' || !value.trim())) {
      throw new Error('Expected exactly three examples in: ' + field);
    }
    result[field] = item[field].map(value => value.trim());
  }
  return result;
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function fetchWithRetry(url, options, retries = 3) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const response = await fetch(url, options);
      if (response.status === 429 || response.status >= 500) {
        const error = new Error('Translation API HTTP ' + response.status);
        error.status = response.status;
        throw error;
      }
      if (!response.ok) {
        const body = await response.text();
        const error = new Error('Translation API HTTP ' + response.status + ': ' + body.slice(0, 500));
        error.status = response.status;
        throw error;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt + 1 >= retries || (error.status && error.status !== 429 && error.status < 500)) break;
      await sleep(error.status === 429 ? 60000 : 1000 * (attempt + 1));
    }
  }
  throw lastError;
}

async function translateBatch(batch, apiKey, settings) {
  const url = settings.apiUrl || 'https://api.mistral.ai/v1/chat/completions';
  const model = settings.model || 'mistral-large-latest';
  const systemPrompt = [
    'You are a precise military terminology translator.',
    'For each input entry, return a JSON array with exactly the same length and order.',
    'Each array item must have exactly these keys: word, fa, faMore, examples, ps, psMore, psExamples.',
    'word: Persian (Dari) translation of the English term.',
    'fa: Persian translation of the English definition.',
    'faMore: concise additional Persian information related to the term; do not repeat fa.',
    'examples: exactly 3 Persian sentences using the Persian term from word correctly.',
    'ps: Pashto translation of the English definition.',
    'psMore: concise additional Pashto information related to the term; do not repeat ps.',
    'psExamples: exactly 3 Pashto sentences using the Pashto equivalent of the English term correctly.',
    'Use accurate military terminology and do not invent facts. Return JSON only, without markdown.'
  ].join('\n');
  const input = batch.map((entry, index) => ({
    index,
    term: entry.wordEn,
    definition: entry.definitionEn
  }));
  const response = await fetchWithRetry(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + apiKey
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 8000,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify(input) }
      ]
    })
  });
  const payload = await response.json();
  const message = payload && payload.choices && payload.choices[0] && payload.choices[0].message;
  let content = message && message.content;
  if (Array.isArray(content)) content = content.map(part => part.text || '').join('');
  const parsed = parseModelJson(content);
  const items = Array.isArray(parsed) ? parsed : parsed.entries || parsed.results || parsed.data;
  if (!Array.isArray(items) || items.length !== batch.length) {
    throw new Error('Translation API returned ' + (Array.isArray(items) ? items.length : 'no') + ' entries for a batch of ' + batch.length);
  }
  return items.map(validateTranslatedItem);
}

function loadCheckpoint(checkpointPath) {
  const translated = new Map();
  if (!fs.existsSync(checkpointPath)) return translated;
  const lines = fs.readFileSync(checkpointPath, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch (error) {
      throw new Error('Invalid checkpoint line ' + (index + 1) + ': ' + error.message);
    }
    if (record && record.key && record.data) translated.set(record.key, validateTranslatedItem(record.data));
  });
  return translated;
}

function appendCheckpoint(checkpointPath, records) {
  if (!records.length) return;
  fs.appendFileSync(checkpointPath, records.map(record => JSON.stringify(record)).join('\n') + '\n', 'utf8');
}

function parseArgs(argv) {
  const args = {
    output: DEFAULT_OUTPUT,
    startId: DEFAULT_START_ID,
    batchSize: DEFAULT_BATCH_SIZE,
    apiUrl: process.env.MISTRAL_API_URL || '',
    model: process.env.MISTRAL_MODEL || ''
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (argument === '--help' || argument === '-h') {
      args.help = true;
    } else if (argument === '--extract-only') {
      args.extractOnly = true;
    } else if (argument === '--pdf') {
      args.pdf = value;
      index += 1;
    } else if (argument === '--output') {
      args.output = value;
      index += 1;
    } else if (argument === '--start-id') {
      args.startId = Number(value);
      index += 1;
    } else if (argument === '--batch-size') {
      args.batchSize = Number(value);
      index += 1;
    } else if (argument === '--limit') {
      args.limit = Number(value);
      index += 1;
    } else if (argument === '--api-url') {
      args.apiUrl = value;
      index += 1;
    } else if (argument === '--model') {
      args.model = value;
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + argument);
    }
  }
  if (!args.help && !args.pdf) throw new Error('Missing required --pdf <file.pdf>');
  if (!Number.isInteger(args.startId) || args.startId < 0) throw new Error('--start-id must be a non-negative integer');
  if (!Number.isInteger(args.batchSize) || args.batchSize < 1) throw new Error('--batch-size must be a positive integer');
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1)) throw new Error('--limit must be a positive integer');
  return args;
}

function usage() {
  return [
    'Usage:',
    '  node translate-glossary.js --pdf book.pdf --output output.json',
    '  node translate-glossary.js --pdf book.pdf --extract-only --output entries.json',
    '',
    'Environment:',
    '  MISTRAL_API_KEY  API key used for translation (required unless --extract-only)',
    '  MISTRAL_MODEL    Optional model name; default mistral-large-latest',
    '  MISTRAL_API_URL  Optional compatible chat-completions endpoint',
    '',
    'Options:',
    '  --start-id N     First output id; default 810',
    '  --batch-size N   Entries per API request; default 5',
    '  --limit N        Process only the first N extracted entries',
    '  --extract-only   Extract English terms and definitions without calling an API'
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  const entries = await extractEntries(path.resolve(args.pdf));
  const selected = args.limit ? entries.slice(0, args.limit) : entries;
  console.log('Extracted ' + entries.length + ' unique entries; selected ' + selected.length);
  const outputPath = path.resolve(args.output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  if (args.extractOnly) {
    fs.writeFileSync(outputPath, JSON.stringify(selected, null, 2) + '\n', 'utf8');
    console.log('Wrote ' + outputPath);
    return;
  }
  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) throw new Error('Set MISTRAL_API_KEY before running translation');
  const checkpointPath = outputPath + '.checkpoint.jsonl';
  const translated = loadCheckpoint(checkpointPath);
  const pending = selected.filter(entry => !translated.has(entryKey(entry)));
  console.log('Checkpoint contains ' + translated.size + ' entries; ' + pending.length + ' remaining');
  for (let offset = 0; offset < pending.length; offset += args.batchSize) {
    const batch = pending.slice(offset, offset + args.batchSize);
    const results = await translateBatch(batch, apiKey, args);
    const records = batch.map((entry, index) => ({ key: entryKey(entry), data: results[index] }));
    appendCheckpoint(checkpointPath, records);
    records.forEach(record => translated.set(record.key, record.data));
    console.log('Translated ' + Math.min(offset + args.batchSize, pending.length) + '/' + pending.length);
  }
  const finalEntries = selected.map((entry, index) => {
    const data = translated.get(entryKey(entry));
    if (!data) throw new Error('Missing translated entry: ' + entry.wordEn);
    return { id: args.startId + index, ...data };
  });
  fs.writeFileSync(outputPath, JSON.stringify(finalEntries, null, 2) + '\n', 'utf8');
  console.log('Wrote ' + finalEntries.length + ' entries to ' + outputPath);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = {
  cleanText,
  lineText,
  joinLines,
  getLines,
  splitColumns,
  parseEntries,
  entryKey,
  dedupeEntries,
  extractEntries,
  parseModelJson,
  validateTranslatedItem,
  parseArgs,
  translateBatch
};
