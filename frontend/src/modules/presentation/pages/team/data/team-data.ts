import { authors, authorIds, type AuthorId } from '../../research/data/research-data';
import AlejandroGarcia from './profile-pictures/alejandro-garcia.webp';
import FranciscoJavierCavero from './profile-pictures/francisco-javier-cavero.jpeg';
import JoseAntonioParejo from './profile-pictures/jose-antonio-parejo.webp';
import AntonioRuiz from './profile-pictures/antonio-ruiz.jpg';
import YoussefLakouifat from './profile-pictures/youssef-lakouifat.jpeg';
import ElenaMolino from './profile-pictures/elena-molino.webp';
import FranciscoCapote from './profile-pictures/francisco-capote.webp';
import DanielRuiz from './profile-pictures/daniel-ruiz.webp';

import SergioLaso from './profile-pictures/sergio-laso.webp';
import BorisSedlak from './profile-pictures/boris-sedlak.webp';
import PantelisFrangoudis from './profile-pictures/pantelis-frangoudis.webp';
import SchahramDustdar from './profile-pictures/schahram-dustdar.webp';
import JavierBerrocal from './profile-pictures/javier-berrocal.webp';
import JuanManuelMurillo from './profile-pictures/juan-manuel-murillo.webp';
import JuanCAlonso from './profile-pictures/juan-c-alonso.webp';
import ManuelResinas from './profile-pictures/manuel-resinas.webp';
import PabloTrinidad from './profile-pictures/pablo-trinidad.webp';
import JoseMariaGarcia from './profile-pictures/jose-maria-garcia.webp';

export const teamGroups = [
  {
    id: 'core-researchers',
    role: 'Core Researcher',
    title: 'Core researchers',
    description: '',
  },
  {
    id: 'collaborators',
    role: 'Collaborator',
    title: 'Collaborators',
    description: 'People who support SPHERE’s research and publications.',
  },
  {
    id: 'contributors',
    role: 'Contributor',
    title: 'Contributors',
    description: 'People who contribute to the technical development of SPHERE.',
  },
  {
    id: 'student-fellows',
    role: 'Student Fellow',
    title: 'Student fellows',
    description: 'Students whose academic projects contribute to the platform.',
  },
] as const;

export interface TeamMember {
  profileId?: AuthorId;
  firstName: string;
  lastName: string;
  profilePicture: string | null;
  role: (typeof teamGroups)[number]['role'];
  affiliation?: string;
  email?: string;
  orcid?: string;
  website?: string;
  linkedin?: string;
  twitter?: string;
  github?: string;
  googlescholar?: string;
  researchGate?: string;
}

const university = 'Universidad de Sevilla';

