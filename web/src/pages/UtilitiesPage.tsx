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
        <h1 className="font-display text-3xl text-white">
          Lost &amp; Found, Marketplace &amp; Collaborators
        </h1>
        <p className="mt-1 text-sm text-[#d4d4dc]">
          Automatic cross-matching for lost/found reports, student resale listings, and project teams.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded border vitsy-slide-down border-[#ff4d5a]/60 bg-[#2a0c10] px-4 py-2.5 text-xs text-[#ff9aa2]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border vitsy-slide-down border-[#55d89a]/60 bg-[#0b2619] px-4 py-2.5 text-xs text-[#67f5ae]">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <PackageSearch className="h-4 w-4 text-[#fdd633]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Lost &amp; Found Feed</h2>
          </div>
          {lostFound.map((item) => (
            <article
              key={item.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      label={item.kind}
                      tone={item.kind === 'LOST' ? 'danger' : 'good'}
                    />
                    <span className="font-mono-tabular text-[#9e9eae]">{item.category}</span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-bold text-white">{item.title}</h3>
                </div>
                <StatusBadge label={item.status} tone="neutral" />
              </div>
              <p className="mt-2 text-[#d4d4dc]">{item.description}</p>
              <p className="mt-1.5 text-[#9e9eae]">
                Reporter: {item.reporter.fullName}
                {item.building ? ` · ${item.building.code}` : ''}
              </p>
            </article>
          ))}
        </section>

        <section className="lg:col-span-5">
          <form
            onSubmit={handlePostLostFound}
            className="space-y-3 vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-5"
          >
            <h2 className="text-sm font-bold text-white">Report Lost or Found Item</h2>
            <div className="grid grid-cols-2 gap-3">
              <select
                aria-label="Report kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as 'LOST' | 'FOUND')}
                className="h-9 rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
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
                className="h-9 rounded border border-[#272730] bg-black px-2.5 text-xs text-white"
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
              className="h-9 w-full rounded border border-[#272730] bg-black px-3 text-xs text-white placeholder:text-[#9e9eae]"
            />
            <textarea
              required
              minLength={5}
              rows={3}
              aria-label="Item description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Where and when it was lost/found…"
              className="w-full rounded border border-[#272730] bg-black p-2.5 text-xs text-white placeholder:text-[#9e9eae]"
            />
            <button
              type="submit"
              disabled={!session}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded bg-white text-xs font-bold text-black hover:bg-[#e8e8ee] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {session ? 'Submit & Run Auto-Matcher' : 'Sign in to Report Item'}
            </button>
          </form>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-[#55d89a]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Campus Marketplace</h2>
          </div>
          {marketplace.map((m) => (
            <div
              key={m.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">{m.title}</h3>
                  <p className="mt-1 text-[#d4d4dc]">{m.description}</p>
                </div>
                <StatusBadge label={`₹${m.priceInr}`} tone="good" />
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users2 className="h-4 w-4 text-[#4ca1fe]" aria-hidden="true" />
            <h2 className="font-anton text-lg tracking-wide text-white">Collaborator &amp; Teammate Finder</h2>
          </div>
          {collaborators.map((c) => (
            <div
              key={c.id}
              className="vitsy-card rounded-lg border border-[#272730] bg-[#0c0c0f] p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-white">{c.title}</h3>
                <StatusBadge label={c.domain} tone="accent" />
              </div>
              <p className="mt-1.5 text-[#d4d4dc]">{c.description}</p>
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
