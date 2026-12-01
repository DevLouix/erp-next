import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Globe,
  LayoutTemplate,
  Plus,
  Rocket,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  Instance,
  Website,
  WebsiteBlockType,
  WebsitePage,
  WebsiteTemplateId,
} from '../../shared/types.js';
import { listWebsiteTemplates, newWebsiteBlock } from '../../shared/templates.js';
import { WEBSITE_BLOCK_TYPES } from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
import { StatusText } from '../components/StatusText.js';

interface WebsiteBuilderPageProps {
  instances: Instance[];
  websites: Website[];
  selectedInstanceId: string | null;
  onSelectInstance: (id: string) => void;
  onRefresh: () => void;
}

type BuilderTab = 'settings' | 'pages' | 'domains';

export function WebsiteBuilderPage({
  instances,
  websites,
  selectedInstanceId,
  onSelectInstance,
  onRefresh,
}: WebsiteBuilderPageProps) {
  const readyInstances = useMemo(
    () => instances.filter((i) => i.status === 'ready'),
    [instances],
  );
  const currentInstanceId = selectedInstanceId || readyInstances[0]?.id || '';
  const currentInstance = readyInstances.find((i) => i.id === currentInstanceId) ?? null;
  const website = websites.find((w) => w.instanceId === currentInstanceId) ?? null;

  const [tab, setTab] = useState<BuilderTab>('pages');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Editable website draft state
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [accentColor, setAccentColor] = useState('#1F5E43');
  const [logoUrl, setLogoUrl] = useState('');
  const [pages, setPages] = useState<WebsitePage[]>([]);
  const [activePageId, setActivePageId] = useState<string>('');
  const [newBlockType, setNewBlockType] = useState<WebsiteBlockType>('feature-grid');
  const [domainInput, setDomainInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');

  useEffect(() => {
    if (website) {
      setTitle(website.title);
      setTagline(website.tagline);
      setAccentColor(website.accentColor);
      setLogoUrl(website.logoUrl);
      setPages(website.pages);
      setActivePageId((prev) =>
        website.pages.some((p) => p.id === prev) ? prev : website.pages[0]?.id ?? '',
      );
    }
  }, [website]);

  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0] ?? null;
  const templates = listWebsiteTemplates();

  const run = async (fn: () => Promise<void>, okMessage: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(okMessage);
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Website update failed');
    } finally {
      setBusy(false);
    }
  };

  const addPage = () => {
    const idx = pages.length + 1;
    const id = `pg_${Date.now()}`;
    const created: WebsitePage = {
      id,
      slug: `page-${idx}`,
      title: `Page ${idx}`,
      metaTitle: `Page ${idx}`,
      metaDescription: '',
      blocks: [newWebsiteBlock('hero', `blk_${Date.now()}`)],
    };
    setPages([...pages, created]);
    setActivePageId(id);
  };

  const addBlock = () => {
    if (!activePage) return;
    const block = newWebsiteBlock(newBlockType, `blk_${Date.now()}`);
    setPages(
      pages.map((p) =>
        p.id === activePage.id ? { ...p, blocks: [...p.blocks, block] } : p,
      ),
    );
  };

  const updateBlock = (
    blockId: string,
    patch: Partial<{ heading: string; eyebrow: string; body: string; ctaLabel: string; ctaHref: string }>,
  ) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
            }
          : p,
      ),
    );
  };

  const moveBlock = (blockId: string, delta: -1 | 1) => {
    if (!activePage) return;
    const idx = activePage.blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return;
    const target = idx + delta;
    if (target < 0 || target >= activePage.blocks.length) return;
    const copy = [...activePage.blocks];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setPages(pages.map((p) => (p.id === activePage.id ? { ...p, blocks: copy } : p)));
  };

  const removeBlock = (blockId: string) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? { ...p, blocks: p.blocks.filter((b) => b.id !== blockId) }
          : p,
      ),
    );
  };

  return (
    <div className="space-y-6">
      {/* Workspace Selector Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label
            htmlFor="wb-workspace-select"
            className="text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            ERP Workspace
          </label>
          <select
            id="wb-workspace-select"
            value={currentInstanceId}
            onChange={(e) => onSelectInstance(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            {readyInstances.length === 0 ? (
              <option value="">No ready workspaces</option>
            ) : (
              readyInstances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.companyName} ({inst.hostname})
                </option>
              ))
            )}
          </select>

          {website && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <StatusText status={website.status} />
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">v{website.version}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{website.hostname}</span>
            </div>
          )}
        </div>

        {website && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.updateWebsitePages(website.id, pages, website.version);
                }, 'Pages saved as draft.')
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              Save Pages
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.publishWebsite(website.id, website.version);
                }, 'Website publish job queued on Frappe Bench.')
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Rocket className="w-3.5 h-3.5" />
              Publish Site
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Template Picker when workspace has no website yet */}
      {currentInstance && !website && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Choose a starting template for {currentInstance.companyName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Creates a public-facing site linked directly to your ERPNext workspace with multi-page authoring and custom domain routing.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-emerald-600 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </h4>
                    <span
                      className="w-4 h-4 rounded-sm border border-black/10"
                      style={{ backgroundColor: tpl.accentColor }}
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                    {tpl.description}
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500 mt-2 font-mono">
                    {tpl.pages.length} starter pages ({tpl.pages.map((p) => `/${p.slug}`).join(', ')})
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.createWebsite(currentInstance.id, tpl.id);
                    }, `Provisioned ${tpl.name} website.`)
                  }
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Use {tpl.name}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split Editor + Live Preview */}
      {website && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Studio Controls */}
          <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="flex items-center gap-1 p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              {(
                [
                  ['pages', 'Pages & Blocks'],
                  ['settings', 'Brand & Template'],
                  ['domains', 'Domains & Aliases'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tab === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'pages' && (
              <div className="p-5 space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {pages.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setActivePageId(p.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                          p.id === activePage?.id
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        /{p.slug}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={addPage}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-md whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Page
                  </button>
                </div>

                {activePage && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Page Title</label>
                        <input
                          type="text"
                          value={activePage.title}
                          onChange={(e) =>
                            setPages(
                              pages.map((p) =>
                                p.id === activePage.id ? { ...p, title: e.target.value } : p,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">URL Slug</label>
                        <input
                          type="text"
                          value={activePage.slug}
                          onChange={(e) =>
                            setPages(
                              pages.map((p) =>
                                p.id === activePage.id ? { ...p, slug: e.target.value } : p,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                        />
                      </div>
                    </div>

                    <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                      {activePage.blocks.map((blk, i) => (
                        <div
                          key={blk.id}
                          className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {i + 1}. {blk.type}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => moveBlock(blk.id, -1)}
                                className="p-1 text-slate-400 hover:text-slate-700"
                                aria-label="Move block up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveBlock(blk.id, 1)}
                                className="p-1 text-slate-400 hover:text-slate-700"
                                aria-label="Move block down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeBlock(blk.id)}
                                className="p-1 text-slate-400 hover:text-red-600"
                                aria-label="Remove block"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <input
                            type="text"
                            value={blk.heading}
                            onChange={(e) => updateBlock(blk.id, { heading: e.target.value })}
                            placeholder="Section heading"
                            className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                          />
                          <textarea
                            rows={2}
                            value={blk.body}
                            onChange={(e) => updateBlock(blk.id, { body: e.target.value })}
                            placeholder="Section copy..."
                            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <select
                        value={newBlockType}
                        onChange={(e) => setNewBlockType(e.target.value as WebsiteBlockType)}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      >
                        {WEBSITE_BLOCK_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={addBlock}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Block
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'settings' && (
              <div className="p-5 space-y-5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      await api.updateWebsiteSettings(website.id, {
                        title,
                        tagline,
                        accentColor,
                        logoUrl,
                        expectedVersion: website.version,
                      });
                    }, 'Brand settings saved.');
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Site Title
                    </label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Tagline
                    </label>
                    <input
                      type="text"
                      value={tagline}
                      onChange={(e) => setTagline(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Accent Color
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="w-9 h-9 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        HTTPS Logo URL
                      </label>
                      <input
                        type="url"
                        value={logoUrl}
                        onChange={(e) => setLogoUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                  >
                    Save Brand Settings
                  </button>
                </form>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Switch Starter Template (replaces draft pages)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {templates.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        disabled={busy || website.templateId === t.id}
                        onClick={() =>
                          void run(async () => {
                            await api.switchWebsiteTemplate(
                              website.id,
                              t.id as WebsiteTemplateId,
                              website.version,
                            );
                          }, `Switched template to ${t.name}.`)
                        }
                        className="px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
                      >
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {t.name}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'domains' && (
              <div className="p-5 space-y-5">
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Primary Custom Domain
                  </h4>
                  {website.customDomain ? (
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono text-slate-900 dark:text-slate-100">
                          {website.customDomain}
                        </span>
                        <StatusText status={website.customDomainStatus ?? 'pending'} />
                      </div>
                      <div className="flex items-center gap-2">
                        {website.customDomainStatus === 'pending' && (
                          <button
                            type="button"
                            onClick={() =>
                              void run(async () => {
                                await api.verifyWebsiteDomain(website.id);
                              }, 'Primary website domain verified.')
                            }
                            className="px-3 py-1 text-xs font-medium text-white bg-emerald-700 rounded-md"
                          >
                            Verify DNS
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void run(async () => {
                              await api.detachWebsiteDomain(website.id);
                            }, 'Primary domain detachment queued.')
                          }
                          className="px-3 py-1 text-xs text-red-600 border border-red-200 rounded-md"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          await api.attachWebsiteDomain(website.id, domainInput);
                          setDomainInput('');
                        }, 'Primary website domain attached.');
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        required
                        value={domainInput}
                        onChange={(e) => setDomainInput(e.target.value)}
                        placeholder="www.yourcompany.com"
                        className="flex-1 px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg"
                      >
                        Attach
                      </button>
                    </form>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Domain Aliases ({website.domainAliases.length}/20)
                    </h4>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api.addWebsiteAlias(website.id, aliasInput);
                        setAliasInput('');
                      }, 'Added domain alias.');
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      required
                      value={aliasInput}
                      onChange={(e) => setAliasInput(e.target.value)}
                      placeholder="eu.yourcompany.com"
                      className="flex-1 px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                    >
                      Add Alias
                    </button>
                  </form>

                  <div className="space-y-2">
                    {website.domainAliases.map((alias) => (
                      <div
                        key={alias.id}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div>
                          <div className="font-mono text-slate-800 dark:text-slate-200">
                            {alias.domain}
                          </div>
                          <StatusText status={alias.status} />
                        </div>
                        <div className="flex items-center gap-2">
                          {alias.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() =>
                                void run(async () => {
                                  await api.verifyWebsiteAlias(website.id, alias.id);
                                }, 'Alias verified and queued.')
                              }
                              className="text-emerald-700 dark:text-emerald-400 font-medium"
                            >
                              Verify
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void run(async () => {
                                await api.removeWebsiteAlias(website.id, alias.id);
                              }, 'Alias removed.')
                            }
                            className="text-red-600"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Live Multi-Page Preview */}
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <div className="flex items-center gap-2 text-xs text-slate-500 font-mono truncate">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>https://{website.customDomain || website.hostname}/{activePage?.slug === 'home' ? '' : activePage?.slug}</span>
              </div>
              <span className="text-xs text-slate-400 whitespace-nowrap">Live Preview</span>
            </div>

            <div className="bg-white text-slate-900 min-h-[540px]">
              {/* Rendered site header */}
              <div className="flex items-center justify-between gap-6 px-8 py-4 border-b border-slate-200">
                <div className="font-display font-bold text-base tracking-tight whitespace-nowrap">
                  {title || website.title}
                </div>
                <div className="flex items-center gap-5 overflow-x-auto">
                  {pages.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setActivePageId(p.id)}
                      className={`text-xs font-medium whitespace-nowrap ${
                        p.id === activePage?.id
                          ? 'text-slate-950 underline underline-offset-4'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {p.title}
                    </button>
                  ))}
                </div>
                <span
                  className="px-3 py-1.5 text-xs font-medium text-white rounded-md whitespace-nowrap shrink-0"
                  style={{ backgroundColor: accentColor }}
                >
                  ERP Portal
                </span>
              </div>

              {/* Rendered site blocks */}
              <div className="divide-y divide-slate-100">
                {activePage?.blocks.map((blk) => (
                  <section key={blk.id} className="px-8 py-10">
                    {blk.eyebrow && (
                      <p
                        className="text-xs font-semibold mb-2"
                        style={{ color: accentColor }}
                      >
                        {blk.eyebrow}
                      </p>
                    )}
                    <h3
                      className={`font-display font-semibold text-slate-900 text-balance ${
                        blk.type === 'hero' ? 'text-2xl max-w-xl' : 'text-lg'
                      }`}
                    >
                      {blk.heading}
                    </h3>
                    {blk.body && (
                      <p className="mt-2.5 text-sm text-slate-600 max-w-2xl leading-relaxed">
                        {blk.body}
                      </p>
                    )}
                    {blk.items.length > 0 && (
                      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
                        {blk.items.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-4 rounded-lg bg-slate-50 border border-slate-200"
                          >
                            <div className="text-sm font-semibold text-slate-900">
                              {item.title}
                            </div>
                            {item.body && (
                              <p className="text-xs text-slate-600 mt-1">{item.body}</p>
                            )}
                            {item.meta && (
                              <p className="text-xs text-slate-500 mt-2 font-mono">
                                {item.meta}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {blk.ctaLabel && (
                      <div className="mt-5">
                        <span
                          className="inline-block px-4 py-2 text-xs font-medium text-white rounded-lg"
                          style={{ backgroundColor: accentColor }}
                        >
                          {blk.ctaLabel}
                        </span>
                      </div>
                    )}
                  </section>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {!currentInstance && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <LayoutTemplate className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No ready ERP workspaces available
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Provision an ERPNext workspace first; once it reaches ready status you can attach a public website here.
          </p>
        </div>
      )}
    </div>
  );
}
