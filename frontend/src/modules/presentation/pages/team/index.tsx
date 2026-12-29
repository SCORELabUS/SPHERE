import { useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { LuArrowDown, LuArrowRight } from 'react-icons/lu';
import { Link, useLocation } from 'react-router-dom';
import TeamMemberCard from './components/TeamMemberCard';
import { teamGroups, teamMembers } from './data/team-data';
import './team.css';

const alphabetical = new Intl.Collator('es', { sensitivity: 'base' });

const groups = teamGroups
  .map(group => {
    const members = teamMembers.filter(member => member.role === group.role);
    if (group.id === 'collaborators') {
      members.sort((a, b) =>
        alphabetical.compare(a.firstName, b.firstName) || alphabetical.compare(a.lastName, b.lastName)
      );
    }
    return { ...group, members };
  })
  .filter(group => group.members.length > 0);

const supportingGroups = groups.filter(group => group.id !== 'core-researchers');
const shareSupportingRow = supportingGroups.length === 2
  && supportingGroups.every(group => group.members.length <= 2);

export default function TeamPage() {
  const { hash } = useLocation();

  useEffect(() => {
    const id = hash.slice(1);
    if (!id) return;
    const member = teamMembers.some(person => person.profileId === id);
    if (!member && !groups.some(group => group.id === id)) return;

    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (member) target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: member ? 'center' : 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);

  return (
    <>
      <Helmet>
        <title>Team | SPHERE</title>
        <meta
          name="description"
          content="Meet the team behind SPHERE, a SaaS pricing platform developed at the University of Seville."
        />
      </Helmet>

      <div className="mx-auto max-w-[80rem] px-4 pt-4 sm:px-8 md:pt-8">
        <section
          aria-labelledby="team-title"
          className="team-hero grid items-center gap-7 rounded-3xl border border-tp-beige-deep p-5 sm:p-8 md:grid-cols-[1fr_1.08fr] lg:gap-10 lg:p-10"
        >
          <div className="py-2 lg:px-1">
            <p className="flex items-center gap-2.5 text-xs font-semibold leading-relaxed tracking-[0.13em] text-tp-ink-tint uppercase sm:text-[0.6875rem]">
              <span aria-hidden="true" className="h-0.5 w-5 shrink-0 bg-tp-primary" />
              SCORE Lab · University of Seville
            </p>
            <h1 id="team-title" className="mt-5 font-display text-[clamp(2.75rem,7vw,3.5rem)] leading-[0.98] tracking-[-0.045em] text-tp-ink md:text-[clamp(2.75rem,5.1vw,4rem)] xl:text-[clamp(4.25rem,5.8vw,5.25rem)]">
              The people<br />
              behind <span className="text-tp-primary-deep">SPHERE</span>
            </h1>
            <p className="mt-5 max-w-[36ch] text-base leading-relaxed text-tp-ink-tint sm:mt-6 sm:text-lg">
              We turn research on SaaS pricing into tools for designing, simulating, and analyzing pricing models.
            </p>
            <Link
              to="/research"
              className="team-focus mt-6 inline-flex min-h-11 items-center gap-2.5 rounded-lg bg-tp-primary px-4 text-sm font-semibold text-tp-on-primary hover:bg-tp-primary-deep sm:mt-8"
            >
              Explore our research <LuArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </div>

          <div className="rounded-2xl border border-tp-beige-deep bg-tp-canvas p-1.5">
            <img
              src="/assets/landing/research/group.webp"
              width={600}
              height={450}
              alt="Group photo from the SPHERE research gallery"
              fetchPriority="high"
              className="block aspect-[4/3] w-full rounded-xl object-cover sm:aspect-[5/3] md:aspect-[4/3]"
            />
          </div>
        </section>

        <nav aria-label="Team sections" className="mt-6 border-y border-tp-hairline-soft sm:mt-8">
          <ul className="grid md:auto-cols-fr md:grid-flow-col md:divide-x md:divide-tp-hairline-soft">
            {groups.map(({ id, title, members }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="team-focus flex min-h-13 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-tp-ink transition-colors hover:bg-tp-cream-light sm:px-4"
                >
                  <span>{title} <span className="ml-1 text-xs font-normal text-tp-slate">({members.length})</span></span>
                  <LuArrowDown aria-hidden="true" className="size-4 shrink-0 text-tp-primary-deep" />
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-9 grid gap-x-8 gap-y-9 md:mt-12 md:grid-cols-2">
          {groups.map(({ id, title, description, members }) => {
            const isCore = id === 'core-researchers';
            const shareRow = !isCore && shareSupportingRow;

            return (
              <section
                key={id}
                id={id}
                aria-labelledby={`${id}-heading`}
                tabIndex={-1}
                className={`team-focus scroll-mt-28 rounded-sm ${shareRow ? '' : 'md:col-span-2'} ${isCore ? '' : 'border-t border-tp-hairline-soft pt-6'}`}
              >
                <header className={shareRow ? 'mb-4 md:min-h-21' : 'mb-4 sm:mb-5'}>
                  <h2 id={`${id}-heading`} className="font-display text-3xl leading-tight tracking-tight text-tp-ink sm:text-4xl">
                    {title}
                  </h2>
                  {description && <p className="mt-1.5 text-sm leading-relaxed text-tp-slate">{description}</p>}
                </header>
                <ul className={`grid gap-3 ${isCore
                  ? 'grid-cols-2 sm:gap-4 lg:grid-cols-4'
                  : `auto-rows-fr ${shareRow ? '' : 'md:grid-cols-2'}`
                }`}>
                  {members.map(member => (
                    <li
                      key={`${member.firstName} ${member.lastName}`}
                      id={member.profileId}
                      tabIndex={member.profileId ? -1 : undefined}
                      className="min-w-0 scroll-mt-24 rounded-xl focus:ring-2 focus:ring-tp-primary-deep focus:ring-offset-2 focus:outline-none border border-tp-hairline-soft bg-tp-canvas shadow-[0_2px_8px_rgba(0,0,0,0.025)]"
                    >
                      <TeamMemberCard member={member} compact={!isCore} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
