import { readFileSync } from 'fs';
import path from 'path';
import { retrievePricingFromText } from 'pricing4ts/server';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { PatchError } from '../../main/services/orbit/orbitEditorPatch';
import { buildPricingYaml, DESIGN_LIMITS } from '../../main/services/orbit/orbitPricingDesign';
import { reviewAsText, reviewPricing } from '../../main/services/orbit/orbitPricingReview';

// The CCSIM pricing of the article, as ORBIT's model would describe it.
const CCSIM = {
  saasName: 'CCSIM',
  currency: 'EUR',
  annualDiscount: 0.2,
  features: [
    { name: 'simulation', description: 'Simulate the cost of cloud components' },
    { name: 'logFiltering', description: 'Advanced log filtering', type: 'INFORMATION' },
    { name: 'cicdIntegration', description: 'Run simulations from CI/CD', type: 'INTEGRATION' },
    { name: 'mobileSimulation', description: 'Simulate mobile apps' },
  ],
  usageLimits: [
    { name: 'maxProjects', description: 'Projects', unit: 'project', linkedFeature: 'simulation' },
    { name: 'maxRuns', description: 'Runs a month', unit: 'run', perMonth: true, linkedFeature: 'simulation' },
  ],
  plans: [
    { name: 'BASIC', description: 'Small teams', price: 99, unit: 'month', features: ['simulation'], usageLimits: { maxProjects: 3, maxRuns: 100 } },
    { name: 'PRO', description: 'Growing teams', price: 239, unit: 'month', features: ['simulation', 'logFiltering'], usageLimits: { maxProjects: 10, maxRuns: 1000 } },
    {
      name: 'ENTERPRISE',
      description: 'Large companies',
      price: 469,
      unit: 'month',
      features: ['simulation', 'logFiltering', 'cicdIntegration'],
      usageLimits: { maxProjects: null, maxRuns: null },
    },
  ],
  addOns: [
    { name: 'mobile', description: 'Mobile simulation', price: 49, unit: 'month', features: ['mobileSimulation'] },
    { name: 'extraProject', description: 'One more project', price: 3, unit: 'project/month', availableFor: ['BASIC', 'PRO'], usageLimitsExtensions: { maxProjects: 1 } },
    { name: 'additionalMobileApp', description: 'One more mobile app', price: 2, unit: 'app/month', dependsOn: ['mobile'], usageLimitsExtensions: { maxRuns: 50 } },
  ],
};

const TODAY = '2026-12-14';

function build(design: unknown): string {
  return buildPricingYaml(design, TODAY);
}

function expectError(design: unknown, message: RegExp) {
  expect(() => build(design)).toThrow(PatchError);
  expect(() => build(design)).toThrow(message);
}

function withChange(change: (design: any) => void) {
  const design = structuredClone(CCSIM);
  change(design);
  return design;
}