const profiles: TeamMember[] = [
  {
    profileId: 'alejandro-garcia',
    firstName: 'Alejandro',
    lastName: 'García Fernández',
    profilePicture: AlejandroGarcia,
    role: 'Core Researcher',
    email: 'agarcia29@us.es',
    affiliation: university,
    orcid: '0009-0000-0353-8891',
    website: 'https://alejandro-garcia-fernandez.vercel.app',
    linkedin: 'https://www.linkedin.com/in/alegarfer/',
    github: 'https://github.com/Alex-GF',
    googlescholar: 'https://scholar.google.es/citations?user=g4AHBdEAAAAJ',
  },
  {
    profileId: 'francisco-javier-cavero',
    firstName: 'Francisco Javier',
    lastName: 'Cavero López',
    profilePicture: FranciscoJavierCavero,
    role: 'Core Researcher',
    email: 'fcavero@us.es',
    affiliation: university,
    orcid: '0009-0004-2453-8814',
    website: 'https://prisma.us.es/investigador/8488',
    github: 'https://github.com/javiercavlop',
    googlescholar: 'https://scholar.google.es/citations?user=vDBqkIkAAAAJ',
  },
  {
    profileId: 'jose-antonio-parejo',
    firstName: 'José Antonio',
    lastName: 'Parejo Maestre',
    profilePicture: JoseAntonioParejo,
    role: 'Core Researcher',
    email: 'japarejo@us.es',
    affiliation: university,
    orcid: '0000-0002-4708-4606',
    website: 'https://prisma.us.es/investigador/3163',
    linkedin: 'https://www.linkedin.com/in/jose-antonio-parejo-maestre-a1738a8/',
    github: 'https://github.com/japarejo',
    googlescholar: 'https://scholar.google.es/citations?user=1vZmkFIAAAAJ',
  },
  {
    profileId: 'antonio-ruiz',
    firstName: 'Antonio',
    lastName: 'Ruiz Cortés',
    profilePicture: AntonioRuiz,
    role: 'Core Researcher',
    email: 'aruiz@us.es',
    affiliation: university,
    orcid: '0000-0001-9827-1834',
    website: 'https://prisma.us.es/investigador/3804',
    linkedin: 'https://www.linkedin.com/in/antonioruizcortes/',
    github: 'https://github.com/antonioruizcortes',
    googlescholar: 'https://scholar.google.es/citations?user=Ka-FHBQAAAAJ',
  },
  {
    firstName: 'María Elena',
    lastName: 'Molino Peña',
    profilePicture: ElenaMolino,
    role: 'Collaborator',
    email: 'mmolino@us.es',
    website: 'https://prisma.us.es/investigador/8307',
    affiliation: university,
    orcid: '0000-0001-7024-5300',
    linkedin: 'https://www.linkedin.com/in/mar%C3%ADa-elena-molino-pe%C3%B1a-7742211ba/',
    github: 'https://github.com/elenamolino',
    googlescholar: 'https://scholar.google.es/citations?hl=es&tzom=-60&user=3W_0AzgAAAAJ',
  },
  {
    firstName: 'Daniel',
    lastName: 'Ruiz López',
    profilePicture: DanielRuiz,
    role: 'Collaborator',
    email: 'druiz7@us.es',
    website: 'https://prisma.us.es/investigador/9519',
    affiliation: university,
    linkedin: 'https://www.linkedin.com/in/daniel-ruiz-l%C3%B3pez-37b812298/',
    github: 'https://github.com/Danielruizlopezcc',
  },
  {
    firstName: 'Ramón',
    lastName: 'Gavira Sánchez',
    profilePicture: null,
    role: 'Collaborator',
    email: 'rgavira@us.es',
    website: 'https://prisma.us.es/investigador/9729',
    orcid: '0009-0002-0101-2380',
    linkedin: 'https://www.linkedin.com/in/ram%C3%B3n-gavira-s%C3%A1nchez-8a65a5159/',
    affiliation: university,
  },
  {
    firstName: 'José María',
    lastName: 'García Rodríguez',
    profilePicture: JoseMariaGarcia,
    role: 'Collaborator',
    email: 'josemgarcia@us.es',
    website: 'https://www.josemgarcia.es/home',
    orcid: '0000-0002-0303-2740',
    googlescholar: 'https://scholar.google.com/citations?user=mhINYuMAAAAJ',
    affiliation: university,
  },
  {
    profileId: 'pablo-trinidad',
    firstName: 'Pablo',
    lastName: 'Trinidad Martín-Arroyo',
    profilePicture: PabloTrinidad,
    role: 'Collaborator',
    email: 'ptrinidad@us.es',
    website: 'https://prisma.us.es/investigador/4202',
    orcid: '0000-0002-1320-2424',
    googlescholar: 'https://scholar.google.com/citations?user=7FtLRoIAAAAJ',
    affiliation: university,
  },
  {
    firstName: 'Francisco',
    lastName: 'Capote García',
    profilePicture: FranciscoCapote,
    role: 'Contributor',
    email: 'frcapotegarcia@gmail.com',
    affiliation: university,
    website: 'https://franciscocapotegarcia.netlify.app',
    linkedin: 'https://www.linkedin.com/in/francisco-capote-garc%C3%ADa-834443346/',
    github: 'https://github.com/franciiscocg',
  },
  {
    firstName: 'Pedro',
    lastName: 'González Marcos',
    profilePicture: null,
    role: 'Student Fellow',
    affiliation: university,
  },
  {
    firstName: 'Youssef',
    lastName: 'Lakouifat Darkaoui',
    profilePicture: YoussefLakouifat,
    role: 'Student Fellow',
    email: 'youlakdar@alum.us.es',
    affiliation: university,
    linkedin: 'https://linkedin.com/in/youssefld',
    github: 'https://github.com/youssefld',
  },
];

