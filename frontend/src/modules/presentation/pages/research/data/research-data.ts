export const authors = {
  'alejandro-garcia': { firstName: 'Alejandro', lastName: 'García-Fernández' },
  'boris-sedlak': { firstName: 'Boris', lastName: 'Sedlak' },
  'jose-antonio-parejo': { firstName: 'José Antonio', lastName: 'Parejo' },
  'pantelis-a-frangoudis': { firstName: 'Pantelis A.', lastName: 'Frangoudis' },
  'antonio-ruiz': { firstName: 'Antonio', lastName: 'Ruiz-Cortés' },
  'schahram-dustdar': { firstName: 'Schahram', lastName: 'Dustdar' },
  'francisco-javier-cavero': { firstName: 'Francisco Javier', lastName: 'Cavero' },
  'manuel-resinas': { firstName: 'Manuel', lastName: 'Resinas' },
  'juan-c-alonso': { firstName: 'Juan C.', lastName: 'Alonso' },
  'pablo-trinidad': { firstName: 'Pablo', lastName: 'Trinidad' },
  'sergio-laso': { firstName: 'Sergio', lastName: 'Laso' },
  'javier-berrocal': { firstName: 'Javier', lastName: 'Berrocal' },
  'juan-manuel-murillo': { firstName: 'Juan Manuel', lastName: 'Murillo' },
} as const;

export type AuthorId = keyof typeof authors;

export function authorName(id: AuthorId) {
  return `${authors[id].firstName} ${authors[id].lastName}`;
}

