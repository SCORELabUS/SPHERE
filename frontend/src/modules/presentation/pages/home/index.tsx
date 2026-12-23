import { Helmet } from 'react-helmet-async';
import { LabBar } from './components/landing-header';
import HeroSection, { Supporters } from './components/hero-section';
import ProductTour from './components/platform-surface-section';
import SubscriptionStory from './components/subscription-story';
import GithubExample from './components/github-example';
import AppHeader from '../../layouts/authenticated-layout/app-header';
import { LandingFooter, PlatformGuide, Research } from './components/platform-guide';
import './landing.css';

export default function HomePage({ lab }: { lab?: 'platform' | 'motion' }) {
  const cinematic = lab !== 'platform';
  return (
    <div className={cinematic ? 'sp-home sp-film' : 'sp-home'}>
      <Helmet>
        <title>
          {lab === 'motion' ? 'SPHERE Lab | Motion' : 'SPHERE | Version control for SaaS pricing'}
        </title>
        <meta
          name="description"
          content="Design SaaS plans, compare pricing versions and analyze subscription options with SPHERE, an open-source platform for product teams, developers and researchers."
        />
        {lab && <meta name="robots" content="noindex" />}
      </Helmet>
      {lab && <LabBar />}
      <AppHeader landing />
      <main key={lab}>
        <HeroSection cinematic={cinematic} />
        {cinematic ? <SubscriptionStory /> : <Supporters />}
        <ProductTour />
        <GithubExample />
        <PlatformGuide />
        <Research />
        {cinematic && <Supporters />}
      </main>
      <LandingFooter />
    </div>
  );
}
