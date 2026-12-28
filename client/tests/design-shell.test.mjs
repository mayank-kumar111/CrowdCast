import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { verifiedStaffRole } from '../src/utils/staffNavigation.js';

let server, Header, Footer, Home, PlatformAccessContext, StaffShortcuts;
before(async () => {
  // Render the actual JSX without a browser, Clerk session, or backend.
  server = await createServer({ configFile: false, appType: 'custom',
    esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
  ({ default: Header } = await server.ssrLoadModule('/src/components/layout/Header.jsx'));
  ({ default: Footer } = await server.ssrLoadModule('/src/components/layout/Footer.jsx'));
  ({ default: Home } = await server.ssrLoadModule('/src/pages/Home.jsx'));
  ({ StaffShortcuts } = await server.ssrLoadModule('/src/pages/StaffDashboard.jsx'));
  ({ PlatformAccessContext } = await server.ssrLoadModule('/src/components/auth/platformAccessContext.js'));
});
after(async () => { await server?.close(); });

function render(Component, state = 'unconfigured') {
  return renderToStaticMarkup(h(MemoryRouter, null,
    h(PlatformAccessContext.Provider, { value: { state } }, h(Component))));
}

test('public header preserves legacy links and accessible menu control', () => {
  const html = render(Header);
  for (const path of ['/', '/venues', '/slots', '/register', '/school-register', '/my-booking', '/staff/dashboard', '/staff/scanner', '/staff/predictions'])
    assert.ok(html.includes(`href="${path}"`), path);
  assert.match(html, /aria-controls="main-nav"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /id="main-nav"/);
  assert.match(html, /<summary[^>]*>Staff/);
});
test('platform administration link remains fail-closed for every non-allowed state', () => {
  for (const state of ['unconfigured', 'checking', 'signedOut', 'denied', 'error', undefined])
    assert.doesNotMatch(render(Header, state), /href="\/platform"/);
  assert.match(render(Header, 'allowed'), /href="\/platform"/);
});
test('home retains a single meaningful heading and all booking actions', () => {
  const html = render(Home);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  for (const path of ['/venues', '/slots', '/register', '/school-register', '/my-booking'])
    assert.ok(html.includes(`href="${path}"`), path);
  assert.match(html, /Free entry/);
  assert.match(html, /Digital QR code/);
});

test('shell uses VenueDrishti branding while retaining Science Express venue identity', () => {
  const header = render(Header);
  const footer = render(Footer);
  assert.match(header, /aria-label="VenueDrishti home"/);
  assert.match(header, /src="\/favicon\.svg"/);
  assert.match(header, /Science Express/);
  assert.match(footer, /VenueDrishti/);
  assert.match(footer, /Science Express/);
  assert.doesNotMatch(header + footer, /CrowdCast/);
});


test('dashboard shortcuts show staff forecasting and verified admin-only management links', () => {
  const renderShortcuts = role => renderToStaticMarkup(h(MemoryRouter, null, h(StaffShortcuts, {role})));
  const member = renderShortcuts('org:member');
  assert.match(member, /href="\/staff\/predictions"/);
  assert.doesNotMatch(member, /href="\/slots\/manage"/);
  const admin = renderShortcuts('org:admin');
  for (const path of ['/staff/predictions','/slots/manage','/admin/analytics','/admin/notifications'])
    assert.ok(admin.includes(`href="${path}"`),path);
  assert.equal(renderShortcuts(null),'');
  const account = {user_id:'user_admin',organization_id:'org_legacy',organization_role:'org:admin'};
  assert.equal(verifiedStaffRole(account,'user_admin','org_legacy','org:admin'),'org:admin');
  for (const [user,org,role] of [['user_other','org_legacy','org:admin'],['user_admin','org_other','org:admin'],
    ['user_admin','org_legacy','org:member'],['user_admin',null,'org:admin']])
    assert.equal(verifiedStaffRole(account,user,org,role),null);
});