describe('ORBIT pricing design: writing a design as Pricing2Yaml', () => {
  it('writes a design that pricing4ts accepts, with the syntax and defaults right', () => {
    const yaml = build(CCSIM);
    const pricing = retrievePricingFromText(yaml);
    const document = YAML.parse(yaml);

    expect(document).toMatchObject({ saasName: 'CCSIM', syntaxVersion: '3.1', version: '1.0', createdAt: TODAY, currency: 'EUR' });
    expect(document.billing).toEqual({ monthly: 1, annual: 0.8 });
    // Off by default, and each plan names what it gives, so the editor's linter finds no feature or limit unused.
    expect(document.features.simulation).toMatchObject({ valueType: 'BOOLEAN', defaultValue: false, type: 'DOMAIN' });
    expect(document.features.cicdIntegration).toMatchObject({ type: 'INTEGRATION', integrationType: 'API' });
    expect(document.plans.BASIC.features).toEqual({ simulation: { value: true } });
    expect(document.plans.PRO.features).toEqual({ simulation: { value: true }, logFiltering: { value: true } });
    // Limits are 0 by default; null is unlimited.
    expect(document.usageLimits.maxProjects).toMatchObject({ defaultValue: 0, type: 'NON_RENEWABLE', trackable: true, linkedFeatures: ['simulation'] });
    expect(document.usageLimits.maxRuns).toMatchObject({ type: 'RENEWABLE', period: { value: 1, unit: 'MONTH' } });
    expect(document.plans.BASIC.usageLimits).toEqual({ maxProjects: { value: 3 }, maxRuns: { value: 100 } });
    expect(yaml).toContain('value: .inf');
    // The add-on's feature is in no plan: only the add-on names it.
    expect(Object.values(document.plans).some((plan: any) => plan.features?.mobileSimulation)).toBe(false);
    // An add-on for every plan names none; one for some names them.
    expect(document.addOns.mobile.availableFor).toBeUndefined();
    expect(document.addOns.extraProject.availableFor).toEqual(['BASIC', 'PRO']);
    expect(document.addOns.additionalMobileApp.dependsOn).toEqual(['mobile']);

    expect(Object.keys(pricing.plans!)).toEqual(['BASIC', 'PRO', 'ENTERPRISE']);
    expect(document.plans.ENTERPRISE.usageLimits.maxProjects.value).toBe(Number.POSITIVE_INFINITY);
  });

  it('passes every check of the method, as the article\'s pricing does', () => {
    const review = reviewPricing(retrievePricingFromText(build(CCSIM)));

    expect(review.checks.map(check => [check.id, check.status])).toEqual([
      ['plan-structure', 'pass'],
      ['common-features', 'pass'],
      ['tier-inclusion', 'pass'],
      ['tier-value', 'pass'],
      ['add-on-value', 'pass'],
      ['subscription-consistency', 'pass'],
      ['billing', 'pass'],
      ['feature-coverage', 'pass'],
      // Four features: too few to need tags.
      ['feature-tags', 'skip'],
      ['feature-order', 'pass'],
    ]);
    expect(review.commonFeatures).toEqual(['simulation']);
    expect(review.keyFeatures).toEqual([
      { feature: 'logFiltering', from: 'PRO' },
      { feature: 'cicdIntegration', from: 'ENTERPRISE' },
      { feature: 'mobileSimulation', from: 'add-on' },
    ]);
    expect(review.growingLimits).toEqual(['maxProjects', 'maxRuns']);
    // BASIC and PRO: 2^3 minus the 2 sets with the app but not mobile = 6 each; ENTERPRISE without extraProject: 3.
    expect(review.configurationSpace).toEqual({ size: 15, exact: true });
    expect(reviewAsText(review)).toContain('Configuration space: 15 subscriptions');
  });

  it('builds a pricing of add-ons only', () => {
    const yaml = build({
      saasName: 'Addons',
      currency: 'usd',
      features: [{ name: 'export', description: 'Export' }, { name: 'audit', description: 'Audit log' }],
      usageLimits: [{ name: 'exports', description: 'Exports', unit: 'export', linkedFeature: 'export' }],
      addOns: [
        { name: 'exporter', price: 5, unit: 'month', features: ['export'], usageLimitsExtensions: { exports: 100 } },
        { name: 'auditor', price: 8, unit: 'month', features: ['audit'] },
      ],
    });
    const document = YAML.parse(yaml);
    const review = reviewPricing(retrievePricingFromText(yaml));

    expect(document.currency).toBe('USD');
    expect(document.plans).toBeUndefined();
    expect(document.billing).toBeUndefined();
    expect(document.usageLimits.exports.defaultValue).toBe(0);
    expect(review.checks.find(check => check.id === 'plan-structure')!.status).toBe('pass');
    // No plan: any non-empty set of add-ons.
    expect(review.configurationSpace).toEqual({ size: 3, exact: true });
  });

  it('keeps a custom price as text and defaults what the model left out', () => {
    const yaml = build(
      withChange(design => {
        design.plans[2].price = 'Contact us';
        design.features[0].type = 'NOT_A_TYPE';
        design.features.push({ name: 'workflows', description: 'Workflows', type: 'automation', automationType: 'weird' });
        delete design.annualDiscount;
        delete design.currency;
      })
    );
    const document = YAML.parse(yaml);

    expect(document.plans.ENTERPRISE.price).toBe('Contact us');
    expect(document.features.simulation.type).toBe('DOMAIN');
    expect(document.features.workflows).toMatchObject({ type: 'AUTOMATION', automationType: 'TASK_AUTOMATION' });
    expect(document.currency).toBe('EUR');
    expect(document.billing).toBeUndefined();
    expect(() => retrievePricingFromText(yaml)).not.toThrow();
  });

  it('says what to fix when the design names something that does not exist', () => {
    expectError(withChange(design => design.plans[0].features.push('phoneSupport')), /plans\[0\]\.features names "phoneSupport", which is not one of the features/);
    expectError(withChange(design => (design.plans[1].usageLimits.seats = 3)), /plans\[1\]\.usageLimits names "seats"/);
    expectError(withChange(design => (design.usageLimits[0].linkedFeature = 'nothing')), /usageLimits\[0\]\.linkedFeature "nothing"/);
    expectError(withChange(design => (design.addOns[0].availableFor = ['GOLD'])), /availableFor names "GOLD", which is not one of the plans/);
    expectError(withChange(design => (design.addOns[2].dependsOn = ['ghost'])), /depends on "ghost", which is not another add-on/);
    expectError(withChange(design => (design.addOns[2].dependsOn = ['additionalMobileApp'])), /depends on "additionalMobileApp"/);
    expectError(withChange(design => (design.addOns[1].usageLimitsExtensions = { maxProjects: 0 })), /must be a positive number/);
  });

  it('refuses designs that cannot make a pricing', () => {
    expectError(null, /must be an object/);
    expectError({ features: [] }, /at least one feature/);
    expectError({ features: [{ name: 'app' }] }, /needs plans, add-ons or both/);
    expectError({ features: [{ name: 'ai' }] }, /features\[0\]\.name "ai" must have at least 3 characters/);
    expectError(withChange(design => (design.saasName = 'X')), /saasName must have at least 3 characters/);
    expectError(withChange(design => design.features.push({ name: 'simulation' })), /two of the feature "simulation"/);
    expectError(withChange(design => (design.addOns[1].name = 'PRO')), /"PRO" is both a plan and an add-on/);
    expectError(withChange(design => (design.addOns[0].features = [])), /addOns\[0\] grants nothing/);
    expectError(withChange(design => (design.features[0].name = '__proto__')), /cannot be used as a name/);
    expectError(withChange(design => (design.plans[0].price = -1)), /plans\[0\]\.price must be a number of at least 0/);
    expectError(withChange(design => (design.plans[0].usageLimits.maxRuns = 'many')), /number of at least 0, or null for unlimited/);
    expectError(withChange(design => delete design.plans[1].usageLimits.maxRuns), /plans\[1\]\.usageLimits has no value for "maxRuns"/);
    expectError(
      withChange(design => (design.plans = Array.from({ length: DESIGN_LIMITS.plans + 1 }, (_, index) => ({ name: `P${index}`, price: index })))),
      /keep it to 10 at most/
    );
  });

  it('groups similar features under tags and writes them in order, whatever order the model gave', () => {
    const yaml = build(
      withChange(design => {
        design.features = [
          { name: 'sso', description: 'Single sign-on', tag: 'Security' },
          { name: 'mobileSimulation', description: 'Simulate mobile apps', tag: 'Simulation' },
          { name: 'emailSupport', description: 'Email support' },
          { name: 'auditLog', description: 'Audit log', tag: ' security ' },
          { name: 'cicdIntegration', description: 'Run from CI/CD', tag: 'Integrations' },
          { name: 'logFiltering', description: 'Log filtering', tag: 'Simulation' },
          { name: 'simulation', description: 'Simulate', tag: 'Simulation' },
          { name: 'roles', description: 'Roles', tag: 'Security' },
        ];
        design.plans[0].features = ['emailSupport', 'simulation', 'roles'];
        design.plans[1].features = ['logFiltering', 'emailSupport', 'simulation', 'roles', 'auditLog'];
        design.plans[2].features = ['sso', 'logFiltering', 'emailSupport', 'simulation', 'roles', 'auditLog', 'cicdIntegration'];
      })
    );
    const document = YAML.parse(yaml);
    // Simulation goes first: it holds the feature with usage limits. A tag of one feature is dropped.
    expect(document.tags).toEqual(['Simulation', 'Security']);
    expect(Object.keys(document).indexOf('tags')).toBe(Object.keys(document).indexOf('features') - 1);
    expect(Object.entries<any>(document.features).map(([name, feature]) => [name, feature.tag])).toEqual([
      ['emailSupport', undefined],
      ['cicdIntegration', undefined],
      ['simulation', 'Simulation'],
      ['logFiltering', 'Simulation'],
      ['mobileSimulation', 'Simulation'],
      ['roles', 'Security'],
      ['auditLog', 'Security'],
      ['sso', 'Security'],
    ]);
    expect(Object.keys(document.plans.PRO.features)).toEqual(['emailSupport', 'simulation', 'logFiltering', 'roles', 'auditLog']);

    const review = reviewPricing(retrievePricingFromText(yaml));
    expect(review.checks.filter(check => check.id.startsWith('feature-')).map(check => check.status)).toEqual(['pass', 'pass', 'pass']);
    expect(review.tags).toEqual([{ tag: 'Simulation', features: 3 }, { tag: 'Security', features: 3 }]);
    expect(review.featureOrder).toBeNull();
    expect(reviewAsText(review)).toContain('Tags: Simulation (3), Security (3)');
  });

  it('leaves a pricing with few features without tags', () => {
    const document = YAML.parse(build(withChange(design => design.features.forEach((feature: any) => (feature.tag = 'Simulation')))));
    expect(document.tags).toBeUndefined();
    expect(document.features.simulation.tag).toBeUndefined();
  });

  it('shortens long descriptions instead of failing', () => {
    const yaml = build(withChange(design => (design.features[0].description = 'x'.repeat(1000))));
    expect(YAML.parse(yaml).features.simulation.description).toHaveLength(DESIGN_LIMITS.descriptionLength);
  });
});

