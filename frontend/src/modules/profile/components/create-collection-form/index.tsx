import { TermSelector } from '../../../artifacts/TermList';
import { useBetaFeature } from '../../../beta/hooks/useBetaFeatures';
import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import VisibilityOptions from '../../../pricing/components/visibility-options';
import CollectionDescriptionInput from '../collection-description-input';
import PricingSelector from '../pricings-selector';
import OrganizationSelector from '../../../pricing/components/organization-selector';
import SlugPreview from '../../../core/components/slug-preview';
import BlockAlert from '../../../core/components/block-alert';
import { usePricingCollectionsApi } from '../../api/pricingCollectionsApi';
import { useRouter } from '../../../core/hooks/useRouter';
import FileUpload from '../../../core/components/file-upload-input';
import customAlert from '../../../core/utils/custom-alert';
import { Organization, useOrganizationsApi } from '../../../organization/api/organizationsApi';
import { useAuth } from '../../../auth/hooks/useAuth';
import ActionButton from '../../../core/components/action-button';
import UploadChecklistModal from '../../../core/components/upload-checklist-modal';
import { useUploadChecklist } from '../../../core/hooks/useUploadChecklist';
import { COLLECTION_ZIP_CHECKS, runCollectionZipUpload } from '../../../core/utils/upload-checklist-run';
import type { BulkPricingError } from '../../../core/utils/upload-checks';
import { useCollectionImports } from '../../../collection-import/hooks/useCollectionImports';
import type { CollectionImport } from '../../../collection-import/types';

export type CreateCollectionFormFieldProps = {
  value: string;
  onChange: (value: string) => void;
};

/**
 * SPHERE's answer to a collection created from a ZIP: at once with its upload
 * (`import`), whose end fills in `pricingsWithErrors` and `stopped`.
 */
interface BulkCollectionAnswer {
  collection?: { id?: string; slug?: string };
  import?: CollectionImport;
  pricingsWithErrors?: BulkPricingError[];
  stopped?: string;
}