// Coauthor profiles supplement the names and publication IDs in Research.
type CoauthorDetails = Omit<TeamMember, 'firstName' | 'lastName' | 'role' | 'profileId'>;
const coauthors: Partial<Record<AuthorId, CoauthorDetails>> = {
  'juan-c-alonso': {
    affiliation: university,
    profilePicture: JuanCAlonso,
    website: 'https://prisma.us.es/investigador/7382',
    orcid: '0000-0002-1177-9262',
    googlescholar: 'https://scholar.google.com/citations?user=Ro74TWgAAAAJ',
    email: 'javalenzuela@us.es',
    researchGate: 'https://www.researchgate.net/profile/Juan-Carlos-Alonso-Valenzuela',
  },
  'manuel-resinas': {
    affiliation: university,
    profilePicture: ManuelResinas,
    website: 'https://personal.us.es/resinas/',
    orcid: '0000-0003-1575-406X',
    googlescholar: 'https://scholar.google.com/citations?user=Wjzs3WoAAAAJ',
    email: 'resinas@us.es',
    github: 'https://github.com/resinas',
    linkedin: 'https://www.linkedin.com/in/manuel-resinas-8b77763',
  },
  'javier-berrocal': {
    affiliation: 'Universidad de Extremadura',
    profilePicture: JavierBerrocal,
    website: 'https://spilab.es/javierberrocal.html',
    orcid: '0000-0003-4696-6330',
    googlescholar: 'https://scholar.google.com/citations?user=Y987f-oAAAAJ',
    email: 'jberolm@unex.es',
  },
  'sergio-laso': {
    affiliation: 'Universidad de Extremadura',
    profilePicture: SergioLaso,
    email: 'slasom@unex.es',
    orcid: '0000-0001-8911-9371',
  },
  'juan-manuel-murillo': {
    affiliation: 'Universidad de Extremadura',
    profilePicture: JuanManuelMurillo,
    website: 'https://spilab.es/juanmamurillo.html',
    orcid: '0000-0003-4961-4030',
    googlescholar: 'https://scholar.google.com/citations?user=JgRQqE8AAAAJ',
    email: 'juanmamu@unex.es',
    researchGate: 'https://www.researchgate.net/profile/Juan-Murillo-2',
  },
  'boris-sedlak': {
    affiliation: 'TU Wien',
    profilePicture: BorisSedlak,
    website: 'https://borissedlak.github.io/',
    orcid: '0009-0001-2365-8265',
    googlescholar: 'https://scholar.google.com/citations?user=m0yHSA4AAAAJ',
    email: 'b.sedlak@dsg.tuwien.ac.at',
    linkedin: 'https://www.linkedin.com/in/boris-sedlak/',
    github: 'https://github.com/borissedlak',
    researchGate: 'https://www.researchgate.net/profile/Boris-Sedlak',
  },
  'pantelis-a-frangoudis': {
    affiliation: 'TU Wien',
    profilePicture: PantelisFrangoudis,
    website: 'https://dsg.tuwien.ac.at/team/pfrangoudis/',
    orcid: '0000-0001-6901-7714',
    googlescholar: 'https://scholar.google.com/citations?user=6xksHigAAAAJ',
    email: 'pantelis.frangoudis@dsg.tuwien.ac.at',
  },
  'schahram-dustdar': {
    affiliation: 'TU Wien',
    profilePicture: SchahramDustdar,
    website: 'https://dsg.tuwien.ac.at/team/sd/',
    orcid: '0000-0001-6872-8821',
    googlescholar: 'https://scholar.google.com/citations?user=0n5S6uUAAAAJ',
    email: 'dustdar@dsg.tuwien.ac.at',
    researchGate: 'https://www.researchgate.net/profile/Schahram_Dustdar',
  },
};

// Keep curated profiles and roles, then include any remaining coauthors once.
export const teamMembers: TeamMember[] = [
  ...profiles,
  ...authorIds
    .filter(id => !profiles.some(profile => profile.profileId === id))
    .map(profileId => ({
      ...authors[profileId],
      ...(coauthors[profileId] ?? { profilePicture: null }),
      profileId,
      role: 'Collaborator' as const,
    })),
];
