import { AvatarProvider } from './modules/auth/components/identity-avatar/AvatarProvider';
import { useAuthConfig } from './modules/auth/contexts/authConfig';
import SphereThemeProvider from './modules/core/theme/theme';
import Router from './routes/router';
import { AuthContext } from './modules/auth/contexts/authContext';
import { AuthUserContext } from './modules/auth/hooks/useAuth';
import { useState } from 'react';
import { useScrollToTop } from './modules/core/hooks/useScrollToTop';
import OrganizationContext from './modules/organization/contexts/organizationContext';
import { useOrganizationManager } from './modules/organization/hooks/useOrganization';
import { NotificationsProvider } from './modules/notification/contexts/notificationsContext';
import { useNotificationsSSE } from './modules/notification/hooks/useNotificationsSSE';
import { ToastProvider } from './modules/core/contexts/toastContext';
import { useToast } from './modules/core/contexts/useToast';
import AssistantLauncher from './modules/core/components/assistant-launcher';
import { FavoritesProvider } from './modules/pricing/contexts/favoritesProvider';
import { CollectionImportsProvider } from './modules/collection-import/contexts/collectionImportsProvider';
import CollectionImportIndicator from './modules/collection-import/components/collection-import-indicator';
import { AiModelsProvider } from './modules/ai-models/contexts/aiModelsProvider';

function OrganizationProvider({ children }: { children: React.ReactNode }) {
  const { organizations, isLoading, page, totalPages, setPage, refresh } = useOrganizationManager();

  return (
    <OrganizationContext.Provider
      value={{ organizations, isLoading, page, totalPages, setPage, refresh }}
    >
      {children}
    </OrganizationContext.Provider>
  );
}

function NotificationsSSEProvider({ children }: { children: React.ReactNode }) {
  const { addToast } = useToast();
  useNotificationsSSE(addToast);
  return <>{children}</>;
}

export default function App() {
  useScrollToTop();
  const identity = useAuthConfig().provider === 'scoretech';

  const [authUser, setAuthUser] = useState<AuthUserContext>({
    isAuthenticated: false,
    user: null,
    token: null,
    tokenExpiration: null,
    isLoading: true,
  });

  return (
    <SphereThemeProvider>
      <AuthContext.Provider value={{ authUser, setAuthUser }}>
        <AvatarProvider
          account={identity && authUser.isAuthenticated ? authUser.user?.id : undefined}
          endpoint={import.meta.env.VITE_API_URL + '/auth/identity/avatar'}
        >
          <OrganizationProvider>
            <NotificationsProvider>
              <FavoritesProvider>
                <CollectionImportsProvider>
                  <AiModelsProvider>
                    <ToastProvider>
                      <NotificationsSSEProvider>
                        <Router />
                        <AssistantLauncher />
                        <CollectionImportIndicator />
                      </NotificationsSSEProvider>
                    </ToastProvider>
                  </AiModelsProvider>
                </CollectionImportsProvider>
              </FavoritesProvider>
            </NotificationsProvider>
          </OrganizationProvider>
        </AvatarProvider>
      </AuthContext.Provider>
    </SphereThemeProvider>
  );
}
