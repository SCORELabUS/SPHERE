import type { PublishedEditorSource } from '../../../pricing-editor/services/pricing-loading';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Pricing } from 'pricing4ts';
import { isPricingChangedError, PRICING_CHANGED_MESSAGE, usePricingsApi } from '../../api/pricingsApi';
import { usePricingPullRequestsApi } from '../../api/pricingPullRequestsApi';
import {
  useOrganizationsApi,
  getPublicOrganization,
} from '../../../organization/api/organizationsApi';
import { useAuth } from '../../../auth/hooks/useAuth';
import { pricingYamlRequestInit } from '../../../core/utils/pricing-yaml';
import { parsePricingForRender, withVariables } from '../../../core/utils/pricing-render';
import { isPullRequestId } from '../../../core/utils/pull-request-state';
import { permanentLinkUrl } from '../../../core/utils/permanent-link';
import { useRecentItems } from '../../../core/hooks/useRecentItems';
import PricingCardOverview from '../../components/pricing-card-overview';
import PricingCardTabs from '../../components/pricing-card-tabs';
import { downloadYaml } from '../../../pricing-editor/services/export.service';
import ConfigurationSpaceView from '../../components/configuration-space-view';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from '../../../core/hooks/useRouter';
import { transitionDefault } from '../../../core/utils/motion-variants';
import customConfirm from '../../../core/utils/custom-confirm';
import customAlert from '../../../core/utils/custom-alert';
import FavoriteButton from '../../components/favorite-button';
import { formatDistanceToNow, parseISO } from 'date-fns';
import PricingCardSkeleton from '../../../core/components/skeletons/pricing-card-skeleton';
import PrivateAccessFallback from '../../components/private-access-fallback';
import HarveyChat from '../../../core/components/harvey-chat';
import type { SuggestedQuestion } from '../../../core/components/harvey-chat';
import type { EntityPermissions } from '../../../organization/types/permissions';
import PricingAnalyticsTab from '../../components/pricing-analytics-tab';
import PricingDatasheetTab from '../../components/pricing-datasheet-tab';
import { useBetaFeature } from '../../../beta/hooks/useBetaFeatures';
import { isApiProduct } from '../../utils/api-product';
import PricingVersionsTab from '../../components/pricing-versions-tab';
import PricingVersionGraph from '../../components/pricing-version-graph';
import PricingSettingsTab from '../../components/pricing-settings-tab';
import VersionsVisibilityModal from '../../components/versions-visibility-modal';
import PricingLinkModal from '../../components/pricing-link-modal';
import PricingImportModal from '../../components/pricing-import-modal';
import GetPricingMenu from '../../components/get-pricing-menu';
import NewVersionMenu from '../../components/new-version-menu';
import ForkPricingModal from '../../components/fork-pricing-modal';
import ForkProposal, { type ForkParentLocation } from '../../components/fork-proposal-modal';
import PricingPullRequestsTab from '../../components/pricing-pull-requests';
import type { VersionData, Tab, TreeAnalytics } from '../../types/card';
import type { CreatedPullRequest, PullRequestMergeResult } from '../../types/pull-requests';
import { formatAnalyticsPrice, hasAnalytics } from '../../../core/utils/pricing-analytics';
import { pricingVersionNameMatches } from './pricing-version-validation';
import UploadChecklistModal from '../../../core/components/upload-checklist-modal';
import { useUploadChecklist } from '../../../core/hooks/useUploadChecklist';
import { pricingUploadChecks, runPricingUpload } from '../../../core/utils/upload-checklist-run';
import type { CheckDefinition } from '../../../core/utils/upload-checks';
import { pickRequestedVersion } from './requested-version';
import RobotsMeta from '../../components/robots-meta';
import AnonymousLinkDialog from '../../components/anonymous-link-dialog';
import { useAnonymousLinksApi } from '../../api/anonymousLinksApi';
import {
  changeVisibility,
  pricingVisibility,
  visibilityChangeBody,
  type PricingVisibilityChoice,
} from '../../../core/utils/pricing-visibility';

/** What this page checks of an imported version before uploading it. */
const IMPORT_VERSION_CHECKS: CheckDefinition[] = [
  { id: 'version', label: 'Version not published yet', group: 'file' },
  { id: 'name', label: 'Same name as this pricing', group: 'file' },
];

