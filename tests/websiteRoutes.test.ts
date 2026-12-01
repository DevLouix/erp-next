import { afterEach, describe, expect, it } from 'vitest';
import { makeTestApp, loginAs, type TestApp } from './helpers/app.js';

let ctx: TestApp;

afterEach(async () => {
  await ctx?.app.close();
});

describe('website routes', () => {
  it('gates website APIs and builder pages, and scopes websites to their owner', async () => {
    ctx = await makeTestApp();
    const unauthenticated = await ctx.app.inject({
      method: 'GET',
      url: '/api/website-templates',
    });
    expect(unauthenticated.statusCode).toBe(401);

    const { cookie } = await loginAs(ctx, {
      sub: 'website-owner',
      email: 'owner@example.test',
      role: 'user',
    });
    const createdInstance = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: {
        name: 'Acme Services',
        adminPassword: 'secure-test-password',
        confirmAdminPassword: 'secure-test-password',
      },
    });
    const instance = createdInstance.json().instance;
    await ctx.store.updateInstance(instance.id, { status: 'ready' });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);

    const createdWebsite = await ctx.app.inject({
      method: 'POST',
      url: `/api/instances/${encodeURIComponent(instance.id)}/website`,
      headers: { cookie },
      payload: { templateId: 'professional-services' },
    });
    expect(createdWebsite.statusCode).toBe(201);
    const website = createdWebsite.json().website;
    expect(website.siteStatus).toBe('queued');
    expect(website.hostname).toBe(`website-${instance.hostname}`);

    const builder = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/website`,
      headers: { cookie },
    });
    expect(builder.statusCode).toBe(200);
    expect(builder.body).toContain('Website builder');
    expect(builder.body).toContain('Brand and identity');
    expect(builder.body).toContain('data-website-page-form');
    expect(builder.body).toContain('/assets/website-builder.js');

    const home = website.pages.find((page: { slug: string }) => page.slug === 'home');
    await ctx.store.updateWebsite(website.id, {
      siteStatus: 'ready',
      pages: website.pages.map((page: { id: string; slug: string; draftBlocks: Array<{ heading: string }> }) => (
        page.id === home.id
          ? {
            ...page,
            status: 'published',
            publishedAt: new Date(),
            publishedBlocks: page.draftBlocks.map((block, index) => (
              index === 0 ? { ...block, heading: 'Previously published' } : block
            )),
          }
          : page
      )),
    });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);
    const publishedBuilder = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/website?page=${encodeURIComponent(home.id)}`,
      headers: { cookie },
    });
    expect(publishedBuilder.body).toContain('Save and publish changes');
    expect(publishedBuilder.body).toContain('Publish section changes');
    expect(publishedBuilder.body).toContain('Website templates');

    const readyWebsite = await ctx.store.findWebsiteByInstanceId(instance.id);
    const switched = await ctx.app.inject({
      method: 'POST',
      url: `/api/websites/${encodeURIComponent(website.id)}/template`,
      headers: { cookie },
      payload: {
        templateId: 'saas',
        expectedVersion: readyWebsite!.version,
      },
    });
    expect(switched.statusCode).toBe(202);
    expect(switched.json().website.templateId).toBe('saas');
    expect(switched.json().website.pages.every(
      (page: { status: string }) => page.status === 'published',
    )).toBe(true);

    const other = await loginAs(ctx, {
      sub: 'different-owner',
      email: 'other@example.test',
      role: 'user',
    });
    const stolen = await ctx.app.inject({
      method: 'GET',
      url: `/api/instances/${encodeURIComponent(instance.id)}/website`,
      headers: { cookie: other.cookie },
    });
    expect(stolen.statusCode).toBe(404);

    const preview = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/website/preview/${encodeURIComponent(website.pages[0].id)}`,
    });
    expect(preview.statusCode).toBe(302);
    expect(preview.headers.location).toContain('/login?returnTo=');
  });
});
