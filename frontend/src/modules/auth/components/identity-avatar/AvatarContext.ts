import { createContext } from 'react';

export type Design = {
  kind: 'initials' | 'icon' | 'preset' | 'photo';
  backgroundColor?: string;
  foregroundColor?: string;
  assetId?: string;
  imageUrl?: string;
};

export const AvatarContext = createContext<Design | null>(null);
