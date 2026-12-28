export type CollectionIndexQueryParams = {
  name?: string;
  sortBy?: string;
  sort?: string;
  organizationIds?: string[];
  /** Only these collections (their ids), e.g. the ones a user visited lately. */
  collectionIds?: string[];
  limit: number;
  offset: number;
  writableOnly?: boolean;
}