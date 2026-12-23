import { Link } from 'react-router-dom';
import publications from '../../research/data/research-data';
import { FaGithub, FaLinkedin, FaOrcid, FaTwitter } from 'react-icons/fa';
import { FaGoogleScholar } from 'react-icons/fa6';
import { LuGlobe, LuGraduationCap, LuMail } from 'react-icons/lu';
import type { TeamMember } from '../data/team-data';

export default function TeamMemberCard({ member, compact }: { member: TeamMember; compact: boolean }) {
  const { firstName, lastName, profilePicture } = member;
  const name = `${firstName} ${lastName}`;
  const { profileId } = member;
  const count = profileId ? publications.filter(work => work.authors.includes(profileId)).length : 0;
  const links = [
    { label: 'Email', href: member.email && `mailto:${member.email}`, Icon: LuMail },
    { label: 'Website', href: member.website, Icon: LuGlobe },
    { label: 'Google Scholar', href: member.googlescholar, Icon: FaGoogleScholar },
    { label: 'ORCID', href: member.orcid && `https://orcid.org/${member.orcid}`, Icon: FaOrcid },
    { label: 'GitHub', href: member.github, Icon: FaGithub },
    { label: 'LinkedIn', href: member.linkedin, Icon: FaLinkedin },
    { label: 'Twitter', href: member.twitter, Icon: FaTwitter },
    { label: 'ResearchGate', href: member.researchGate, Icon: LuGraduationCap },
  ].filter(({ href }) => href);

  return (
    <article className={compact ? 'flex h-full gap-4 p-3 sm:gap-5 sm:p-4' : 'flex h-full flex-col p-2'}>
      <div
        className={`team-portrait flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-tp-cream text-tp-ink-tint ${
          compact ? 'size-18 sm:size-24' : 'aspect-[5/4] w-full'
        }`}
      >
        {profilePicture ? (
          <img
            src={profilePicture}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover object-[center_24%]"
          />
        ) : (
          <span aria-hidden="true" className={compact ? 'font-display text-2xl' : 'font-display text-5xl'}>
            {firstName[0]}{lastName[0]}
          </span>
        )}
      </div>

      <div className={compact ? 'min-w-0 flex-1 py-0.5' : 'flex flex-1 flex-col px-2 pt-3 pb-1'}>
        <h3
          title={name}
          className={`line-clamp-2 h-[2lh] font-semibold leading-snug tracking-tight text-tp-ink wrap-break-word ${compact ? 'text-lg' : 'text-base sm:text-lg'}`}
        >
          {name}
        </h3>
        <p className="mt-1 text-xs font-semibold text-tp-primary-deep">{member.role}</p>
        {member.affiliation && (
          <p className="mt-1 text-xs leading-relaxed text-tp-slate" lang="es">{member.affiliation}</p>
        )}
        {count > 0 && (
          <Link
            to={`/research?author=${profileId}`}
            aria-label={`View research by ${name}`}
            className="team-focus mt-2 inline-flex items-center gap-1 self-start rounded py-1 text-sm font-medium text-tp-primary-deep hover:underline"
          >
            View research ({count}) <span aria-hidden="true">→</span>
          </Link>
        )}
        {links.length > 0 && (
          <ul aria-label={`Contact and profiles for ${name}`} className="mt-auto flex flex-wrap gap-0.5 pt-2">
            {links.map(({ label, href, Icon }) => (
              <li key={label}>
                <a
                  href={href}
                  target={label === 'Email' ? undefined : '_blank'}
                  rel={label === 'Email' ? undefined : 'noopener noreferrer'}
                  aria-label={`${label} · ${name}`}
                  title={label}
                  className="team-focus flex size-8 items-center justify-center rounded-md text-tp-slate transition-colors hover:bg-tp-cream hover:text-tp-ink sm:size-7"
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}
