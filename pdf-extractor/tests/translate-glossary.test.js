const assert = require('assert');
const translator = require('../translate-glossary.js');

function makeLine(text, fontName = 'g_d0_f2', y = 600, x = 72) {
  return {
    y,
    items: [{ str: text, fontName, transform: [1, 0, 0, 1, x, y] }]
  };
}

function validItem() {
  return {
    word: 'اصطلاح',
    fa: 'تعریف فارسی',
    faMore: 'توضیح اضافی فارسی',
    examples: ['جملۀ یک', 'جملۀ دو', 'جملۀ سه'],
    ps: 'تعریف پشتو',
    psMore: 'توضیح اضافی پشتو',
    psExamples: ['جملۀ یک', 'جملۀ دو', 'جملۀ سه']
  };
}

async function main() {
  assert.strictEqual(translator.lineText([
    { str: 'abeam' },
    { str: ', adj.' }
  ]), 'abeam, adj.');

  const lines = [
    makeLine('host-nation post', 'g_d0_f1', 600),
    makeLine('[derived from: MC 0216]', 'g_d0_f2', 580),
    makeLine('HN post', 'g_d0_f1', 560),
    makeLine('(admitted)', 'g_d0_f2', 540),
    makeLine('[MC 0216]', 'g_d0_f2', 520),
    makeLine('A post in a peacetime establishment.', 'g_d0_f2', 500),
    makeLine('NATO Agreed', 'g_d0_f2', 480),
    makeLine('2022-02-16', 'g_d0_f2', 460),
    makeLine('HN post', 'g_d0_f1', 440),
    makeLine('(admitted)', 'g_d0_f2', 420),
    makeLine('Preferred term: host-nation post.', 'g_d0_f2', 400),
    makeLine('hoist', 'g_d0_f1', 380),
    makeLine('In helicopters, the mechanism.', 'g_d0_f2', 360),
    makeLine('NATO Agreed', 'g_d0_f2', 340),
    makeLine('1982-03-01', 'g_d0_f2', 320)
  ];
  const parsed = translator.parseEntries(lines);
  assert.strictEqual(parsed.length, 3);
  const resolved = translator.dedupeEntries(parsed);
  assert.strictEqual(resolved.length, 3);
  const admitted = resolved.find(entry => entry.wordEn === 'HN post');
  assert(admitted && admitted.definitionEn.includes('A post in a peacetime establishment.'));

  const wrappedLines = [
    makeLine('chemical, biological, radiological and', 'g_d0_f1', 600),
    makeLine('nuclear collective protection', 'g_d0_f1', 580),
    makeLine('CBRN COLPRO', 'g_d0_f1', 560),
    makeLine('The measures and protective equipment.', 'g_d0_f2', 540),
    makeLine('NATO Agreed', 'g_d0_f2', 520),
    makeLine('2015-12-14', 'g_d0_f2', 500),
    makeLine('CBRN collective protection (admitted)', 'g_d0_f1', 480),
    makeLine('Preferred term: chemical, biological,', 'g_d0_f2', 460),
    makeLine('radiological and nuclear collective protection.', 'g_d0_f2', 440)
  ];
  const wrapped = translator.dedupeEntries(translator.parseEntries(wrappedLines));
  const preferred = wrapped.find(entry => entry.wordEn === 'chemical, biological, radiological and nuclear collective protection');
  const alias = wrapped.find(entry => entry.wordEn === 'CBRN collective protection (admitted)');
  assert(preferred && preferred.definitionEn.includes('The measures and protective equipment.'));
  assert(alias && alias.definitionEn.includes('The measures and protective equipment.'));

  const parsedJson = translator.parseModelJson('```json\n[' + JSON.stringify(validItem()) + ']\n```');
  assert.strictEqual(parsedJson.length, 1);
  assert.strictEqual(parsedJson[0].word, 'اصطلاح');
  assert.throws(() => translator.validateTranslatedItem({ ...validItem(), examples: ['one'] }), /exactly three/);

  const args = translator.parseArgs(['--pdf', 'book.pdf']);
  assert.strictEqual(args.startId, 810);
  assert.strictEqual(args.batchSize, 5);
  assert.throws(() => translator.parseArgs([]), /Missing required/);

  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify([validItem()]) } }] })
  });
  try {
    const result = await translator.translateBatch([{ wordEn: 'test', definitionEn: 'definition' }], 'test-key', {});
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].ps, 'تعریف پشتو');
  } finally {
    global.fetch = originalFetch;
  }

  console.log('ALL TRANSLATOR TESTS PASSED');
}

main().catch(error => {
  console.error(error.stack);
  process.exit(1);
});
