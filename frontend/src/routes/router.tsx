import PermanentLinkPage from '../modules/pricing/pages/permalink';
import { Navigate, Outlet, useRoutes } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import LoadingView from '../modules/core/pages/loading';
import AppLayout from './app-layout';
import ProtectedRoute from '../modules/auth/components/protected-route';
import { useAuth } from '../modules/auth/hooks/useAuth';

import DashboardSkeleton from '../modules/core/components/skeletons/dashboard-skeleton';
import PricingListSkeleton from '../modules/core/components/skeletons/pricing-list-skeleton';
import PricingCardSkeleton from '../modules/core/components/skeletons/pricing-card-skeleton';
import CollectionsListSkeleton from '../modules/core/components/skeletons/collections-list-skeleton';
import CollectionCardSkeleton from '../modules/core/components/skeletons/collection-card-skeleton';
import OrgDetailSkeleton from '../modules/core/components/skeletons/org-detail-skeleton';
import OrgJoinSkeleton from '../modules/core/components/skeletons/org-join-skeleton';
import EditorSkeleton from '../modules/core/components/skeletons/editor-skeleton';

const ExploreTerms = lazy(() => import('../modules/artifacts/TermList'));
const TermPage = lazy(() => import('../modules/artifacts/TermPage'));
export const HomePage = lazy(() => import('../modules/presentation/pages/home'));
export const DashboardPage = lazy(() => import('../modules/presentation/pages/dashboard'));
export const TeamPage = lazy(() => import('../modules/presentation/pages/team'));
export const Page404 = lazy(() => import('../modules/core/pages/page-not-found'));
export const InboxPage = lazy(() => import('../modules/notification/pages/inbox'));
export const AnonymousPricingPage = lazy(() => import('../modules/pricing/pages/anonymous'));

import EditorPage from '../modules/pricing-editor/pages/pricing2yaml-editor';
import EditorLayout from '../modules/pricing-editor/layouts/editor-layout';
import ResearchPage from '../modules/presentation/pages/research';
import ContributionsPage from '../modules/presentation/pages/contributions';
import ChangelogPage from '../modules/presentation/pages/changelog';
import PricingListPage from '../modules/pricing/pages/list';
import SpherePricingPage from '../modules/presentation/pages/pricing';
import AuthenticationPage from '../modules/auth/pages/authentication-page';
import IdentityConsentPage from '../modules/oauth/pages/IdentityConsentPage';
import ConsentPage from '../modules/oauth/pages/ConsentPage';
import SsoCallbackPage from '../modules/auth/pages/sso-callback';
import EmailVerificationPage from '../modules/auth/pages/email-verification';
import ForgotPasswordPage from '../modules/auth/pages/forgot-password';
import ResetPasswordPage from '../modules/auth/pages/reset-password';
import CardPage from '../modules/pricing/pages/card';
import CreatePricingPage from '../modules/pricing/pages/create';
import CollectionCardPage from '../modules/pricing/pages/collection-card';
import CreateCollectionPage from '../modules/profile/pages/create-collection';
import CollectionsListPage from '../modules/pricing/pages/collections-list';
import UserPricingListPage from '../modules/pricing/pages/user-list';
import UserCollectionsListPage from '../modules/pricing/pages/user-collections-list';
import FavoritePricingsPage from '../modules/pricing/pages/favorites-list';
import PricingAssistantPage from '../modules/harvey/pages/pricing-assistant';
import OrbitAssistantPage from '../modules/orbit/pages/orbit-assistant';
import OrganizationsListPage from '../modules/organization/pages/organizations-list';
import CreateOrganizationPage from '../modules/organization/pages/create-organization';
import OrganizationDetailPage from '../modules/organization/pages/organization-detail';
import OrganizationJoinPage from '../modules/organization/pages/organization-join';
import { IdentityCallback, IdentityAwareLocalPage } from '../modules/auth/components/identity-redirect';
import SettingsPage from '../modules/settings/pages/SettingsPage';
import ApiKeysPage from '../modules/api-keys/pages/ApiKeysPage';
import PublicOrganizationsPage from '../modules/organization/pages/public-organizations-list';

function RootPage() {
  const { authUser } = useAuth();

  if (authUser.isLoading) {
    return <LoadingView />;
  }

  if (authUser.isAuthenticated) {
    return (
      <AppLayout>
        <Suspense fallback={<DashboardSkeleton />}>
          <DashboardPage />
        </Suspense>
      </AppLayout>
    );
  }

  return (
    <Suspense fallback={<LoadingView />}>
      <HomePage />
    </Suspense>
  );
}

