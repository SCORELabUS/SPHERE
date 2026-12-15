/** The `custom.type` that makes a pricing an API product, written exactly so (lowercase). */
export const API_PRODUCT_TYPE = 'api-product';

/**
 * Whether a parsed Pricing2Yaml pricing declares itself an API product: its
 * top-level `custom` object has `type: api-product`. Such pricings get the
 * Datasheet tab (beta); the API checks the same before storing a datasheet.
 */
export function isApiProduct(pricing: { custom?: Record<string, unknown> } | null | undefined): boolean {
  const custom = pricing?.custom;
  return !!custom && typeof custom === 'object' && custom.type === API_PRODUCT_TYPE;
}
