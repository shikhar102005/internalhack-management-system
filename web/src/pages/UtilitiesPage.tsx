import { useEffect, useState } from 'react';
import { PackageSearch, ShoppingBag, Users2 } from 'lucide-react';
import {
  apiRequest,
  getStoredSession,
  type CollaboratorRecord,
  type LostFoundRecord,
  type MarketplaceRecord,
} from '../lib/api.ts';
import { StatusBadge } from '../components/StatusBadge.tsx';

export function UtilitiesPage() {
  const [lostFound, setLostFound] = useState<LostFoundRecord[]>([]);
  const [marketplace, setMarketplace] = useState<MarketplaceRecord[]>([]);
  const [collaborators, setCollaborators] = useState<CollaboratorRecord[]>([]);
  const [kind, setKind] = useState<'LOST' | 'FOUND'>('FOUND');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('ELECTRONICS');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const session = getStoredSession();

  async function refreshAll() {
    const [lf, mp, cb] = await Promise.all([
      apiRequest<{ items: LostFoundRecord[] }>('/api/v1/utilities/lost-found'),
      apiRequest<{ items: MarketplaceRecord[] }>('/api/v1/utilities/marketplace'),
      apiRequest<{ posts: CollaboratorRecord[] }>('/api/v1/utilities/collaborators'),
    ]);
    setLostFound(lf.items);
    setMarketplace(mp.items);
    setCollaborators(cb.posts);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ items: LostFoundRecord[] }>('/api/v1/utilities/lost-found'),
      apiRequest<{ items: MarketplaceRecord[] }>('/api/v1/utilities/marketplace'),
      apiRequest<{ posts: CollaboratorRecord[] }>('/api/v1/utilities/collaborators'),
    ])
      .then(([lf, mp, cb]) => {
        if (!active) return;
        setLostFound(lf.items);
        setMarketplace(mp.items);
        setCollaborators(cb.posts);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load utilities');
      });
    return () => {
      active = false;
    };
  }, []);

  async function handlePostLostFound(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      const res = await apiRequest<{ matches: unknown[] }>('/api/v1/utilities/lost-found', {
        method: 'POST',
        body: JSON.stringify({ kind, title, description, category }),
      });
      setTitle('');
      setDescription('');
      setNotice(
        `Report submitted. Automatic matcher found ${res.matches.length} candidate match(es).`
      );
      await refreshAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to post lost & found item');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#f3ece3]">
          Lost &amp; Found, Marketplace &amp; Collaborators
        </h1>
        <p className="mt-1 text-sm text-[#c4b6a6]">
          Automatic cross-matching for lost/found reports, student resale listings, and project teams.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border border-[#9d433a] bg-[#381d1b] px-4 py-2.5 text-xs text-[#f49f96]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-[#2f7b50] bg-[#1d3326] px-4 py-2.5 text-xs text-[#8fe2b0]">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <PackageSearch className="h-4 w-4 text-[#d9772c]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Lost &amp; Found Feed</h2>
          </div>
          {lostFound.map((item) => (
            <article
              key={item.id}
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      label={item.kind}
                      tone={item.kind === 'LOST' ? 'danger' : 'good'}
                    />
                    <span className="font-mono-tabular text-[#a69888]">{item.category}</span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-bold text-[#f3ece3]">{item.title}</h3>
                </div>
                <StatusBadge label={item.status} tone="neutral" />
              </div>
              <p className="mt-2 text-[#c4b6a6]">{item.description}</p>
              <p className="mt-1.5 text-[#a69888]">
                Reporter: {item.reporter.fullName}
                {item.building ? ` · ${item.building.code}` : ''}
              </p>
            </article>
          ))}
        </section>

        <section className="lg:col-span-5">
          <form
            onSubmit={handlePostLostFound}
            className="space-y-3 rounded-lg border border-[#3d342b] bg-[#241f1a] p-5"
          >
            <h2 className="text-sm font-bold text-[#f3ece3]">Report Lost or Found Item</h2>
            <div className="grid grid-cols-2 gap-3">
              <select
                aria-label="Report kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as 'LOST' | 'FOUND')}
                className="h-9 rounded border border-[#3d342b] bg-[#1a1714] px-2.5 text-xs text-[#f3ece3]"
              >
                <option value="LOST">LOST</option>
                <option value="FOUND">FOUND</option>
              </select>
              <input
                type="text"
                aria-label="Item category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category"
                className="h-9 rounded border border-[#3d342b] bg-[#1a1714] px-2.5 text-xs text-[#f3ece3]"
              />
            </div>
            <input
              type="text"
              required
              minLength={3}
              aria-label="Item title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g., Black Sony Headphone Case)"
              className="h-9 w-full rounded border border-[#3d342b] bg-[#1a1714] px-3 text-xs text-[#f3ece3] placeholder:text-[#a69888]"
            />
            <textarea
              required
              minLength={5}
              rows={3}
              aria-label="Item description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Where and when it was lost/found…"
              className="w-full rounded border border-[#3d342b] bg-[#1a1714] p-2.5 text-xs text-[#f3ece3] placeholder:text-[#a69888]"
            />
            <button
              type="submit"
              disabled={!session}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-[#f3ece3] text-xs font-bold text-[#1a1714] hover:bg-[#e4d8c8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {session ? 'Submit & Run Auto-Matcher' : 'Sign in to Report Item'}
            </button>
          </form>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-[#3fa66b]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Campus Marketplace</h2>
          </div>
          {marketplace.map((m) => (
            <div
              key={m.id}
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#f3ece3]">{m.title}</h3>
                  <p className="mt-1 text-[#c4b6a6]">{m.description}</p>
                </div>
                <StatusBadge label={`₹${m.priceInr}`} tone="good" />
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users2 className="h-4 w-4 text-[#a7c6ff]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#f3ece3]">Collaborator &amp; Teammate Finder</h2>
          </div>
          {collaborators.map((c) => (
            <div
              key={c.id}
              className="rounded-lg border border-[#3d342b] bg-[#241f1a] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-[#f3ece3]">{c.title}</h3>
                <StatusBadge label={c.domain} tone="accent" />
              </div>
              <p className="mt-1.5 text-[#c4b6a6]">{c.description}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {c.skillsNeeded.map((skill) => (
                  <StatusBadge key={skill} label={skill} tone="neutral" />
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
