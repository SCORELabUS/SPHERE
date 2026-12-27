import { useEffect, useState } from 'react';
import { userModelSupport } from '../utils';
import type { UserModelSupport } from '../user-model';

/** Whether each feature can use the user's models on this server; missing while it is asked. */
export function useUserModelSupport(featureIds: readonly string[]): Record<string, UserModelSupport> {
  const [support, setSupport] = useState<Record<string, UserModelSupport>>({});
  const ids = featureIds.join(' ');
  useEffect(() => {
    let current = true;
    for (const id of ids.split(' ').filter(Boolean)) {
      void userModelSupport(id).then(answer => current && setSupport(known => ({ ...known, [id]: answer })));
    }
    return () => {
      current = false;
    };
  }, [ids]);
  return support;
}
