import fs from 'fs';
import { retrievePricingFromText } from 'pricing4ts/server';
import container from '../config/container';
import MarkdownDocumentRepository from '../repositories/mongoose/MarkdownDocumentRepository';
import PricingRepository from '../repositories/mongoose/PricingRepository';
import { MarkdownDocument } from '../types/models/MarkdownDocument';
import { LeanUser } from '../types/models/User';
import { parseMarkdownUpload } from '../utils/markdown-document';
import { resolvePricingFile } from '../utils/pricing-files';
import PermissionService from './PermissionService';
import PricingService from './PricingService';

/** The `custom.type` of a Pricing2Yaml file that makes it an API product, written exactly so. */
export const API_PRODUCT_TYPE = 'api-product';

/** Whether a parsed pricing declares itself an API product: `custom.type` is exactly "api-product". */
export function declaresApiProduct(pricing: { custom?: Record<string, unknown> } | null | undefined): boolean {
  return pricing?.custom?.type === API_PRODUCT_TYPE;
}

export interface PricingDatasheetView {
  pricingId: string;
  datasheet: Omit<MarkdownDocument, 'id'> | null;
  /** Whether the caller may upload, replace or remove it (PUT on the pricing). */
  canEdit: boolean;
}

type Lookup = { collection?: string };

/**
 * The datasheet of a pricing (beta): one Markdown document per pricing, kept
 * by its identity (pricingId), so it outlives new versions, renames and
 * collection moves, and goes with the pricing when its last version is deleted
 * (see the delete hooks of `PricingMongoose`).
 *
 * It is read by whoever may read the pricing, through `PricingService.show`:
 * if every version is private, only who may read private versions
 * (`policies/privateReadRule.ts`), as for any other read. It is written by who
 * may edit the pricing (`PermissionService.checkPricingPut`, so a collection's
 * PUT rules too, and never with a VIEW key), and only for pricings whose YAML
 * declares `custom.type: api-product`, parsed from text with
 * `retrievePricingFromText`.
 */
class PricingDatasheetService {
  private pricingService: PricingService;
  private permissionService: PermissionService;
  private pricingRepository: PricingRepository;
  private markdownDocumentRepository: MarkdownDocumentRepository;

  constructor() {
    this.pricingService = container.resolve('pricingService');
    this.permissionService = container.resolve('permissionService');
    this.pricingRepository = container.resolve('pricingRepository');
    this.markdownDocumentRepository = container.resolve('markdownDocumentRepository');
  }

  async show(organizationId: string, slug: string, reqUser: LeanUser | undefined, lookup: Lookup = {}): Promise<PricingDatasheetView> {
    const pricingId = await this.readablePricingId(organizationId, slug, reqUser, lookup);
    const datasheet = await this.markdownDocumentRepository.findDatasheet(pricingId);
    return {
      pricingId,
      datasheet: datasheet ? withoutId(datasheet) : null,
      canEdit: reqUser ? await this.mayEdit(organizationId, slug, reqUser, lookup) : false,
    };
  }

  async replace(
    organizationId: string,
    slug: string,
    body: unknown,
    reqUser: LeanUser,
    lookup: Lookup = {}
  ): Promise<PricingDatasheetView> {
    const pricingId = await this.readablePricingId(organizationId, slug, reqUser, lookup);
    await this.assertMayEdit(organizationId, slug, reqUser, lookup);
    const upload = parseMarkdownUpload(body);
    await this.assertApiProduct(organizationId, slug, lookup);

    let saved: MarkdownDocument;
    try {
      saved = await this.markdownDocumentRepository.saveDatasheet(pricingId, organizationId, upload, reqUser.id);
    } catch (err: any) {
      // Two first uploads at once: the unique index lets one create it, the other replaces it.
      if (err?.code !== 11000) throw err;
      saved = await this.markdownDocumentRepository.saveDatasheet(pricingId, organizationId, upload, reqUser.id);
    }
    return { pricingId, datasheet: withoutId(saved), canEdit: true };
  }

  async destroy(organizationId: string, slug: string, reqUser: LeanUser, lookup: Lookup = {}): Promise<void> {
    const pricingId = await this.readablePricingId(organizationId, slug, reqUser, lookup);
    await this.assertMayEdit(organizationId, slug, reqUser, lookup);
    await this.markdownDocumentRepository.deleteDatasheet(pricingId);
  }

  /** The pricing's identity, if the caller may read it (any version they may see); NOT FOUND otherwise. */
  private async readablePricingId(organizationId: string, slug: string, reqUser: LeanUser | undefined, lookup: Lookup) {
    const pricing = await this.pricingService.show(slug, organizationId, reqUser, { collection: lookup.collection });
    if (!pricing.pricingId) throw new Error('NOT FOUND: Pricing not found');
    return String(pricing.pricingId);
  }

  private async mayEdit(organizationId: string, slug: string, reqUser: LeanUser, lookup: Lookup): Promise<boolean> {
    const result = await this.permissionService.checkPricingPut(reqUser, organizationId, slug, { collection: lookup.collection });
    return result.allowed === true;
  }

  private async assertMayEdit(organizationId: string, slug: string, reqUser: LeanUser, lookup: Lookup) {
    if (!(await this.mayEdit(organizationId, slug, reqUser, lookup))) {
      throw new Error('PERMISSION ERROR: Changing the datasheet of a pricing requires PUT on it');
    }
  }

  /**
   * Whether some version of the pricing declares `custom.type: api-product`,
   * reading the newest first. Each file is read as text and parsed in memory:
   * the library's path reader may rewrite the file it is given.
   */
  private async assertApiProduct(organizationId: string, slug: string, lookup: Lookup): Promise<void> {
    const stored: any = await this.pricingRepository.findOne(slug, organizationId, {
      includePrivate: true,
      collection: lookup.collection,
    });
    for (const version of stored?.versions ?? []) {
      const file = resolvePricingFile(version.yaml);
      if (!file) continue;
      try {
        const text = await fs.promises.readFile(file, 'utf8');
        if (declaresApiProduct(retrievePricingFromText(text) as any)) return;
      } catch {
        // A missing or invalid file declares nothing.
      }
    }
    throw new Error(`INVALID DATA: Only pricings whose YAML says custom.type: ${API_PRODUCT_TYPE} have a datasheet`);
  }
}

function withoutId(document: MarkdownDocument): Omit<MarkdownDocument, 'id'> {
  const { id: _id, ...rest } = document;
  return rest;
}

export default PricingDatasheetService;