export default function Router() {
  const routes = useRoutes([
    // ═══════════════════════════════════════════════════════════
    // ROOT PAGE (landing when not auth, dashboard when auth)
    // ═══════════════════════════════════════════════════════════
    {
      path: '/',
      element: <RootPage />,
    },
    {
      path: '/lab',
      element: <Suspense fallback={<LoadingView />}><HomePage lab="platform" /></Suspense>,
    },
    {
      path: '/lab/motion',
      element: <Suspense fallback={<LoadingView />}><HomePage lab="motion" /></Suspense>,
    },

    // What an anonymous link shows: outside AppLayout, so nothing on the page
    // names an account, an organization or where the pricing lives.
    {path:'/at/:token',element:<Suspense><TermPage/></Suspense>},
    {
      path: '/a/:token',
      element: (
        <Suspense fallback={<LoadingView />}>
          <AnonymousPricingPage />
        </Suspense>
      ),
    },

    // ═══════════════════════════════════════════════════════════
    // PUBLIC ROUTES (AppLayout: Public or Authenticated based on auth)
    // ═══════════════════════════════════════════════════════════
    {
      element: (
        <AppLayout>
          <Suspense fallback={<LoadingView />}>
            <Outlet />
          </Suspense>
        </AppLayout>
      ),
      children: [
        { element: <PermanentLinkPage kind="pricing" />, path: '/p/:id' },
        { element: <PermanentLinkPage kind="collection" />, path: '/c/:id' },
        { element: <AuthenticationPage />, path: '/authentication' },
        { element: <ConsentPage />, path: '/oauth/consent' },
        { element: <IdentityConsentPage />, path: '/oidc/consent' },
        { element: <SsoCallbackPage />, path: '/sso/callback' },
        { element: <IdentityCallback />, path: '/sso/identity/callback' },
        { element: <IdentityAwareLocalPage><EmailVerificationPage /></IdentityAwareLocalPage>, path: '/verify-email' },
        { element: <IdentityAwareLocalPage><ForgotPasswordPage /></IdentityAwareLocalPage>, path: '/forgot-password' },
        { element: <IdentityAwareLocalPage><ResetPasswordPage /></IdentityAwareLocalPage>, path: '/reset-password' },
        {
          path: '/organizations',
          element: <PublicOrganizationsPage />,
        },
        {path:'/consumption-terms',element:<Suspense><ExploreTerms/></Suspense>},
        {path:'/ct/:id',element:<Suspense><TermPage/></Suspense>},
        {
          path: '/pricings',
          element: (
            <Suspense fallback={<PricingListSkeleton />}>
              <PricingListPage />
            </Suspense>
          ),
        },
        {
          path: '/pricings/:organizationId/:slug',
          element: (
            <Suspense fallback={<PricingCardSkeleton />}>
              <CardPage />
            </Suspense>
          ),
        },
        {
          path: '/collections',
          element: (
            <Suspense fallback={<CollectionsListSkeleton />}>
              <CollectionsListPage />
            </Suspense>
          ),
        },
        {
          path: '/collections/:organizationId/:collectionSlug',
          element: (
            <Suspense fallback={<CollectionCardSkeleton />}>
              <CollectionCardPage />
            </Suspense>
          ),
        },
        { element: <SpherePricingPage />, path: '/pricing' },
        { element: <TeamPage />, path: '/team' },
        { element: <ResearchPage />, path: '/research' },
        { element: <Navigate to="/research" replace />, path: '/lab/research' },
        { element: <ContributionsPage />, path: '/contributions' },
        { element: <ChangelogPage />, path: '/changelog' },
        {
          path: '/orgs/:organizationId',
          element: (
            <Suspense fallback={<OrgDetailSkeleton />}>
              <OrganizationDetailPage />
            </Suspense>
          ),
        },
      ],
    },

    // ═══════════════════════════════════════════════════════════
    // PROTECTED ROUTES (require auth + AuthenticatedLayout)
    // ═══════════════════════════════════════════════════════════
    {
      element: (
        <ProtectedRoute>
          <AppLayout>
            <Suspense fallback={<LoadingView />}>
              <Outlet />
            </Suspense>
          </AppLayout>
        </ProtectedRoute>
      ),
      children: [
        { element: <CreatePricingPage />, path: '/pricings/new' },
        { element: <CreateCollectionPage />, path: '/collections/new' },
        { element: <OrganizationsListPage />, path: '/me/orgs' },
        { element: <SettingsPage />, path: '/me/settings' },
        { element: <ApiKeysPage />, path: '/me/api-keys' },
        { element: <OrbitAssistantPage />, path: '/orbit' },
        { element: <UserPricingListPage />, path: '/me/pricings' },
        { element: <UserCollectionsListPage />, path: '/me/collections' },
        { element: <FavoritePricingsPage />, path: '/me/favorites' },
        { element: <CreateOrganizationPage />, path: '/orgs/new' },
        {
          path: '/orgs/join/:code',
          element: (
            <Suspense fallback={<OrgJoinSkeleton />}>
              <OrganizationJoinPage />
            </Suspense>
          ),
        },
        {
          path: '/notifications',
          element: (
            <Suspense fallback={<LoadingView />}>
              <InboxPage />
            </Suspense>
          ),
        },
      ],
    },

    // ═══════════════════════════════════════════════════════════
    // EDITOR (standalone layout)
    // ═══════════════════════════════════════════════════════════
    {
      path: '/editor',
      element: (
        <EditorLayout>
          <Suspense fallback={<EditorSkeleton />}>
            <EditorPage />
          </Suspense>
        </EditorLayout>
      ),
    },

    // ═══════════════════════════════════════════════════════════
    // HARVEY (standalone layout)
    // ═══════════════════════════════════════════════════════════
    {
      path: '/harvey',
      element: (
        <Suspense fallback={<LoadingView />}>
          <PricingAssistantPage />
        </Suspense>
      ),
    },

    // ═══════════════════════════════════════════════════════════
    // ERROR / CATCH-ALL
    // ═══════════════════════════════════════════════════════════
    {
      path: 'error',
      element: <Page404 />,
    },
    {
      path: '*',
      element: <Navigate to="/error" replace />,
    },
  ]);

  return routes;
}
