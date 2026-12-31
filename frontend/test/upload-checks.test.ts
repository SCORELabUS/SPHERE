import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retrievePricingFromYaml } from 'pricing4ts';

import {
  MAX_ZIP_BYTES,
  PRICING_FILE_CHECKS,
  checkPricingYaml,
  checkZipFile,
  collectionZipSphereResults,
  pricingSphereResults,
  uploadFailureOf,
} from '../src/modules/core/utils/upload-checks.ts';
import {
  COLLECTION_ZIP_CHECKS,
  ChecklistRun,
  pricingUploadChecks,
  runCollectionZipUpload,
  runPricingUpload,
  type ChecklistState,
  type ChecklistUpdate,
} from '../src/modules/core/utils/upload-checklist-run.ts';

const PRICING = `saasName: Petclinic
syntaxVersion: "3.1"
version: "2024"
createdAt: "2024-01-15"
currency: USD
features:
  visits:
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
    expression: pricingContext.features.visits
  pets:
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
    expression: pricingContext.features.pets && pricingContext.usageLimits.maxPets > subscriptionContext.maxPets
usageLimits:
  maxPets:
    valueType: NUMERIC
    defaultValue: 2
    unit: pet
    type: NON_RENEWABLE
    trackable: true
    linkedFeatures:
      - pets
plans:
  BASIC:
    price: 0
    unit: user/month
    features: null
  GOLD:
    price: 10
    unit: user/month
    features:
      visits:
        value: true
addOns:
  extraPets:
    price: 2
    unit: user/month
    availableFor: [BASIC]
    usageLimitsExtensions:
      maxPets:
        value: 5
`;

/** One broken copy of the pricing per part of the file, with the check that must fail. */
const BROKEN: Record<string, string> = {
  syntax: PRICING.replace('saasName: Petclinic', 'saasName: [Petclinic'),
  general: PRICING.replace('currency: USD', 'currency: 12'),
  features: PRICING.replace('valueType: BOOLEAN', 'valueType: BOOL'),
  usageLimits: PRICING.replace('      - pets', '      - ghost'),
  plans: PRICING.replace('      visits:\n        value: true', '      ghost:\n        value: true'),
  addOns: PRICING.replace('availableFor: [BASIC]', 'availableFor: [PLATINUM]'),
};

const statuses = (results: { id: string; status: string }[]) =>
  Object.fromEntries(results.map(result => [result.id, result.status]));