export default function CreateCollectionForm() {
  const [collectionName, setCollectionName] = useState('');
  const [collectionDescription, setCollectionDescription] = useState('');
  const [visibility, setVisibility] = useState('Public');
  const [selectedPricings, setSelectedPricings] = useState<string[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [tabValue, setTabValue] = useState(0);
  const [canCreate, setCanCreate] = useState(true);
  const [dismissedPermissionError, setDismissedPermissionError] = useState(false);

  const { createCollection, createBulkCollection, deleteCollection } = usePricingCollectionsApi();
  const termsEnabled = useBetaFeature('consumption-terms');
  const [termIds, setTermIds] = useState<string[]>([]);
  const checklist = useUploadChecklist();
  const collectionImports = useCollectionImports();
  const { getOrgPermissions } = useOrganizationsApi();
  const { authUser } = useAuth();
  const router = useRouter();
  const prevOrgIdRef = useRef<string | null>(null);
  const [searchParams] = useSearchParams();
  const initialOrgId = searchParams.get('orgId') ?? undefined;

  useEffect(() => {
    const orgId = selectedOrg?.id ?? null;
    if (orgId !== prevOrgIdRef.current) {
      prevOrgIdRef.current = orgId;
      setDismissedPermissionError(false);
      // The selected pricings belong to the previous organization.
      setSelectedPricings([]);
      setTermIds([]);
    }

    if (!selectedOrg) {
      setCanCreate(true);
      return;
    }

    if (authUser.user?.role === 'ADMIN' || selectedOrg.role === 'OWNER' || selectedOrg.role === 'ADMIN') {
      setCanCreate(true);
      return;
    }

    getOrgPermissions(selectedOrg.id, 'collection')
      .then(permissions => {
        const orgScoped = permissions.find(p => p.entitySlug === null && p._userId === authUser.user?.id);
        setCanCreate(orgScoped?.permissions.CREATE ?? false);
      })
      .catch(() => setCanCreate(false));
  }, [selectedOrg, authUser.user?.id, authUser.user?.role, getOrgPermissions]);

  const handleSubmit = (file?: File | null) => {
    if (!selectedOrg) {
      customAlert('Please select an organization', 'warning');
      return;
    }

    const fileToUpload = file instanceof File ? file : null;

    if (!fileToUpload) {
      const collectionToCreate = {
        name: collectionName,
        description: collectionDescription,
        private: visibility === 'Private',
        pricings: selectedPricings,
        ...(termsEnabled ? { consumptionTermIds: termIds } : {}),
      };

      createCollection(collectionToCreate, selectedOrg.id)
        .then(() => {
          router.push('/me/collections');
        })
        .catch(error => {
          // If API returned an Error with status 409, show duplicate alert and keep form
          if (error instanceof Error) {
            customAlert(error.message, 'error');
            return;
          }
          customAlert(error instanceof Error ? error.message : String(error), 'error');
        });
    } else {
      const organizationId = selectedOrg.id;
      const formData = new FormData();

      formData.append('zip', fileToUpload);
      formData.append('name', collectionName);
      formData.append('description', collectionDescription);
      formData.append('private', visibility === 'Private' ? 'true' : 'false');

      // The ZIP's checks run in a checklist; when some of its pricings could not
      // be added, the checklist asks whether to keep the collection.
      const run = checklist.begin({
        title: 'Creating a collection',
        subject: fileToUpload.name,
        checks: COLLECTION_ZIP_CHECKS,
      });
      // Leaving while SPHERE adds the pricings opens the new collection, where they show as they arrive.
      let uploadedSlug: string | undefined;
      void runCollectionZipUpload<BulkCollectionAnswer>(run, {
        file: fileToUpload,
        upload: async () => {
          const answer: BulkCollectionAnswer = await createBulkCollection(formData, organizationId);
          uploadedSlug = answer.collection?.slug;
          return answer;
        },
        // SPHERE adds the pricings in the background, followed (and shown in the corner) wherever the user goes.
        follow: (answer, progress) => {
          if (!answer.import) return null;
          const following = collectionImports.follow(answer.import, job => progress(job.processed, job.total));
          return {
            done: following.done.then(job => ({
              ...answer,
              pricingsWithErrors: job.pricingsWithErrors,
              stopped: job.status === 'failed' ? job.error ?? 'The upload stopped.' : undefined,
            })),
            cancel: following.cancel,
          };
        },
        background: {
          label: 'Keep browsing',
          note: 'SPHERE is adding the pricings. You can keep using SPHERE: the progress stays in the corner and you will be told when it ends.',
          onLeave: () => router.push(uploadedSlug ? `/collections/${organizationId}/${uploadedSlug}` : '/me/collections'),
        },
        // By the slug SPHERE gave the new collection: its name is not always its slug.
        discard: async created => {
          const answer = await deleteCollection(
            organizationId,
            created.collection?.slug ?? collectionName,
            true,
            termsEnabled
          );
          if (answer?.error) throw new Error(answer.error);
        },
        done: { label: 'Go to my collections', onDone: () => router.push('/me/collections') },
      });
    }
  };

  function handleAddCollectionClick() {
    handleSubmit();
  }

  return (
    <form className="flex flex-col gap-3">
      {initialOrgId && (
        <button
          type="button"
          onClick={() => router.push(`/orgs/${initialOrgId}`)}
          className="mb-2 inline-flex w-fit cursor-pointer items-center gap-1.5 text-sm text-tp-steel transition-colors hover:text-tp-ink"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back to organization
        </button>
      )}
      <h2 className="mb-5 text-center text-2xl font-bold">
        Create a collection to store your {termsEnabled ? 'artifacts' : 'pricings'}
      </h2>

      <div className="flex items-end gap-1">
        <div className="flex-1">
          <OrganizationSelector value={selectedOrg} onChange={setSelectedOrg} initialOrgId={initialOrgId} />
        </div>

        <div className="text-4xl text-slate-400">/</div>

        <div className="relative flex-2">
          <label className="absolute -top-8 left-0 block text-base text-slate-700">Collection Name</label>
          <input
            placeholder="e.g. My Collection"
            value={collectionName}
            onChange={e => setCollectionName(e.target.value)}
            className="w-full rounded-md border border-tp-input-border bg-tp-input-bg px-3 py-2 text-sm text-tp-ink outline-none focus:border-tp-primary focus:ring-1 focus:ring-tp-primary/20 dark:focus:ring-tp-primary/20"
          />
        </div>
      </div>

      <SlugPreview value={collectionName} />
      {selectedOrg && !canCreate && !dismissedPermissionError && (
        <BlockAlert variant="error" onDismiss={() => setDismissedPermissionError(true)}>
          You don't have permission to create a collection in this organization. Please contact an
          administrator to grant the necessary permissions.
        </BlockAlert>
      )}
      <CollectionDescriptionInput value={collectionDescription} onChange={setCollectionDescription} />
      <VisibilityOptions value={visibility} onChange={setVisibility} />
      <div className="border-b border-slate-300">
        <div className="flex gap-2">
          <button
            type="button"
            className={`cursor-pointer rounded-t-md px-4 py-2 ${tabValue === 0 ? 'bg-tp-primary text-white' : 'bg-slate-100 text-slate-700'}`}
            onClick={() => setTabValue(0)}
          >
            {termsEnabled ? 'Select artifacts' : 'Select unassigned pricings'}
          </button>
          <button
            type="button"
            className={`cursor-pointer rounded-t-md px-4 py-2 ${tabValue === 1 ? 'bg-tp-primary text-white' : 'bg-slate-100 text-slate-700'}`}
            onClick={() => setTabValue(1)}
          >
            Upload collection
          </button>
        </div>
      </div>
      {tabValue === 0 ? (
        <>
          {termsEnabled && selectedOrg && (
            <TermSelector org={selectedOrg.id} value={termIds} change={setTermIds} />
          )}
          <PricingSelector
            organizationId={selectedOrg?.id ?? null}
            value={selectedPricings}
            onChange={setSelectedPricings}
          />{' '}
          <div className="flex items-center justify-center">
            <ActionButton
              text="Add Collection"
              onClick={handleAddCollectionClick}
              disabled={!canCreate}
              className={`mt-5 mb-12 rounded-md px-5 py-2 text-base font-bold cursor-pointer disabled:cursor-not-allowed disabled:bg-tp-primary/50 ${canCreate ? 'bg-tp-primary text-white' : 'bg-slate-200 text-slate-500'}`}
            />
          </div>
        </>
      ) : (
        <>
          {termsEnabled && (
            <p className="text-sm">
              Include YAML pricings and Markdown agreements. Use consumption-terms/name/version.md for
              multiple versions, oldest first.
            </p>
          )}
          <FileUpload
            onSubmit={handleSubmit}
            submitButtonText="Add Collection"
            submitButtonWidth={400}
            isDragActiveText="Drop a collection ZIP here"
            isNotDragActiveText="Drag and drop a collection ZIP here"
            accept={{ 'application/zip': ['.zip'] }}
            disabled={!canCreate}
          />
          <div className="mb-12" />
        </>
      )}
      <UploadChecklistModal checklist={checklist} />
    </form>
  );
}