function byline(names: string[]) {
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export interface Publication {
  date: string;
  title: string;
  authors: AuthorId[];
  text: string[];
  href: string;
  variant: 'journal' | 'proceedings' | 'demo' | 'artifact';
  awards?: string[];
  resource?: { label: string; href: string };
}

const works: Publication[] = [
  {
    variant: 'proceedings',
    title: 'PROMISE: Pricing-Driven Resource Allocation for Service Infrastructure Deployment',
    authors: [
      'alejandro-garcia',
      'boris-sedlak',
      'jose-antonio-parejo',
      'pantelis-a-frangoudis',
      'antonio-ruiz',
      'schahram-dustdar',
    ],
    text: ['24th International Conference on Service-Oriented Computing (ICSOC)'],
    date: '2026-12',
    awards: ['Best Paper Award'],
    href: 'https://doi.org/10.1007/978-981-92-8609-6_6',
    resource: { label: 'Supplementary material', href: 'https://doi.org/10.5281/zenodo.21175225' },
  },
  {
    variant: 'proceedings',
    title: 'Towards a Unified View of Configuration Problems in the Computing Continuum',
    authors: [
      'alejandro-garcia',
      'boris-sedlak',
      'jose-antonio-parejo',
      'pantelis-a-frangoudis',
      'antonio-ruiz',
      'schahram-dustdar',
    ],
    text: ['IEEE International Conference on Web Services (ICWS)'],
    date: '2026-07',
    href: 'https://doi.org/10.1109/ICWS72778.2026.00139',
  },
  {
    variant: 'proceedings',
    title: 'OpenBinding: An Extensible, Plug-and-Play API Gateway for Cross-Engine QACO Solving',
    authors: ['francisco-javier-cavero', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['IEEE International Conference on Web Services (ICWS)'],
    date: '2026-07',
    href: 'https://doi.org/10.1109/ICWS72778.2026.00110',
  },
  {
    variant: 'proceedings',
    title: 'Pricing Intelligence: Rethinking IS Engineering in Volatile SaaS Environments',
    authors: [
      'francisco-javier-cavero',
      'alejandro-garcia',
      'jose-antonio-parejo',
      'manuel-resinas',
      'antonio-ruiz',
    ],
    text: ['38th International Conference on Advanced Information Systems Engineering (CAISE)'],
    date: '2026-06-08',
    href: 'https://doi.org/10.1007/978-3-032-28110-4_3',
    resource: { label: 'Supplementary material', href: 'https://doi.org/10.5281/zenodo.17760694' },
  },
  {
    variant: 'journal',
    title: 'Trends in Industry Support for Pricing-Driven DevOps in SaaS',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'francisco-javier-cavero', 'antonio-ruiz'],
    text: ['IEEE Transactions on Services Computing'],
    date: '2026-01-01',
    href: 'https://doi.org/10.1109/TSC.2025.3634801',
    resource: { label: 'Laboratory package', href: 'https://doi.org/10.5281/zenodo.15110065' },
  },
  {
    variant: 'proceedings',
    title: 'iSubscription: Bridging the Gap Between Contracts and Runtime Access Control in SaaS',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['23rd International Conference on Service-Oriented Computing (ICSOC)'],
    date: '2025-12-04',
    href: 'https://doi.org/10.1007/978-981-95-5015-9_4',
    resource: {
      label: 'Run the TomatoMeter demo',
      href: 'https://github.com/Alex-GF/TomatoMeter#live-demo-with-docker',
    },
  },
  {
    variant: 'proceedings',
    title: 'A-MINT: An LLM Pipeline for Automated Modeling of iPricings from SaaS Pricing Pages',
    authors: ['francisco-javier-cavero', 'jose-antonio-parejo', 'juan-c-alonso', 'antonio-ruiz'],
    text: ['23rd International Conference on Service-Oriented Computing (ICSOC)'],
    date: '2025-12-04',
    href: 'https://doi.org/10.1007/978-981-95-5015-9_6',
  },
  {
    variant: 'artifact',
    title:
      'Artifact for “iSubscription: Bridging the Gap Between Contracts and Runtime Access Control in SaaS”',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['Service-Oriented Computing – ICSOC 2025 Workshops · Artifact Track'],
    date: '2025-12',
    href: 'https://doi.org/10.1007/978-981-92-1769-4_16',
    resource: { label: 'Laboratory package', href: 'https://doi.org/10.5281/zenodo.17210980' },
  },
  {
    variant: 'demo',
    title: 'From Pricing Models to Runtime Self-Adaptation: A Demonstration of SPACE',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['23rd International Conference on Service-Oriented Computing (ICSOC)'],
    date: '2025-12-04',
    href: 'https://doi.org/10.1007/978-981-92-1769-4_10',
    resource: { label: 'Watch demo', href: 'https://youtu.be/-GIpNp90qB8?si=W1kJm7waDmFwi_q6' },
    awards: ['Best Demonstration Runner-up'],
  },
  {
    variant: 'proceedings',
    title: 'HORIZON: a Classification and Comparison Framework for Pricing-driven Feature Toggling',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['25th International Conference on Web Engineering (ICWE)'],
    date: '2025-06-15',
    href: 'https://doi.org/10.1007/978-3-031-97207-2_19',
  },
  {
    variant: 'proceedings',
    title: 'Automated Analysis of Pricings in SaaS-Based Information Systems',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'pablo-trinidad', 'antonio-ruiz'],
    text: ['37th International Conference on Advanced Information Systems Engineering (CAISE)'],
    date: '2025-06-15',
    href: 'https://doi.org/10.1007/978-3-031-94571-7_13',
  },
  {
    variant: 'proceedings',
    title: 'Racing the Market: An Industry Support Analysis for Pricing-Driven DevOps in SaaS',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'francisco-javier-cavero', 'antonio-ruiz'],
    text: ['22nd International Conference on Service-Oriented Computing (ICSOC)'],
    date: '2024-12-03',
    href: 'https://doi.org/10.1007/978-981-96-0808-9_19',
    awards: ['Best Student Paper Award', 'Distinguished Paper Award'],
  },
  {
    variant: 'proceedings',
    title: 'Towards Effective SaaS Pricing Design: A Case Study of CCSIM',
    authors: [
      'alejandro-garcia',
      'sergio-laso',
      'jose-antonio-parejo',
      'javier-berrocal',
      'antonio-ruiz',
      'juan-manuel-murillo',
    ],
    text: [
      '20th International Workshop on Engineering Service-Oriented Applications and Cloud Services (WESOACS)',
    ],
    date: '2024-12-03',
    href: 'https://doi.org/10.1007/978-981-96-7238-7_13',
  },
  {
    variant: 'proceedings',
    title: 'From Static to Intelligent: Evolving SaaS Pricing with LLMs',
    authors: ['francisco-javier-cavero', 'juan-c-alonso', 'antonio-ruiz'],
    text: ['1st International Workshop on Service-Oriented Computing for AI Applications (SOC4AI)'],
    date: '2024-12-03',
    href: 'https://doi.org/10.1007/978-981-96-7423-7_12',
  },
  {
    variant: 'demo',
    title: 'Towards Pricing4SaaS: A Framework for Pricing-driven Feature Toggling in SaaS',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'pablo-trinidad', 'antonio-ruiz'],
    text: ['24th International Conference on Web Engineering (ICWE)'],
    date: '2024-06-17',
    href: 'https://doi.org/10.1007/978-3-031-62362-2_30',
  },
  {
    variant: 'demo',
    title: 'Towards a Suite of Software Libraries for Pricing-driven Feature Toggling',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'pablo-trinidad', 'antonio-ruiz'],
    text: ['Actas de las XIX Jornadas de Ciencia e Ingeniería de Servicios (JCIS)'],
    date: '2024-06-17',
    href: 'https://biblioteca.sistedes.es/entities/artículo/16147fdc-2bae-477b-8b22-3d755358597a',
    awards: ['Best Demo Award'],
  },
  {
    variant: 'proceedings',
    title: 'Pricing-driven Development and Operation of SaaS: Challenges and Opportunities',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['Actas de las XIX Jornadas de Ciencia e Ingeniería de Servicios (JCIS)'],
    date: '2024-06-17',
    href: 'https://biblioteca.sistedes.es/entities/artículo/0d0e5e8e-59cd-4c34-b9a0-4de989221c87',
    awards: ['Best Long Paper Award'],
  },
  {
    variant: 'proceedings',
    title: 'Pricing4SaaS: Towards a Pricing Model to Drive the Operation of SaaS',
    authors: ['alejandro-garcia', 'jose-antonio-parejo', 'antonio-ruiz'],
    text: ['36th International Conference on Advanced Information Systems Engineering (CAISE)'],
    date: '2024-06-03',
    href: 'https://doi.org/10.1007/978-3-031-61000-4_6',
  },
];

const publications = works.map(work => ({
  ...work,
  subtitle: byline(work.authors.map(authorName)),
}));

export const authorIds = [...new Set(works.flatMap(work => work.authors))];

export default publications;
