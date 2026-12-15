import { artifactService } from './artifactService';
import { detachTerms } from './detach';
export type { Change } from './artifactService';

export const {
  list: listTerms,
  detail,
  anonymous,
  create: createTerm,
  mayMove,
  change: changeTerm,
} = artifactService('consumption-term', 'Consumption Terms', detachTerms);
