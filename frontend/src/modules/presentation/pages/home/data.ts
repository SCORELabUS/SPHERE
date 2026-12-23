export type Funder = {
  name: string;
  href: string;
  image: string;
};

export const FUNDERS: Funder[] = [
  {
    name: 'SCORE Lab',
    href: 'https://score.us.es',
    image: '/assets/landing/score.png',
  },
  {
    name: 'Spanish Research Agency',
    href: 'https://www.aei.gob.es',
    image: '/assets/landing/government.png',
  },
  {
    name: 'Universidad de Sevilla',
    href: 'https://www.us.es',
    image: '/assets/landing/university.png',
  },
  {
    name: 'Junta de Andalucía',
    href: 'https://www.juntadeandalucia.es',
    image: '/assets/landing/junta.webp',
  },
];

export const REPO = 'https://github.com/SCORELabUS/SPHERE';
export const DOCS = 'https://sphere-docs.vercel.app/docs/2.0.1/api';