function parserVerdict(text: string): { ok: boolean; error: string | null } {
  try {
    retrievePricingFromYaml(text);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

test('a valid pricing passes every check of the file, with what each part holds', () => {
  const report = checkPricingYaml(PRICING);
  assert.equal(report.error, null);
  assert.equal(report.pricing?.saasName, 'Petclinic');
  assert.deepEqual(report.results.map(result => result.id), PRICING_FILE_CHECKS.map(check => check.id));
  assert.ok(report.results.every(result => result.status === 'passed'));
  const detail = Object.fromEntries(report.results.map(result => [result.id, result.detail]));
  assert.equal(detail.general, 'Petclinic · 2024 · USD');
  assert.equal(detail.features, '2 features');
  assert.equal(detail.usageLimits, '1 usage limit');
  assert.equal(detail.plans, '2 plans');
  assert.equal(detail.addOns, '1 add-on');
});

for (const [failing, text] of Object.entries(BROKEN)) {
  test(`a pricing broken in ${failing} fails that check: the earlier ones pass and the later ones never run`, () => {
    const report = checkPricingYaml(text);
    const verdict = parserVerdict(text);
    assert.equal(verdict.ok, false, 'the fixture must be refused by pricing4ts');
    // The upload forms' gate is unchanged: pricing4ts decides, with its own words.
    assert.equal(report.pricing, null);
    assert.equal(report.error, verdict.error);

    const order = PRICING_FILE_CHECKS.map(check => check.id);
    const at = order.indexOf(failing);
    const byId = statuses(report.results);
    order.forEach((id, index) =>
      assert.equal(byId[id], index < at ? 'passed' : index === at ? 'failed' : 'skipped', `${id} when ${failing} is broken`)
    );
    assert.equal(report.results[at].message, verdict.error);
  });
}

test('an empty file and a document that is not a map fail the document check with a plain explanation', () => {
  for (const text of ['', '   \n# nothing here\n', '- a\n- b\n', 'just text']) {
    const report = checkPricingYaml(text);
    assert.equal(report.pricing, null, JSON.stringify(text));
    assert.equal(report.error, parserVerdict(text).error);
    assert.deepEqual(statuses(report.results).syntax, 'passed');
    const document = report.results.find(result => result.id === 'document')!;
    assert.equal(document.status, 'failed');
    assert.match(document.message!, /empty|map of fields/);
  }
});

test('the checks never accept what pricing4ts refuses, nor refuse what it accepts', () => {
  const samples = [PRICING, ...Object.values(BROKEN), '', 'saasName: x', PRICING.replace(/^addOns:[\s\S]*$/m, 'addOns: null\n')];
  for (const text of samples) {
    const report = checkPricingYaml(text);
    const verdict = parserVerdict(text);
    assert.equal(report.pricing !== null, verdict.ok);
    assert.equal(report.results.some(result => result.status === 'failed'), !verdict.ok);
  }
});

test("SPHERE's checks come from its answer: the status names the failing check", () => {
  assert.deepEqual(statuses(pricingSphereResults(null)), { upload: 'passed', permission: 'passed', version: 'passed', data: 'passed', saved: 'passed' });

  const forbidden = pricingSphereResults({ status: 403, message: 'PERMISSION ERROR: You cannot create pricings here' });
  assert.deepEqual(statuses(forbidden), { upload: 'passed', permission: 'failed', version: 'skipped', data: 'skipped', saved: 'skipped' });
  assert.equal(forbidden[1].message, 'You cannot create pricings here');

  const taken = pricingSphereResults({ status: 409, message: 'CONFLICT: Petclinic version 2024 already exists.' });
  assert.deepEqual(statuses(taken), { upload: 'passed', permission: 'passed', version: 'failed', data: 'skipped', saved: 'skipped' });
  assert.equal(taken[2].message, 'Petclinic version 2024 already exists.');

  // Any other error does not tell which earlier check SPHERE got through.
  const broken = pricingSphereResults({ status: 500, message: '' });
  assert.deepEqual(statuses(broken), { upload: 'passed', permission: 'skipped', version: 'skipped', data: 'skipped', saved: 'failed' });
  assert.equal(broken[4].message, 'SPHERE did not accept the upload (HTTP 500).');

  const offline = pricingSphereResults(uploadFailureOf(new TypeError('Failed to fetch')));
  assert.deepEqual(statuses(offline), { upload: 'failed', permission: 'skipped', version: 'skipped', data: 'skipped', saved: 'skipped' });
  assert.match(offline[0].message!, /could not be reached \(Failed to fetch\)/);

  assert.deepEqual(uploadFailureOf(Object.assign(new Error('nope'), { status: 422 })), { status: 422, message: 'nope' });
});

test('a ZIP must be a .zip within the size SPHERE accepts', () => {
  assert.deepEqual(checkZipFile({ name: 'pricings.ZIP', size: 2048 }), { id: 'zip', status: 'passed', detail: '2 KB' });
  assert.equal(checkZipFile({ name: 'pricings.zip', size: MAX_ZIP_BYTES }).status, 'passed');
  const big = checkZipFile({ name: 'pricings.zip', size: MAX_ZIP_BYTES + 1 });
  assert.equal(big.status, 'failed');
  assert.match(big.message!, /accepts up to 2\.0 MB/);
  assert.equal(checkZipFile({ name: 'pricing.yml', size: 10 }).status, 'failed');
});

test('the pricings a ZIP could not add are listed with why, even from an answer without messages', () => {
  assert.deepEqual(statuses(collectionZipSphereResults(null)), { upload: 'passed', permission: 'passed', collection: 'passed', pricings: 'passed' });
  const partial = collectionZipSphereResults(null, [
    { name: 'invalid/invalid.yml', error: 'missed comma between flow collection entries (1:10)' },
    { name: 'old/pricing.yml', error: {} },
  ]);
  const pricings = partial.find(result => result.id === 'pricings')!;
  assert.equal(pricings.status, 'warning');
  assert.equal(pricings.message, '2 pricings of the ZIP could not be added.');
  assert.deepEqual(pricings.items, [
    { name: 'invalid/invalid.yml', message: 'missed comma between flow collection entries (1:10)' },
    { name: 'old/pricing.yml', message: undefined },
  ]);
  assert.deepEqual(statuses(collectionZipSphereResults({ status: 403, message: 'PERMISSION ERROR: no' })), {
    upload: 'passed', permission: 'failed', collection: 'skipped', pricings: 'skipped',
  });
  assert.deepEqual(statuses(collectionZipSphereResults({ status: 409, message: 'CONFLICT: taken' })), {
    upload: 'passed', permission: 'passed', collection: 'failed', pricings: 'skipped',
  });
});

// ------------------------------------------------------------------ runs

function harness() {
  const box: { state: ChecklistState | null; history: ChecklistState[] } = { state: null, history: [] };
  const update: ChecklistUpdate = recipe => {
    box.state = recipe(box.state);
    if (box.state) box.history.push(box.state);
  };
  return { box, run: new ChecklistRun(update) };
}

const fileOf = (text: string, name = 'petclinic.yml') => ({ name, size: text.length, text: async () => text });
const checkStatus = (state: ChecklistState | null, id: string) => state?.checks.find(check => check.id === id)?.status;

test('a pricing upload checks the file, sends exactly what the flow builds, and ends passed with its next step', async () => {
  const { box, run } = harness();
  run.start({ title: 'Uploading', subject: 'petclinic.yml', checks: pricingUploadChecks({ readsFile: true }) });
  const sent: string[] = [];
  const outcome = await runPricingUpload(run, {
    file: fileOf(PRICING),
    upload: async (pricing, text) => {
      // Nothing of SPHERE's has passed while the request is out.
      assert.equal(checkStatus(box.state, 'upload'), 'running');
      assert.equal(checkStatus(box.state, 'saved'), 'pending');
      sent.push(`${pricing.saasName}@${pricing.version}`, text);
      return { slug: 'petclinic' };
    },
    success: (created, pricing) => ({ summary: `${pricing.saasName} is published.`, done: { label: 'Continue' } }),
  });
  assert.deepEqual(outcome.ok && outcome.value, { slug: 'petclinic' });
  assert.deepEqual(sent, ['Petclinic@2024', PRICING]);
  assert.equal(box.state?.phase, 'passed');
  assert.equal(box.state?.summary, 'Petclinic is published.');
  assert.equal(box.state?.done?.label, 'Continue');
  assert.ok(box.state?.checks.every(check => check.status === 'passed'));
  // The checks filled in one after the other: each one showed as running before the next.
  const order = box.state!.checks.map(check => check.id);
  const firstRunning = order.map(id => box.history.findIndex(state => checkStatus(state, id) === 'running'));
  assert.deepEqual([...firstRunning].sort((a, b) => a - b), firstRunning);
});

test('a file the forms refused is never uploaded, and the parser error is returned word for word', async () => {
  const { box, run } = harness();
  run.start({ title: 'Uploading', checks: pricingUploadChecks({ readsFile: true }) });
  let uploads = 0;
  const outcome = await runPricingUpload(run, {
    file: fileOf(BROKEN.plans),
    upload: async () => uploads++,
    success: () => ({ summary: '', done: { label: 'Continue' } }),
    invalidFileSummary: 'The uploaded file is not a valid Pricing2Yaml file.',
  });
  assert.equal(uploads, 0);
  assert.deepEqual(outcome, { ok: false, stage: 'file', error: parserVerdict(BROKEN.plans).error });
  assert.equal(box.state?.phase, 'failed');
  assert.equal(box.state?.summary, 'The uploaded file is not a valid Pricing2Yaml file.');
  assert.equal(box.state?.done, undefined);
  assert.equal(checkStatus(box.state, 'plans'), 'failed');
  for (const id of ['addOns', 'upload', 'permission', 'version', 'saved']) assert.equal(checkStatus(box.state, id), 'skipped');
});

test("a flow's own checks run before the upload, and answering no cancels it", async () => {
  const { box, run } = harness();
  run.start({
    title: 'Adding a version',
    checks: pricingUploadChecks({ readsFile: false, preflightChecks: [{ id: 'name', label: 'Same name', group: 'file' }] }),
  });
  let uploads = 0;
  const running = runPricingUpload(run, {
    text: PRICING,
    preflight: async (_pricing, checks) =>
      (await checks.ask('name', { message: 'Named Petclinic, not Clinic.', text: 'Add it anyway?', confirmLabel: 'Add anyway', cancelLabel: 'Cancel' }))
        ? undefined
        : { stop: 'cancelled' },
    upload: async () => uploads++,
    success: () => ({ summary: '', done: { label: 'Done' } }),
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(box.state?.phase, 'attention');
  assert.equal(box.state?.question?.text, 'Add it anyway?');
  assert.equal(checkStatus(box.state, 'name'), 'warning');
  run.answer(false);
  const outcome = await running;
  assert.equal(uploads, 0);
  assert.equal(outcome.ok, false);
  assert.equal(box.state?.phase, 'cancelled');
  assert.equal(box.state?.summary, 'Upload cancelled. Nothing was published.');
  assert.equal(checkStatus(box.state, 'upload'), 'skipped');
});

test("SPHERE's refusal marks its check, even one the flow had already checked, and returns the error as thrown", async () => {
  const { box, run } = harness();
  run.start({
    title: 'Adding a version',
    checks: pricingUploadChecks({ readsFile: false, preflightChecks: [{ id: 'version', label: 'Version not published yet', group: 'file' }] }),
  });
  const refusal = Object.assign(new Error('CONFLICT: Petclinic version 2024 already exists.'), { status: 409 });
  const outcome = await runPricingUpload(run, {
    text: PRICING,
    preflight: async (_pricing, checks) => {
      await checks.run('version', () => ({ id: 'version', status: 'passed', detail: '2024' }));
    },
    upload: async () => {
      throw refusal;
    },
    success: () => ({ summary: '', done: { label: 'Done' } }),
  });
  assert.deepEqual(outcome, { ok: false, stage: 'sphere', error: refusal.message, cause: refusal });
  assert.equal(box.state?.phase, 'failed');
  assert.equal(checkStatus(box.state, 'version'), 'failed');
  assert.equal(box.state?.checks.find(check => check.id === 'version')?.message, 'Petclinic version 2024 already exists.');
  assert.equal(checkStatus(box.state, 'permission'), 'passed');
  assert.equal(checkStatus(box.state, 'saved'), 'skipped');
});

test('a run only changes the checklist it started', () => {
  const { box, run } = harness();
  run.start({ title: 'First', checks: pricingUploadChecks({ readsFile: false }) });
  const update: ChecklistUpdate = recipe => {
    box.state = recipe(box.state);
  };
  const later = new ChecklistRun(update);
  later.start({ title: 'Second', checks: pricingUploadChecks({ readsFile: false }) });
  run.finish('failed', 'late');
  assert.equal(box.state?.title, 'Second');
  assert.equal(box.state?.phase, 'running');
});

test('a ZIP with pricings that could not be added asks; keeping it ends passed, deleting it calls discard', async () => {
  for (const keep of [true, false]) {
    const { box, run } = harness();
    run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
    const discarded: string[] = [];
    const running = runCollectionZipUpload(run, {
      file: { name: 'pricings.zip', size: 1000 },
      upload: async () => ({ pricingsWithErrors: [{ name: 'invalid/invalid.yml', error: 'bad indentation' }] }),
      discard: async () => {
        discarded.push('collection');
      },
      done: { label: 'Go to my collections' },
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(box.state?.phase, 'attention');
    assert.equal(box.state?.question?.cancelIsDestructive, true);
    run.answer(keep);
    const outcome = await running;
    assert.deepEqual(outcome.ok && outcome.kept, keep);
    assert.deepEqual(discarded, keep ? [] : ['collection']);
    assert.equal(box.state?.phase, keep ? 'passed' : 'cancelled');
    assert.equal(box.state?.done?.label, 'Go to my collections');
    assert.equal(checkStatus(box.state, 'pricings'), 'warning');
  }
});

/** An upload SPHERE goes on with in the background, settled by the test. */
function backgroundUpload<T>() {
  let settle: (value: T) => void = () => undefined;
  const done = new Promise<T>(resolve => {
    settle = resolve;
  });
  const cancelled: string[] = [];
  return { done, settle: (value: T) => settle(value), cancel: () => cancelled.push('cancel'), cancelled };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('a ZIP added in the background shows its progress, may be left meanwhile, and reports its end', async () => {
  const { box, run } = harness();
  run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
  const upload = backgroundUpload<{ pricingsWithErrors?: { name: string; error: string }[] }>();
  let report: (processed: number, total: number) => void = () => undefined;
  const running = runCollectionZipUpload(run, {
    file: { name: 'pricings.zip', size: 1000 },
    upload: async () => ({ importing: true }),
    follow: (_value, progress) => {
      report = progress;
      return { done: upload.done, cancel: upload.cancel };
    },
    background: { label: 'Keep browsing', note: 'SPHERE is adding the pricings.' },
    discard: async () => {},
    done: { label: 'Go to my collections' },
  });
  await tick();
  // The collection exists; only its pricings are still on their way.
  assert.equal(box.state?.phase, 'running');
  assert.equal(checkStatus(box.state, 'collection'), 'passed');
  assert.equal(checkStatus(box.state, 'pricings'), 'running');
  assert.equal(box.state?.background?.label, 'Keep browsing');
  report(31, 167);
  assert.deepEqual(box.state?.checks.find(check => check.id === 'pricings')?.progress, { done: 31, total: 167 });

  upload.settle({ pricingsWithErrors: [] });
  const outcome = await running;
  assert.equal(outcome.ok && outcome.kept, true);
  assert.equal(box.state?.phase, 'passed');
  assert.equal(box.state?.background, undefined);
  assert.equal(checkStatus(box.state, 'pricings'), 'passed');
  assert.equal(box.state?.checks.find(check => check.id === 'pricings')?.progress, undefined);
});

test('leaving a ZIP added in the background stops following it and never asks', async () => {
  const { box, run } = harness();
  run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
  const upload = backgroundUpload<{ pricingsWithErrors?: { name: string; error: string }[] }>();
  const running = runCollectionZipUpload(run, {
    file: { name: 'pricings.zip', size: 1000 },
    upload: async () => ({}),
    follow: () => ({ done: upload.done, cancel: upload.cancel }),
    background: { label: 'Keep browsing', note: 'SPHERE is adding the pricings.' },
    discard: async () => {},
    done: { label: 'Go to my collections' },
  });
  await tick();
  run.detach();
  const outcome = await running;
  assert.deepEqual(outcome, { ok: true, value: {}, kept: true, inBackground: true });
  assert.deepEqual(upload.cancelled, ['cancel']);
  // The upload ends later: the checklist the user left is not asked anything.
  upload.settle({ pricingsWithErrors: [{ name: 'a/b.yml', error: 'bad' }] });
  await tick();
  assert.equal(box.state?.phase, 'running');
  assert.equal(box.state?.question, undefined);
});

test('a ZIP whose background upload stopped fails the pricings with why, listing the files left out', async () => {
  const { box, run } = harness();
  run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
  const outcome = await runCollectionZipUpload(run, {
    file: { name: 'pricings.zip', size: 1000 },
    upload: async () => ({}),
    follow: () => ({
      done: Promise.resolve({
        stopped: 'You can no longer edit this collection.',
        pricingsWithErrors: [{ name: 'b/2.yml', error: 'Not added: the upload stopped before this file.' }],
      }),
      cancel: () => undefined,
    }),
    discard: async () => {
      throw new Error('never asked');
    },
    done: { label: 'Go to my collections' },
  });
  assert.equal(outcome.ok, true);
  assert.equal(box.state?.phase, 'failed');
  const pricings = box.state?.checks.find(check => check.id === 'pricings');
  assert.equal(pricings?.status, 'failed');
  assert.equal(pricings?.message, 'The upload stopped: You can no longer edit this collection.');
  assert.deepEqual(pricings?.items?.map(item => item.name), ['b/2.yml']);
  assert.equal(box.state?.done?.label, 'Go to my collections');
});

test('an answer with nothing to follow (an API that waited) is reported as before', async () => {
  const { box, run } = harness();
  run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
  const outcome = await runCollectionZipUpload(run, {
    file: { name: 'pricings.zip', size: 1000 },
    upload: async () => ({ pricingsWithErrors: [] }),
    follow: () => null,
    background: { label: 'Keep browsing', note: '' },
    discard: async () => {},
    done: { label: 'Go to my collections' },
  });
  assert.equal(outcome.ok && !('inBackground' in outcome && outcome.inBackground), true);
  assert.equal(box.state?.phase, 'passed');
  assert.ok(!box.history.some(state => state.background));
});

test('a ZIP that is too big is never sent', async () => {
  const { box, run } = harness();
  run.start({ title: 'Creating a collection', checks: COLLECTION_ZIP_CHECKS });
  let uploads = 0;
  const outcome = await runCollectionZipUpload(run, {
    file: { name: 'pricings.zip', size: MAX_ZIP_BYTES * 2 },
    upload: async () => {
      uploads++;
      return {};
    },
    discard: async () => {},
    done: { label: 'Go to my collections' },
  });
  assert.equal(uploads, 0);
  assert.equal(outcome.ok, false);
  assert.equal(box.state?.phase, 'failed');
  assert.equal(checkStatus(box.state, 'zip'), 'failed');
  assert.equal(checkStatus(box.state, 'upload'), 'skipped');
});

test('a structural warning requires a choice and can continue publishing', async () => {
  const { box, run } = harness();
  run.start({ title: 'Uploading', checks: pricingUploadChecks({ readsFile: false }) });
  const text = PRICING.replace('pricingContext.features.visits', 'true || pricingContext.features.visits');
  let uploads = 0;
  const outcome = runPricingUpload(run, {
    text,
    upload: async () => ++uploads,
    success: () => ({ summary: 'Published', done: { label: 'Continue' } }),
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(uploads, 0);
  assert.equal(box.state?.phase, 'attention');
  assert.equal(box.state?.question?.confirmLabel, 'Publish anyway');
  assert.equal(box.state?.checks.find(check => check.id === 'enforceability')?.items?.[0]?.name, 'features.visits.expression');
  run.answer(true);
  assert.equal((await outcome).ok, true);
  assert.equal(uploads, 1);
  assert.equal(checkStatus(box.state, 'enforceability'), 'warning');
});

test('consistency errors mark the data row and skip saving', () => {
  const failure = Object.assign(new Error('Invalid'), {
    status: 422,
    pricingIssues: [{ path: 'plans.BASIC.usageLimits.maxPets', message: 'Enable pets or set the limit to 0.' }],
  });
  const results = pricingSphereResults(uploadFailureOf(failure));
  assert.deepEqual(statuses(results), { upload: 'passed', permission: 'passed', version: 'passed', data: 'failed', saved: 'skipped' });
  assert.equal(results.find(check => check.id === 'data')?.items?.[0]?.name, 'plans.BASIC.usageLimits.maxPets');
});

test('inferred rules pass the publishing checklist without a confirmation', async () => {
  const { box, run } = harness();
  run.start({ title: 'Uploading', checks: pricingUploadChecks({ readsFile: false }) });
  const text = PRICING.replace(/^    expression: .*\n/gm, '');
  const outcome = runPricingUpload(run, {
    text,
    upload: async () => 1,
    success: () => ({ summary: 'Published', done: { label: 'Continue' } }),
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(checkStatus(box.state, 'enforceability'), 'passed');
  assert.equal(box.history.some(state => state.phase === 'attention'), false);
  assert.deepEqual(box.state?.checks.find(c => c.id === 'enforceability')?.items?.map(i => i.name), ['visits', 'pets']);
  assert.equal((await outcome).ok, true);
});