describe('ORBIT pricing review: checks of the method', () => {
  function review(yaml: string) {
    return reviewPricing(retrievePricingFromText(yaml));
  }

  function statusOf(result: ReturnType<typeof review>, id: string) {
    return result.checks.find(check => check.id === id)!;
  }

  it('flags a single plan, and too many', () => {
    const one = review(
      build(
        withChange(design => {
          design.plans = design.plans.slice(0, 1);
          design.addOns = design.addOns.filter((addOn: any) => !addOn.availableFor);
        })
      )
    );
    expect(statusOf(one, 'plan-structure').status).toBe('warn');
    expect(statusOf(one, 'tier-inclusion').status).toBe('skip');

    const five = review(
      build(
        withChange(design => {
          design.plans = [10, 20, 30, 40, 50].map((price, index) => ({
            name: `PLAN${index}`,
            price,
            features: ['simulation'],
            usageLimits: { maxProjects: index + 1, maxRuns: (index + 1) * 10 },
          }));
          design.addOns = design.addOns.filter((addOn: any) => !addOn.availableFor);
        })
      )
    );
    expect(statusOf(five, 'plan-structure')).toMatchObject({ status: 'warn', findings: [{ message: expect.stringContaining('5 plans') }] });
  });

  it('flags a higher plan that loses what the lower one has, or adds nothing', () => {
    const result = review(
      build(
        withChange(design => {
          design.plans[1].features = ['simulation'];
          design.plans[1].usageLimits = { maxProjects: 3, maxRuns: 100 };
          design.plans[2].usageLimits = { maxProjects: 2, maxRuns: null };
        })
      )
    );

    expect(statusOf(result, 'tier-value').findings[0].message).toBe(
      'PRO adds no feature and no higher limit over BASIC, so nothing makes customers upgrade.'
    );
    expect(statusOf(result, 'tier-inclusion')).toMatchObject({
      status: 'warn',
      findings: [{ message: 'ENTERPRISE has a lower maxProjects than PRO.' }, { severity: 'suggestion' }],
    });
  });

  it('flags plans with nothing in common', () => {
    const result = review(
      build({
        saasName: 'Split',
        features: [{ name: 'personalNotes' }, { name: 'teamBoards' }],
        plans: [
          { name: 'PERSONAL', price: 10, features: ['personalNotes'] },
          { name: 'BUSINESS', price: 20, features: ['teamBoards'] },
        ],
      })
    );
    expect(statusOf(result, 'common-features').status).toBe('warn');
    expect(statusOf(result, 'billing').status).toBe('tip');
  });

  it('flags add-ons that give nothing new or can never be bought', () => {
    const result = review(`saasName: Test
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-01-01"
currency: EUR
features:
  core:
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
  extra:
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
plans:
  BASIC:
    price: 10
    unit: month
    features: null
  PRO:
    price: 20
    unit: month
    features:
      extra:
        value: true
addOns:
  sameAsCore:
    price: 1
    unit: month
    features:
      core:
        value: true
  extraForAll:
    price: 2
    unit: month
    features:
      extra:
        value: true
  needsPro:
    availableFor: [BASIC]
    dependsOn: [proOnly]
    price: 3
    unit: month
    features:
      extra:
        value: true
  proOnly:
    availableFor: [PRO]
    price: 4
    unit: month
    features:
      extra:
        value: true
`);

    const value = statusOf(result, 'add-on-value');
    expect(value.status).toBe('warn');
    expect(value.findings.map(finding => finding.message)).toEqual([
      'sameAsCore only gives what its plans already include.',
      'extraForAll is offered with PRO, which already include what it gives.',
      'proOnly only gives what its plans already include.',
    ]);
    expect(statusOf(result, 'subscription-consistency')).toMatchObject({
      status: 'fail',
      findings: [{ severity: 'error', message: 'needsPro can never be bought: no plan offers it together with proOnly, which it depends on.' }],
    });
  });

  it('names the features no plan or add-on includes', () => {
    const document = YAML.parse(build(CCSIM));
    const feature = (defaultValue: unknown, valueType = 'BOOLEAN') => ({ valueType, defaultValue, type: 'DOMAIN' });
    Object.assign(document.features, { search: feature(true), support: feature('Email', 'TEXT'), seats: feature(5, 'NUMERIC') });
    expect(statusOf(review(YAML.stringify(document)), 'feature-coverage')).toMatchObject({ status: 'pass', findings: [] });

    document.features.pdfExport = feature(false);
    expect(statusOf(review(YAML.stringify(document)), 'feature-coverage')).toMatchObject({
      title: 'Every feature is in a plan or an add-on',
      status: 'warn',
      findings: [{ severity: 'warning', message: 'No plan or add-on includes pdfExport, so no customer can have it.' }],
    });

    // A limit on it says how many, not who has it; text and numbers have their own ways of saying no.
    document.usageLimits.maxRuns.linkedFeatures = ['simulation', 'pdfExport'];
    Object.assign(document.features, { phone: feature('None', 'TEXT'), regions: feature(0, 'NUMERIC') });
    const result = review(YAML.stringify(document));
    expect(statusOf(result, 'feature-coverage').findings[0].message).toBe('No plan or add-on includes pdfExport, phone, regions, so no customer can have them.');
    expect(result.unreachableFeatures).toEqual(['pdfExport', 'phone', 'regions']);
    expect(reviewAsText(result).match(/pdfExport, phone, regions/g)).toHaveLength(1);
  });

  it('says which features are out of order, and gives the whole recommended order', () => {
    const document = YAML.parse(build(CCSIM));
    const { simulation, ...others } = document.features;
    document.features = { ...others, simulation };
    const result = review(YAML.stringify(document));
    expect(statusOf(result, 'feature-order')).toMatchObject({
      status: 'tip',
      findings: [{ severity: 'suggestion', message: 'logFiltering (boolean, 2 plans) comes before simulation (usage limit, 3 plans).' }],
    });
    expect(result.featureOrder).toEqual([{ tag: null, features: ['simulation', 'logFiltering', 'cicdIntegration', 'mobileSimulation'] }]);
    expect(statusOf(result, 'feature-tags').status).toBe('skip');
  });

  it('asks for tags when there are many features, and flags the ones that group nothing', () => {
    const document = YAML.parse(build(CCSIM));
    for (let index = 0; index < 6; index++) document.features[`extra${index}`] = { valueType: 'BOOLEAN', defaultValue: false, type: 'DOMAIN' };
    expect(statusOf(review(YAML.stringify(document)), 'feature-tags')).toMatchObject({
      status: 'tip',
      findings: [{ message: expect.stringMatching(/^10 features and no tags/) }],
    });

    document.tags = ['Logs', 'Mobile', 'Empty'];
    document.features.extra0.tag = 'Logs';
    document.features.extra1.tag = 'Logs';
    document.features.mobileSimulation.tag = 'Mobile';
    const tagged = review(YAML.stringify(document));
    expect(statusOf(tagged, 'feature-tags').findings.map(finding => finding.message)).toEqual([
      'Only one feature has the tag Mobile: a tag is for features that go together.',
      'No feature has the tag Empty.',
    ]);
    expect(tagged.tags).toEqual([{ tag: 'Logs', features: 2 }, { tag: 'Mobile', features: 1 }, { tag: 'Empty', features: 0 }]);
    expect(statusOf(tagged, 'feature-order').findings[0].message).toMatch(/belongs to an earlier group/);
  });

  it('leaves minimum limits out of the comparisons', () => {
    const result = review(`saasName: Seats
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-01-01"
currency: EUR
features:
  app:
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
usageLimits:
  minimumUsersRequired:
    valueType: NUMERIC
    defaultValue: 1
    unit: user
    type: NON_RENEWABLE
  maxUsers:
    valueType: NUMERIC
    defaultValue: 1
    unit: user
    type: NON_RENEWABLE
plans:
  SOLO:
    price: 5
    unit: month
    features: null
  TEAM:
    price: 10
    unit: user/month
    features: null
    usageLimits:
      maxUsers:
        value: 50
  BIG:
    price: 20
    unit: user/month
    features: null
    usageLimits:
      minimumUsersRequired:
        value: 10
      maxUsers:
        value: 500
`);
    expect(statusOf(result, 'tier-inclusion').status).toBe('pass');
    expect(result.growingLimits).toEqual(['maxUsers']);
  });

  it('only bounds the configuration space past 16 add-ons', () => {
    // More add-ons than a design may have: written by hand.
    const document = YAML.parse(build(CCSIM));
    document.addOns = Object.fromEntries(
      Array.from({ length: 17 }, (_, index) => [`addOn${index}`, { price: 1, unit: 'month', features: { mobileSimulation: { value: true } } }])
    );
    const result = review(YAML.stringify(document));
    expect(result.configurationSpace).toEqual({ size: 3 * 2 ** 17, exact: false });
  });

  it('reviews the petclinic template and finds its blocked add-on', () => {
    const folder = path.join(__dirname, '../../../public/static/pricings/templates');
    const text = readFileSync(path.join(folder, 'petclinic.yml'), 'utf8');
    const result = review(text);

    expect(result.plans.map(plan => plan.name)).toEqual(['BASIC', 'GOLD', 'PLATINUM']);
    // smartClinicReports depends on havePetsDashboard, which only PLATINUM gives.
    expect(statusOf(result, 'subscription-consistency').status).toBe('warn');
  });

  it('never throws on odd input', () => {
    expect(() => reviewPricing({} as any)).not.toThrow();
    expect(reviewPricing({ plans: [], addOns: 'x', features: null } as any).checks[0].status).toBe('fail');
  });
});