export default function CardPage() {
  const { organizationId, slug } = useParams<{ organizationId: string; slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const collectionParam = searchParams.get('collection');
  const collectionSlug =
    collectionParam && !['undefined', 'null'].includes(collectionParam) ? collectionParam : null;
  // Set by version permanent links (`/p/{pricingId}?version=…`): the version id, or its name.
  const requestedVersion = searchParams.get('version');
  // `?tab=pull-requests&pr=<id>` opens the Pull requests tab on that pull request.
  const tabParam = searchParams.get('tab');
  const prParam = searchParams.get('pr');
  const selectedPullRequest = isPullRequestId(prParam) ? prParam : null;
  const router = useRouter();
  const {
    getPricingBySlug,
    getPricingPermissions,
    removePricingVersion,
    removePricingBySlug,
    updatePricing,
    updatePricingVersionVisibility,
    createPricingVersion,
    forkPricing,
    getPricingFollow,
    followPricing,
    unfollowPricing,
  } = usePricingsApi();
  const { getOrgMembers } = useOrganizationsApi();
  const { listPullRequests } = usePricingPullRequestsApi();
  const { listAnonymousLinks } = useAnonymousLinksApi();
  const { authUser } = useAuth();
  const { addRecentPricing } = useRecentItems();
  const importChecklist = useUploadChecklist();

  const [versions, setVersions] = useState<VersionData[]>([]);
  // null until known: the button stays hidden for guests and while the status loads.
  const [isFollowing, setIsFollowing] = useState<boolean | null>(null);
  const [isTogglingFollow, setIsTogglingFollow] = useState(false);
  const [currentVersion, setCurrentVersion] = useState<VersionData | null>(null);
  const [pricing, setPricing] = useState<(Pricing & { name?: string }) | null>(null);
  const [pricingId, setPricingId] = useState<string>();
  // The pricing's ETag as loaded, sent back in If-Match with every change made here.
  const [etag, setEtag] = useState<string>();
  const [pricingName, setPricingName] = useState<string>('');
  // Left out of listings for who may not read its private versions ("anyone with the link").
  const [unlisted, setUnlisted] = useState(false);
  const [yamlText, setYamlText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>(tabParam === 'pull-requests' ? 'pull-requests' : 'overview');
  // Open pull requests the caller sees, shown on the tab; null until known.
  const [openPullRequests, setOpenPullRequests] = useState<number | null>(null);
  // Beta: API products (custom.type: api-product in the version shown) get a Datasheet tab.
  const datasheetEnabled = useBetaFeature('pricing-datasheet');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingYaml, setIsLoadingYaml] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkDescription, setLinkDescription] = useState<string>();
  const [canDelete, setCanDelete] = useState(false);
  const [entityPermissions, setEntityPermissions] = useState<EntityPermissions | null>(null);
  const [showVisibilityModal, setShowVisibilityModal] = useState(false);
  const [orgDisplayName, setOrgDisplayName] = useState<string | null>(null);
  const [collectionName, setCollectionName] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showForkModal, setShowForkModal] = useState(false);
  const [showAnonymousDialog, setShowAnonymousDialog] = useState(false);

  useEffect(() => {
    if (!organizationId) return;
    getPublicOrganization(organizationId)
      .then(org => setOrgDisplayName(org.displayName || org.name))
      .catch(() => setOrgDisplayName(null));
  }, [organizationId]);

  useEffect(() => {
    if (!slug || !organizationId) return;
    setIsLoading(true);
    getPricingBySlug(slug, organizationId, collectionSlug)
      .then(async data => {
        setPricingId(data.pricingId);
        setEtag(data.etag);
        setPricingName(data.name ?? slug);
        setUnlisted(data.unlisted === true);
        setCollectionName(data.collection?.name ?? null);
        const vers = (data.versions ?? []) as VersionData[];
        setVersions(vers);
        const initialVersion = pickRequestedVersion(vers, requestedVersion);
        if (initialVersion) {
          setCurrentVersion(initialVersion);
        }
        try {
          const members = await getOrgMembers(organizationId);
          const me = members.find((m: any) => m.user.username === authUser.user?.username);
          setCanDelete(me ? me.role === 'OWNER' || me.role === 'ADMIN' : false);
        } catch {
          setCanDelete(false);
        }

        // CREATE ("POST") publishes versions: only then is New version offered, with its
        // editors and Upload file. Anyone else who reads the pricing proposes pull requests.
        if (authUser.isAuthenticated) {
          try {
            setEntityPermissions(await getPricingPermissions(organizationId, slug, collectionSlug));
          } catch {
            setEntityPermissions(null);
          }
        }
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, [slug, organizationId, collectionSlug, requestedVersion]);

  // A link to a pull request followed while the page is already open.
  useEffect(() => {
    if (tabParam === 'pull-requests') setTab('pull-requests');
  }, [tabParam]);

  useEffect(() => {
    setOpenPullRequests(null);
    if (!authUser.isAuthenticated || !pricingId) return;
    let active = true;
    listPullRequests(pricingId, { status: 'open' })
      .then(result => {
        if (active) setOpenPullRequests(result.counts.open);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pricingId, authUser.isAuthenticated, listPullRequests]);

  useEffect(() => {
    setIsFollowing(null);
    if (!authUser.isAuthenticated || !slug || !organizationId) return;
    let active = true;
    getPricingFollow(organizationId, slug)
      .then(result => {
        if (active) setIsFollowing(result.following);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [slug, organizationId, authUser.isAuthenticated, getPricingFollow]);

  const handleToggleFollow = async () => {
    if (!organizationId || !slug || isFollowing === null) return;
    setIsTogglingFollow(true);
    try {
      const result = isFollowing
        ? await unfollowPricing(organizationId, slug)
        : await followPricing(organizationId, slug);
      setIsFollowing(result.following);
    } catch (error) {
      customAlert(`Could not update follow: ${(error as Error).message}`, 'error');
    } finally {
      setIsTogglingFollow(false);
    }
  };

  useEffect(() => {
    if (!authUser.isAuthenticated || !slug || !organizationId) return;
    addRecentPricing({
      id: `${organizationId}/${slug}`,
      name: slug,
      orgId: organizationId,
      orgName: organizationId,
    });
  }, [slug, organizationId, authUser.isAuthenticated]);

  useEffect(() => {
    if (!currentVersion?.yaml) return;
    setIsLoadingYaml(true);
    setErrors([]);
    const url = currentVersion.yaml.startsWith('http')
      ? currentVersion.yaml
      : `${import.meta.env.VITE_API_URL}${currentVersion.yaml}`;
    fetch(url, pricingYamlRequestInit(url, authUser?.token))
      .then(r => r.text())
      .then(async text => {
        setYamlText(text);
        try {
          setPricing(await parsePricingForRender(text));
        } catch (err) {
          setErrors([(err as Error).message]);
          setPricing(null);
        }
      })
      .catch(() => {
        setYamlText('');
        setPricing(null);
      })
      .finally(() => setIsLoadingYaml(false));
  }, [currentVersion, authUser?.token]);

  const handleApplyVariables = async (variables: Record<string, unknown>) => {
    if (!yamlText) return;
    try {
      const newYaml = withVariables(yamlText, variables);
      setYamlText(newYaml);
      setPricing(await parsePricingForRender(newYaml));
      setErrors([]);
    } catch (e) {
      setErrors([(e as Error).message]);
    }
  };

  const filteredVersions = useMemo(() => {
    let list = versions;
    if (dateFrom) list = list.filter(v => v.createdAt >= dateFrom);
    if (dateTo) list = list.filter(v => v.createdAt <= dateTo + 'T23:59:59');
    return list;
  }, [versions, dateFrom, dateTo]);

  // Versions without analytics are left out of the charts instead of plotted as zeros.
  const chartData = useMemo(() => {
    const entries = filteredVersions.slice().reverse().filter(v => hasAnalytics(v.analytics));
    const data = entries.map(v => ({
      date: new Date(v.createdAt).toLocaleDateString(),
      minPrice: v.analytics?.minSubscriptionPrice ?? 0,
      maxPrice: v.analytics?.maxSubscriptionPrice ?? 0,
      avgPrice: ((v.analytics?.minSubscriptionPrice ?? 0) + (v.analytics?.maxSubscriptionPrice ?? 0)) / 2,
      configs: v.analytics?.configurationSpaceSize ?? 0,
      plans: v.analytics?.numberOfPlans ?? 0,
      features: v.analytics?.numberOfFeatures ?? 0,
      addOns: v.analytics?.numberOfAddOns ?? 0,
      usageLimits: v.analytics?.numberOfUsageLimits ?? 0,
    }));
    if (entries.length > 0) {
      const firstDate = new Date(entries[0].createdAt);
      const zeroDate = new Date(firstDate);
      zeroDate.setHours(zeroDate.getHours() - 24);
      data.unshift({
        date: zeroDate.toLocaleDateString(),
        minPrice: 0,
        maxPrice: 0,
        avgPrice: 0,
        configs: 0,
        plans: 0,
        features: 0,
        addOns: 0,
        usageLimits: 0,
      });
    }
    return data;
  }, [filteredVersions]);

  const a = currentVersion && hasAnalytics(currentVersion.analytics) ? currentVersion.analytics : null;
  const aSafe = a
    ? (Object.fromEntries(
        Object.entries(a).map(([k, v]) => [k, typeof v === 'number' ? v : 0])
      ) as unknown as TreeAnalytics)
    : null;

  const handleDownload = (v: VersionData) => {
    const url = v.yaml.startsWith('http') ? v.yaml : `${import.meta.env.VITE_API_URL}${v.yaml}`;
    fetch(url, pricingYamlRequestInit(url, authUser?.token))
      .then(r => r.text())
      .then(text => downloadYaml(text))
      .catch(() => {});
  };

  const buildEditorPath = (v: VersionData, mode: 'visual' | 'code') => {
    const params = new URLSearchParams({ source: `${organizationId}/${slug}`, version: v.version, mode });
    if (collectionSlug) params.set('collection', collectionSlug);
    return `/editor?${params.toString()}`;
  };

  const handleOpenInEditor = (v: VersionData) => {
    window.open(buildEditorPath(v, 'code'), '_blank');
  };

  const handleNewVersionInEditor = (mode: 'visual' | 'code') => {
    const latest = versions[0];
    if (latest && organizationId && slug) {
      const publishedPricing: PublishedEditorSource = {
        organizationId, slug, collectionSlug: collectionSlug || null,
        name: pricingName || slug, version: latest.version, yaml: latest.yaml,
        pricingId, versionId: latest.id,
      };
      router.push(buildEditorPath(latest, mode), { state: { publishedPricing } });
    }
  };

  const handleCopyLink = (v: VersionData) => {
    // The YAML file of a private version is only served to callers who may
    // read it, so a direct link would not work for anyone else. Offer the
    // pricing's permanent link instead.
    if (v.private && pricingId) {
      setLinkUrl(permanentLinkUrl('p', pricingId));
      setLinkDescription(
        'This version is private, so its YAML file is only available to signed-in users who can see it. This is the permanent link to the pricing instead: people with access see every version, everyone else only the public ones.'
      );
    } else {
      setLinkUrl(v.yaml.startsWith('http') ? v.yaml : `${import.meta.env.VITE_API_URL}${v.yaml}`);
      setLinkDescription(undefined);
    }
    setShowLinkModal(true);
  };

  const handleDownloadAllVersions = async () => {
    if (!pricingId) return;
    try {
      const response = await fetch(
        `${import.meta.env.VITE_API_URL}/public/pricings/${pricingId}/download`,
        {
          headers: authUser?.token ? { Authorization: `Bearer ${authUser.token}` } : undefined,
        }
      );
      if (!response.ok) throw new Error('Unable to download pricing versions');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${pricingName || 'pricing'}-versions.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      customAlert('Unable to download pricing versions.', 'error');
    }
  };

  // A change refused because the pricing changed after it was loaded (412):
  // offers to reload instead of showing a generic error. Returns whether it was one.
  const offerReloadIfChanged = (error: unknown) => {
    if (!isPricingChangedError(error)) return false;
    customConfirm(PRICING_CHANGED_MESSAGE, { confirmLabel: 'Reload', cancelLabel: 'Not now' })
      .then(() => window.location.reload())
      .catch(() => {});
    return true;
  };

  // Shared by the trash icon in the versions list and the button in Settings.
  const handleDeleteVersion = (target: VersionData) => {
    if (!slug) return;
    customConfirm(
      `Are you sure you want to delete version ${target.version}? This action is irreversible.`,
      { danger: true }
    )
      .then(() => {
        removePricingVersion(organizationId || '', slug, target.version, etag)
          .then(result => {
            setEtag(result.etag);
            const remaining = versions.filter(x => x.id !== target.id);
            setVersions(remaining);
            // The version on screen only changes when it was the one deleted.
            setCurrentVersion(current =>
              current && current.id !== target.id ? current : (remaining[0] ?? null)
            );
            customAlert(`Version ${target.version} deleted successfully`, 'success');
          })
          .catch(error => {
            if (offerReloadIfChanged(error)) return;
            customAlert(
              'An error has occurred while deleting the version. Please, try again later.',
              'error'
            );
          });
      })
      .catch(() => {});
  };

  // Privacy belongs to each version and the listing to the pricing: the settings
  // describe the pricing as a whole, so some public and some private versions are "Mixed".
  const visibility = pricingVisibility(versions, unlisted);

  const setVersionsPrivacy = (isPrivate: boolean, shouldChange: (v: VersionData) => boolean) => {
    setVersions(prev => prev.map(v => (shouldChange(v) ? { ...v, private: isPrivate } : v)));
    setCurrentVersion(prev =>
      prev && shouldChange(prev) ? { ...prev, private: isPrivate } : prev
    );
  };

  // The eye in the versions list: one version at a time.
  const handleToggleVersionVisibility = async (v: VersionData) => {
    if (!slug || !organizationId) return;
    const isPrivate = !v.private;
    try {
      const result = await updatePricingVersionVisibility(organizationId, slug, v.version, isPrivate, etag);
      setEtag(result.etag);
      setVersionsPrivacy(isPrivate, candidate => candidate.id === v.id);
    } catch (error) {
      if (offerReloadIfChanged(error)) return;
      customAlert(`Error: ${(error as Error).message}`, 'error');
    }
  };

  // The setting in the Settings tab: every version at once, and whether it is listed.
  const handleVisibilityChange = (value: string) => {
    if (!slug || !organizationId) return;
    const target: PricingVisibilityChoice = value === 'Private' || value === 'Unlisted' ? value : 'Public';
    if (target === visibility) return;
    // Listing the pricing, and making every version visible, exposes who published it to whoever holds its links.
    void changeVisibility(target, {
      unlisted,
      versions: versions.length,
      listLinks: pricingId ? () => listAnonymousLinks(pricingId) : undefined,
      confirm: customConfirm,
      apply: async () => {
        try {
          const body = visibilityChangeBody(target);
          const result = await updatePricing(organizationId, slug, collectionSlug ?? '', body, etag);
          setEtag(result.etag);
          if (body.unlisted !== undefined) setUnlisted(body.unlisted);
          setVersionsPrivacy(body.private, () => true);
          customAlert(
            `${versions.length > 1 ? 'All versions are' : 'Pricing is'} now ${target === 'Unlisted' ? 'visible to anyone with the link, and unlisted' : target.toLowerCase()}`,
            'success'
          );
        } catch (error) {
          if (offerReloadIfChanged(error)) return;
          customAlert(`Error: ${(error as Error).message}`, 'error');
        }
      },
    });
  };

  // The anonymous link dialog unlists the pricing, or makes a private version
  // visible, before sharing it; each change passes its ETag on to the next.
  const handleMakeUnlisted = async () => {
    if (!slug || !organizationId) return undefined;
    const result = await updatePricing(organizationId, slug, collectionSlug ?? '', { unlisted: true }, etag);
    setEtag(result.etag);
    setUnlisted(true);
    return result.etag as string | undefined;
  };

  const handleMakeVersionVisible = async (target: VersionData, currentEtag: string | undefined) => {
    if (!slug || !organizationId) return undefined;
    const result = await updatePricingVersionVisibility(organizationId, slug, target.version, false, currentEtag ?? etag);
    setEtag(result.etag);
    setVersionsPrivacy(false, candidate => candidate.id === target.id);
    return result.etag as string | undefined;
  };

  const handleRename = (newName: string) => {
    if (!slug) return;
    customConfirm(
      `Are you sure you want to rename this pricing to "${newName}"? You'll be redirected to the new URL.`,
      { danger: false }
    )
      .then(() => {
        updatePricing(organizationId!, slug, collectionSlug ?? '', { name: newName }, etag)
          .then((data: any) => {
            if (data?.error) {
              customAlert(`Error: ${data.error}`, 'error');
              return;
            }
            setEtag(data?.etag);
            const newSlug = data?.slug ?? slug;
            setPricingName(newName);
            customAlert('Pricing renamed successfully', 'success');
            if (newSlug !== slug) {
              router.push(
                `/pricings/${organizationId}/${newSlug}${collectionSlug ? `?collectionSlug=${collectionSlug}` : ''}`
              );
            }
          })
          .catch((error: Error) => {
            if (offerReloadIfChanged(error)) return;
            customAlert(`Error: ${error.message}`, 'error');
          });
      })
      .catch(() => {});
  };

  const handleDeleteCurrentVersion = () => {
    if (currentVersion) handleDeleteVersion(currentVersion);
  };

  const handleDeletePricing = () => {
    if (!slug) return;
    customConfirm('Are you sure you want to delete this pricing? This action is irreversible.', {
      danger: true,
    })
      .then(() => {
        if (!organizationId) {
          customAlert('Organization ID is missing. Cannot delete pricing.', 'error');
          return;
        }
        removePricingBySlug(organizationId, slug, collectionSlug ?? undefined, etag)
          .then(() => {
            customConfirm('Pricing deleted successfully. Do you want to return to the main page?', {
              danger: false,
            })
              .then(() => router.push('/'))
              .catch(() => router.push('/pricings'));
          })
          .catch(error => {
            if (offerReloadIfChanged(error)) return;
            customAlert(
              'An error has occurred while removing the pricing. Please, try again later.',
              'error'
            );
          });
      })
      .catch(() => {});
  };

  // The checks of an imported version run in a checklist: the file, then this
  // pricing's own (the version is new, the name matches), then SPHERE's answer.
  const handleImportVersion = (file: File) => {
    if (!slug || !organizationId) return;
    const pricingSlug = slug;
    const pricingOrganizationId = organizationId;
    const currentName = pricingName || pricingSlug;

    const run = importChecklist.begin({
      title: 'Adding a new version',
      subject: file.name,
      checks: pricingUploadChecks({ readsFile: true, preflightChecks: IMPORT_VERSION_CHECKS }),
    });
    void runPricingUpload(run, {
      file,
      invalidFileSummary: 'The uploaded file is not a valid Pricing2Yaml file. Nothing was published.',
      preflight: async (uploadedPricing, checks) => {
        const versionTaken = versions.some(v => v.version === uploadedPricing.version);
        const versionMessage = `Version "${uploadedPricing.version}" already exists. Please upload a file with a different version.`;
        await checks.run('version', () =>
          versionTaken
            ? { id: 'version', status: 'failed', message: versionMessage }
            : { id: 'version', status: 'passed', detail: uploadedPricing.version }
        );
        if (versionTaken) return { stop: 'failed', error: versionMessage };

        if (pricingVersionNameMatches(uploadedPricing.saasName, pricingName)) {
          await checks.run('name', () => ({ id: 'name', status: 'passed', detail: uploadedPricing.saasName }));
          return;
        }
        const proceed = await checks.ask('name', {
          message: `The uploaded pricing is named "${uploadedPricing.saasName}", which does not match the current pricing name "${currentName}".`,
          text: `Add it to ${currentName} anyway?`,
          confirmLabel: 'Add anyway',
          cancelLabel: 'Cancel',
        });
        return proceed ? undefined : { stop: 'cancelled' };
      },
      upload: uploadedPricing => {
        const formData = new FormData();
        // Multer chooses the file path while parsing multipart data, so these fields
        // must precede the file.
        formData.append('saasName', currentName);
        formData.append('version', uploadedPricing.version);
        formData.append('yaml', file);
        formData.append('private', 'false');
        return createPricingVersion(formData, pricingOrganizationId, pricingSlug, uploadedPricing.version);
      },
      success: (_created, uploadedPricing) => ({
        summary: `Version ${uploadedPricing.version} was added to ${currentName}.`,
        done: {
          label: 'Done',
          onDone: () => {
            customAlert('New version added successfully', 'success');
            setShowImportModal(false);
            getPricingBySlug(pricingSlug, pricingOrganizationId, collectionSlug).then(async data => {
              setEtag(data.etag);
              const vers = (data.versions ?? []) as VersionData[];
              setVersions(vers);
              if (vers.length > 0) {
                setCurrentVersion(vers[0]);
              }
            });
          },
        },
      }),
    });
  };

  // A merge publishes a new version: the page takes the pricing's new ETag at once
  // (a second merge would otherwise be refused) and reads the versions again.
  const handlePullRequestMerged = (result: PullRequestMergeResult) => {
    if (result.etag) setEtag(result.etag);
    if (!slug || !organizationId) return;
    getPricingBySlug(slug, organizationId, collectionSlug)
      .then(data => {
        setEtag(data.etag);
        const vers = (data.versions ?? []) as VersionData[];
        setVersions(vers);
        if (vers.length > 0) setCurrentVersion(vers[0]);
      })
      .catch(() => {});
  };

  const handleFork = async (targetOrganizationId: string, name?: string) => {
    if (!organizationId || !slug || !currentVersion) throw new Error('Pricing not loaded yet');
    return forkPricing(organizationId, slug, currentVersion.version, targetOrganizationId, name);
  };

  const handleViewOrigin = (forkedFrom: NonNullable<VersionData['forkedFrom']>) => {
    const url = `/pricings/${forkedFrom.organizationId}/${forkedFrom.slug}${forkedFrom.collectionSlug ? `?collection=${forkedFrom.collectionSlug}` : ''}`;
    router.push(url);
  };

  // A proposal from this fork opens on the pricing it was forked from.
  const handleForkProposed = (pullRequest: CreatedPullRequest, parent: ForkParentLocation) => {
    const query = new URLSearchParams({ tab: 'pull-requests', pr: pullRequest.id });
    if (parent.collectionSlug) query.set('collection', parent.collectionSlug);
    router.push(`/pricings/${parent.organizationId}/${parent.slug}?${query.toString()}`);
  };

  const handleForkSuccess = (result: { slug: string; _organizationId: string }) => {
    setShowForkModal(false);
    customAlert('Pricing forked successfully', 'success');
    router.push(`/pricings/${result._organizationId}/${result.slug}`);
  };

  const showSettingsTab = entityPermissions?.PUT || entityPermissions?.DELETE;
  // Pull requests need a SPHERE session: the tab is not offered to visitors.
  const showPullRequestsTab = authUser.isAuthenticated && Boolean(pricingId);
  const activeTab: Tab = tab === 'pull-requests' && !showPullRequestsTab ? 'overview' : tab;

  // The URL keeps the tab only for pull requests (and the one open), replacing the entry.
  const replaceQuery = (change: (query: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams);
    change(next);
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  };

  const selectTab = (next: Tab) => {
    setTab(next);
    replaceQuery(query => {
      query.delete('pr');
      if (next === 'pull-requests') query.set('tab', next);
      else query.delete('tab');
    });
  };

  // A merged pull request links to the version it published, shown on the Overview tab
  // (a new history entry, so Back returns to the pull request).
  const versionQuery = (versionId: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete('tab');
    next.delete('pr');
    next.set('version', versionId);
    return next;
  };
  const versionHref = (versionId: string) =>
    `${import.meta.env.BASE_URL.replace(/\/$/, '')}/pricings/${organizationId}/${slug}?${versionQuery(versionId).toString()}`;
  const openVersion = (versionId: string) => {
    const known = versions.find(version => version.id === versionId);
    if (known) setCurrentVersion(known);
    setTab('overview');
    setSearchParams(versionQuery(versionId));
  };

  const selectPullRequest = (id: string | null) =>
    replaceQuery(query => {
      query.set('tab', 'pull-requests');
      if (id) query.set('pr', id);
      else query.delete('pr');
    });
  const showDatasheet = datasheetEnabled && isApiProduct(pricing);
  const isPrivateNoAccess = !entityPermissions?.GET && !currentVersion;

  const pricingSuggestions: SuggestedQuestion[] = useMemo(() => {
    if (!a)
      return [
        {
          id: 'overview',
          label: 'Give me an overview of this pricing',
          question:
            'Can you give me an overview of this pricing structure? What are the main plans and features?',
        },
        {
          id: 'compare',
          label: 'Compare plans and their differences',
          question:
            'What are the differences between the available plans? Which one offers the best value?',
        },
        {
          id: 'optimize',
          label: 'Suggest improvements for this pricing',
          question:
            'Do you see any opportunities to improve this pricing strategy? Any redundancies or gaps?',
        },
      ];
    return [
      {
        id: 'cheapest',
        label: `Find the cheapest plan with the most features`,
        question: `Which is the most affordable configuration that includes the maximum number of features in ${pricingName}?`,
      },
      {
        id: 'compare',
        label: 'Compare all plans side by side',
        question: `Can you compare all the plans in ${pricingName}? What are the key differences and which offers the best value?`,
      },
      {
        id: 'gaps',
        label: 'Identify gaps in the pricing strategy',
        question: `Are there any gaps or missing tiers in the ${pricingName} pricing? Could there be a plan that captures users between tiers?`,
      },
      {
        id: 'redundancies',
        label: 'Check for redundant plans or features',
        question: `Are there any redundant plans or overlapping features in ${pricingName}? How could the pricing be streamlined?`,
      },
    ];
  }, [a, pricingName]);

  // A version that is no API product, or beta features turned off, leaves the Datasheet tab.
  useEffect(() => {
    if (tab === 'datasheet' && !showDatasheet && !isLoadingYaml) setTab('overview');
  }, [tab, showDatasheet, isLoadingYaml]);

  if (isLoading) return <PricingCardSkeleton />;

  return (
    <>
      <Helmet>
        <title>SPHERE - {pricingName}</title>
      </Helmet>
      {/* An unlisted pricing stays out of search engines too. */}
      {unlisted && <RobotsMeta />}
      <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">
        {/* Breadcrumb + header */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transitionDefault}
          className="mb-6"
        >
          <div className="mb-2 flex items-center gap-2 text-xs text-tp-steel">
            <button
              type="button"
              onClick={() => router.push(`/orgs/${organizationId}`)}
              className="cursor-pointer hover:text-tp-ink"
            >
              {orgDisplayName || 'Organization'}
            </button>
            <span>/</span>
            {collectionSlug && (
              <>
                <button
                  type="button"
                  onClick={() => router.push(`/collections/${organizationId}/${collectionSlug}`)}
                  className="cursor-pointer hover:text-tp-ink"
                >
                  {collectionName || collectionSlug}
                </button>
                <span>/</span>
              </>
            )}
            <span className="text-tp-ink">{pricingName}</span>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="font-display text-2xl font-normal text-tp-ink">{pricingName}</h1>
                <FavoriteButton pricingId={pricingId} pricingName={pricingName} size="md" />
              </div>
              {currentVersion && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-tp-steel">
                  {versions.length > 1 ? (
                    <select
                      aria-label="Pricing version"
                      value={currentVersion.id}
                      onChange={e => { const v = versions.find(x => x.id === e.target.value); if (v) setCurrentVersion(v); }}
                      className="h-7 cursor-pointer rounded-lg border border-tp-input-border bg-tp-input-bg px-2 text-xs font-medium text-tp-ink focus:border-tp-primary focus:outline-none"
                    >
                      {versions.map(v => <option key={v.id} value={v.id}>{v.version}</option>)}
                    </select>
                  ) : (
                    <span className="rounded-lg border border-tp-input-border bg-tp-input-bg px-2 py-1 text-xs font-medium text-tp-ink">{currentVersion.version}</span>
                  )}
                  <span>· Updated {formatDistanceToNow(parseISO(currentVersion.createdAt))} ago</span>
                </div>
              )}
              {currentVersion?.forkedFrom && (
                <button
                  type="button"
                  onClick={() => handleViewOrigin(currentVersion.forkedFrom!)}
                  className="mt-1 cursor-pointer text-left text-xs text-tp-steel underline decoration-dotted hover:text-tp-ink"
                >
                  Forked from {currentVersion.forkedFrom.name} (version{' '}
                  {currentVersion.forkedFrom.version})
                  {currentVersion.forkedFrom.collectionName
                    ? ` in ${currentVersion.forkedFrom.collectionName}`
                    : ''}
                  {' · '}
                  {currentVersion.forkedFrom.organizationDisplayName}
                </button>
              )}
              {authUser.isAuthenticated && pricingId && (
                <ForkProposal
                  forkPricingId={pricingId}
                  forkedFrom={versions.find(v => v.forkedFrom)?.forkedFrom ?? null}
                  canCreate={Boolean(entityPermissions?.CREATE)}
                  latestVersionId={versions[0]?.id}
                  onProposed={handleForkProposed}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {authUser.isAuthenticated && isFollowing !== null && (
                <button
                  type="button"
                  onClick={handleToggleFollow}
                  disabled={isTogglingFollow}
                  aria-pressed={isFollowing}
                  title={isFollowing ? 'Stop getting notified of new versions' : 'Get notified when a new version is published'}
                  className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors focus:border-tp-primary focus:outline-none disabled:cursor-wait disabled:opacity-60 ${
                    isFollowing
                      ? 'border-tp-primary bg-tp-primary/10 text-tp-ink hover:bg-tp-primary/15'
                      : 'border-tp-input-border bg-tp-input-bg text-tp-ink hover:bg-tp-surface'
                  }`}
                >
                  <svg
                    className="h-3.5 w-3.5"
                    fill={isFollowing ? 'currentColor' : 'none'}
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
                    />
                  </svg>
                  {isFollowing ? 'Following' : 'Follow'}
                </button>
              )}
              {authUser.isAuthenticated && currentVersion && (
                <button
                  type="button"
                  onClick={() => setShowForkModal(true)}
                  className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-tp-input-border bg-tp-input-bg px-3 text-xs text-tp-ink transition-colors hover:bg-tp-surface focus:border-tp-primary focus:outline-none"
                >
                  <svg
                    className="h-3.5 w-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M8.25 6.75a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zm0 0v3.75m0 0a2.25 2.25 0 102.25 2.25M8.25 10.5a2.25 2.25 0 002.25 2.25m6-9v3.75m0 0a2.25 2.25 0 11-2.25 2.25m2.25-2.25a2.25 2.25 0 00-2.25 2.25m0 0v5.25a2.25 2.25 0 01-2.25 2.25h-1.5"
                    />
                  </svg>
                  Fork
                </button>
              )}
              {entityPermissions?.CREATE && (
                <NewVersionMenu
                  onVisualEditor={() => handleNewVersionInEditor('visual')}
                  onCodeEditor={() => handleNewVersionInEditor('code')}
                  onUploadFile={() => setShowImportModal(true)}
                />
              )}
              <GetPricingMenu
                pricingId={pricingId}
                yamlLink={currentVersion?.yaml}
                onCopyYamlLink={() => currentVersion && handleCopyLink(currentVersion)}
                onDownloadCurrent={() => currentVersion && handleDownload(currentVersion)}
                onDownloadAll={handleDownloadAllVersions}
                onAnonymousLink={entityPermissions?.PUT && currentVersion ? () => setShowAnonymousDialog(true) : undefined}
              />
            </div>
          </div>
        </motion.div>

        {/* Stats */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...transitionDefault, delay: 0.05 }}
          className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4"
        >
          {[
            { l: 'Configurations', v: a?.configurationSpaceSize?.toLocaleString() ?? '—' },
            { l: 'Min price', v: formatAnalyticsPrice(a?.minSubscriptionPrice, currentVersion?.currency ?? pricing?.currency) },
            { l: 'Max price', v: formatAnalyticsPrice(a?.maxSubscriptionPrice, currentVersion?.currency ?? pricing?.currency) },
            { l: 'Versions', v: String(versions.length) },
          ].map(s => (
            <div key={s.l} className="rounded-xl border border-tp-hairline bg-tp-canvas p-3">
              <p className="text-[11px] text-tp-steel">{s.l}</p>
              <p className="mt-0.5 text-lg font-semibold text-tp-ink">{s.v}</p>
            </div>
          ))}
        </motion.div>

        <PricingCardTabs
          tab={activeTab}
          setTab={selectTab}
          showSettingsTab={!!showSettingsTab}
          showDatasheet={showDatasheet}
          showPullRequests={showPullRequestsTab}
          openPullRequests={openPullRequests}
        />

        <AnimatePresence mode="wait">
          {activeTab === 'overview' && <PricingCardOverview isPrivateNoAccess={isPrivateNoAccess} isLoadingYaml={isLoadingYaml} pricing={pricing} errors={errors} handleApplyVariables={handleApplyVariables} aSafe={aSafe} yamlText={yamlText} hasVersion={!!currentVersion} />}

          {/* DATASHEET (beta) */}
          {tab === 'datasheet' && showDatasheet && organizationId && slug && (
            <PricingDatasheetTab organizationId={organizationId} slug={slug} collectionSlug={collectionSlug} />
          )}

          {/* ANALYTICS */}
          {activeTab === 'analytics' && (
            <motion.div
              key="analytics"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={transitionDefault}
            >
              {isPrivateNoAccess ? (
                <PrivateAccessFallback />
              ) : (
                <PricingAnalyticsTab
                  chartData={chartData}
                  emptyMessage={
                    versions.some(v => hasAnalytics(v.analytics))
                      ? undefined
                      : 'The analytics of this pricing are not available. You can still view, edit and publish its versions.'
                  }
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  onDateFromChange={setDateFrom}
                  onDateToChange={setDateTo}
                />
              )}
            </motion.div>
          )}

          {/* CONFIGURATION SPACE */}
          {activeTab === 'config-space' && (
            <motion.div
              key="config-space"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={transitionDefault}
            >
              {isPrivateNoAccess ? (
                <PrivateAccessFallback />
              ) : (
                <>
                  {a && a.configurationSpaceSize && a.configurationSpaceSize > 2000 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-tp-hairline bg-tp-canvas py-16 text-center">
                      <svg
                        className="mb-3 h-10 w-10 text-tp-muted"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={1}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                        />
                      </svg>
                      <p className="text-sm font-medium text-tp-ink">
                        Configuration space too large
                      </p>
                      <p className="mt-1 max-w-md text-xs text-tp-steel">
                        This pricing has {a.configurationSpaceSize.toLocaleString()} configurations.
                        The explorer is only available for pricing with ≤2,000 configurations.
                      </p>
                    </div>
                  ) : organizationId && currentVersion ? (
                    <ConfigurationSpaceView
                      organizationId={organizationId}
                      pricingSlug={slug!}
                      pricingVersion={currentVersion.version}
                    />
                  ) : null}
                </>
              )}
            </motion.div>
          )}

          {/* VERSIONS */}
          {activeTab === 'versions' && (
            <motion.div
              key="versions"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={transitionDefault}
            >
              {isPrivateNoAccess ? (
                <PrivateAccessFallback />
              ) : (
                <div className="space-y-4">
                {organizationId && slug && (
                  <PricingVersionGraph
                    organizationId={organizationId}
                    slug={slug}
                    collectionSlug={collectionSlug}
                    refreshKey={versions.map(v => `${v.id}:${v.private}`).join(',')}
                    currentVersionId={currentVersion?.id ?? null}
                    onSelectVersion={id => {
                      const picked = versions.find(v => v.id === id);
                      if (picked) setCurrentVersion(picked);
                    }}
                  />
                )}
                <PricingVersionsTab
                  versions={versions}
                  currentVersion={currentVersion}
                  canDelete={canDelete}
                  onDownload={handleDownload}
                  onOpenInEditor={handleOpenInEditor}
                  onCopyLink={handleCopyLink}
                  onDelete={handleDeleteVersion}
                  onSelect={v => {
                    setCurrentVersion(v);
                    selectTab('overview');
                  }}
                  canChangeVisibility={!!entityPermissions?.PUT}
                  onToggleVisibility={handleToggleVersionVisibility}
                  onViewOrigin={handleViewOrigin}
                  unlisted={unlisted}
                />
                </div>
              )}
            </motion.div>
          )}

          {/* PULL REQUESTS */}
          {activeTab === 'pull-requests' && pricingId && (
            <motion.div
              key="pull-requests"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={transitionDefault}
            >
              <PricingPullRequestsTab
                pricingId={pricingId}
                selectedId={selectedPullRequest}
                onSelect={selectPullRequest}
                onCountsChange={counts => setOpenPullRequests(counts.open)}
                context={{
                  versions,
                  etag,
                  onMerged: handlePullRequestMerged,
                  onPricingChanged: offerReloadIfChanged,
                  versionHref,
                  openVersion,
                }}
              />
            </motion.div>
          )}

          {/* SETTINGS */}
          {activeTab === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={transitionDefault}
            >
              <PricingSettingsTab
                entityPermissions={entityPermissions}
                visibility={visibility}
                unlisted={unlisted}
                pricingId={pricingId}
                pricingName={pricingName}
                currentVersion={currentVersion}
                versions={versions}
                onVisibilityChange={handleVisibilityChange}
                onShowVersionsVisibility={() => setShowVisibilityModal(true)}
                onRename={handleRename}
                onDeleteCurrentVersion={handleDeleteCurrentVersion}
                onDeletePricing={handleDeletePricing}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* LINK MODAL */}
      {showLinkModal && (
        <PricingLinkModal
          linkUrl={linkUrl}
          description={linkDescription}
          onClose={() => {
            setShowLinkModal(false);
          }}
        />
      )}

      {/* ANONYMOUS LINK */}
      {showAnonymousDialog && pricingId && currentVersion && (
        <AnonymousLinkDialog
          pricingId={pricingId}
          versions={versions}
          selected={currentVersion}
          unlisted={unlisted}
          onMakeUnlisted={handleMakeUnlisted}
          onMakeVersionVisible={handleMakeVersionVisible}
          onClose={() => setShowAnonymousDialog(false)}
        />
      )}

      {/* VERSIONS VISIBILITY MODAL */}
      <AnimatePresence>
        {showVisibilityModal && (
          <VersionsVisibilityModal
            versions={versions}
            currentVersionId={currentVersion?.id}
            unlisted={unlisted}
            onClose={() => setShowVisibilityModal(false)}
          />
        )}
      </AnimatePresence>

      {/* IMPORT MODAL */}
      <AnimatePresence>
        {showImportModal && (
          <PricingImportModal
            pricingName={pricingName}
            onImport={handleImportVersion}
            onClose={() => setShowImportModal(false)}
          />
        )}
      </AnimatePresence>
      <UploadChecklistModal checklist={importChecklist} />

      {/* FORK MODAL */}
      <AnimatePresence>
        {showForkModal && (
          <ForkPricingModal
            pricingName={pricingName}
            onFork={handleFork}
            onClose={() => setShowForkModal(false)}
            onSuccess={handleForkSuccess}
          />
        )}
      </AnimatePresence>

      {/* HARVEY CHAT */}
      <HarveyChat
        yamlContent={yamlText}
        pricingVersion={currentVersion?.version}
        suggestedQuestions={pricingSuggestions}
      />
    </>
  );
}
