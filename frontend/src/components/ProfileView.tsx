import React from 'react';
import { Flame } from 'lucide-react';
import { useCurrentAccount } from '@mysten/dapp-kit-react';
import { useProfile } from '../hooks/useProfile';

// class 0..4 → display identity. The keeper assigns class off-chain; this is the render map.
const CLASS_META: { name: string; emoji: string }[] = [
  { name: 'Newbie', emoji: '🐣' },
  { name: 'Scout', emoji: '🦊' },
  { name: 'Degen', emoji: '🐂' },
  { name: 'Shark', emoji: '🦈' },
  { name: 'Whale', emoji: '🐋' },
];

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Stars({ tier }: { tier: number }) {
  return <>{'★'.repeat(tier)}{'☆'.repeat(Math.max(0, 5 - tier))}</>;
}

export function ProfileView() {
  const address = useCurrentAccount()?.address;
  const { data: profile, isLoading } = useProfile();

  if (!address) {
    return (
      <div className="p-6 h-full flex flex-col pt-10 w-full items-center justify-center">
        <p className="text-sm text-slate-500">Connect a wallet to view your profile.</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-6 h-full flex flex-col pt-10 w-full items-center justify-center">
        <p className="text-sm text-slate-500">Loading profile…</p>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="p-6 h-full flex flex-col pt-10 w-full items-center justify-center text-center">
        <span className="text-5xl mb-4">🥚</span>
        <p className="text-sm text-slate-400 mb-1">No profile NFT yet.</p>
        <p className="text-xs text-slate-500">Place your first bet to mint one.</p>
      </div>
    );
  }

  const meta = CLASS_META[profile.class] ?? CLASS_META[0];
  const nextMeta = CLASS_META[Math.min(profile.class + 1, 4)] ?? meta;
  // streak progress toward the next 5-win tier milestone (cosmetic, mirrors keeper cadence).
  const streakInTier = profile.streak % 5;
  const toNext = 5 - streakInTier;
  const maxSpecialty = Math.max(1, ...profile.specialties.map((s) => s.count));

  return (
    <div className="p-6 h-full flex flex-col pt-10 w-full overflow-y-auto items-center">
      <div className="w-full max-w-md">
        <h2 className="font-display font-medium text-xl text-white mb-8">PROFILE</h2>

        <div className="relative aspect-square w-full rounded-3xl overflow-hidden mb-8 shadow-2xl border border-white/10 group bg-slate-900 border-indigo-500/30">
          <div className="absolute inset-0 bg-gradient-to-br from-indigo-900 to-slate-900 flex items-center justify-center">
            <span className="text-6xl">{meta.emoji}</span>
          </div>
          <div className="absolute inset-0 bg-black/40 p-6 flex flex-col justify-end">
            <div className="text-white max-w-[80%]">
              <div className="text-xs font-bold text-indigo-400 mb-1">
                TIER <Stars tier={profile.tier} />
              </div>
              <h3 className="text-2xl font-display font-medium">{meta.name}</h3>
              <p className="text-xs text-slate-400 mt-1 font-mono">
                {profile.wins}W · {profile.losses}L
              </p>
            </div>
          </div>
        </div>

        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-6 mb-8 transform transition-transform">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500">Current Streak</h3>
            <div className="flex items-center gap-1.5 px-3 py-1 bg-orange-500/10 border border-orange-500/20 rounded-full">
              <Flame className="w-4 h-4 text-orange-400" />
              <span className="text-orange-400 font-bold">{profile.streak} WINS</span>
            </div>
          </div>
          {profile.tier < 5 ? (
            <p className="text-xs text-slate-400 text-center">
              {toNext} more {toNext === 1 ? 'win' : 'wins'} → evolve to{' '}
              <strong className="text-indigo-400">
                {nextMeta.emoji} {nextMeta.name}
              </strong>{' '}
              tier
            </p>
          ) : (
            <p className="text-xs text-slate-400 text-center">Max tier reached 🏆</p>
          )}
          <div className="w-full h-1.5 bg-white/10 rounded-full mt-4 overflow-hidden">
            <div
              className="h-full bg-orange-400 rounded-full shadow-[0_0_10px_#f97316]"
              style={{ width: `${(streakInTier / 5) * 100}%` }}
            ></div>
          </div>
        </div>

        <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500 mb-4">Your Edge</h3>
        {profile.specialties.length === 0 ? (
          <p className="text-xs text-slate-500">No category wins recorded yet.</p>
        ) : (
          <div className="space-y-4">
            {profile.specialties.map((s) => (
              <SkillBar key={s.category} category={titleCase(s.category)} count={s.count} max={maxSpecialty} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SkillBar({ category, count, max }: { category: string; count: number; max: number }) {
  const filled = Math.round((count / max) * 10);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-300">{category}</span>
        <span className="text-xs text-slate-500 font-mono">{count} wins</span>
      </div>
      <div className="flex gap-1 h-3">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className={`flex-1 rounded-sm ${i < filled ? 'bg-indigo-500' : 'bg-white/5'}`} />
        ))}
      </div>
    </div>
  );
}
