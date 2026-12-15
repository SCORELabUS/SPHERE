import { vi } from 'vitest';
import type { ReactNode } from 'react';

// The node renderer cannot mount Radix's DOM portal. Expose the choices to form tests.
vi.mock('../src/modules/core/components/SphereSelect', () => ({
  default: function SphereSelect({ children }: { children: ReactNode }) {
    return children;
  },
}));
