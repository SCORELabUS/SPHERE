import { useLocation } from 'react-router-dom';
import { useRouter } from '../../../core/hooks/useRouter';
import AppHeader from '../authenticated-layout/app-header';
import FullFooterSection from '../../pages/home/components/full-footer-section';
import SunsetStripeBand from '../../../core/components/sunset-stripe';

export default function PublicLayout({ children }: { children?: React.ReactNode }) {
  const location = useLocation();
  const router = useRouter();
  const isLanding = location.pathname === '/';
  const isAuthPage = location.pathname === '/authentication';

  const handleNavigate = (to: string) => router.push(to);

  if (isLanding || isAuthPage) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-dvh flex-col bg-tp-canvas">
      <AppHeader />

      <main className="flex-1 pt-10 pb-16">{children}</main>

      <SunsetStripeBand />
      <FullFooterSection onNavigate={handleNavigate} />
    </div>
  );
}
