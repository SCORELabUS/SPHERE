import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createElement, type ContextType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AvatarContext } from './AvatarContext';
import { IdentityAvatar } from './IdentityAvatar';

function render(value: ContextType<typeof AvatarContext>) {
  return renderToStaticMarkup(createElement(AvatarContext.Provider, { value },
    createElement(IdentityAvatar, { className: 'account-mark', fallback: 'LA' })));
}

test('initials, artwork and photos respect the current account and never load external URLs', () => {
  assert.match(render(null), />LA</);
  const colors = { foregroundColor: '#aabbcc', backgroundColor: 'lime' };
  assert.match(render({ kind: 'initials', ...colors }), /#ffd900/);
  assert.match(render({ kind: 'icon', assetId: 'avatar-3', ...colors }), /data:image\/svg.*%23aabbcc/);
  assert.match(render({ kind: 'preset', assetId: 'owl' }), /<svg/);
  assert.match(render({ kind: 'photo', imageUrl: 'data:image/webp;base64,AAAA' }), /<img/);
  assert.doesNotMatch(render({ kind: 'photo', imageUrl: 'https://example.invalid/photo' }), /<img/);
});
