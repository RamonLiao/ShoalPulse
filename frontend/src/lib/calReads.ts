// Read-only CAL on-chain state: AttentionIndex (shared) + the user's ProfileNFT (owned).
//
// Same @mysten/sui 2.x SuiGrpcClient as oracles.ts (probe-verified 2026-06-15). gRPC
// `getObject({ include:{json:true} })` returns a FLAT json (no 1.x `.fields` wrapper);
// a Move `VecMap<K,V>` serializes as `{ contents: [{ key, value }] }` (empty = contents:[]).
import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { CAL_PACKAGE_ID, ATTENTION_INDEX_ID } from '../config/contracts';

// --- AttentionIndex -------------------------------------------------------

export interface CategoryScore {
  category: string;
  tvlBps: number;
  socialBps: number;
  marketBps: number;
  compositeBps: number; // 0..10000 (basis points); /100 → 0..100 radar score
}

export interface AttentionIndex {
  version: number;
  updatedAtMs: number;
  methodologyBlobId: string;
  categories: CategoryScore[]; // composite-desc; empty until the keeper seeds scores
}

// VecMap json → Map<key, number>. Tolerates {key,value} or [key,value] entry shapes.
function vecMapToMap(v: any): Map<string, number> {
  const out = new Map<string, number>();
  const entries: any[] = v?.contents ?? (Array.isArray(v) ? v : []);
  for (const e of entries) {
    const key = e?.key ?? e?.[0];
    const val = e?.value ?? e?.[1];
    if (key != null) out.set(String(key), Number(val ?? 0));
  }
  return out;
}

export async function fetchAttentionIndex(client: SuiGrpcClient): Promise<AttentionIndex> {
  const { object } = await client.getObject({ objectId: ATTENTION_INDEX_ID, include: { json: true } });
  const j = object.json as Record<string, any> | null;
  if (!j) throw new Error(`cannot read AttentionIndex ${ATTENTION_INDEX_ID}`);

  const tvl = vecMapToMap(j.tvl_score);
  const social = vecMapToMap(j.social_score);
  const market = vecMapToMap(j.market_score);
  const composite = vecMapToMap(j.composite_score);

  // composite is the authoritative category set; merge sub-scores in by key.
  const categories: CategoryScore[] = [...composite.keys()]
    .map((category) => ({
      category,
      tvlBps: tvl.get(category) ?? 0,
      socialBps: social.get(category) ?? 0,
      marketBps: market.get(category) ?? 0,
      compositeBps: composite.get(category) ?? 0,
    }))
    .sort((a, b) => b.compositeBps - a.compositeBps);

  return {
    version: Number(j.version ?? 0),
    updatedAtMs: Number(j.tvl_updated_at_ms ?? 0),
    methodologyBlobId: String(j.methodology_blob_id ?? ''),
    categories,
  };
}

// --- ProfileNFT -----------------------------------------------------------

export const PROFILE_TYPE = `${CAL_PACKAGE_ID}::profile_nft::ProfileNFT`;

export interface Profile {
  id: string;
  class: number; // 0..4 (off-chain keeper assigns name/emoji per class)
  tier: number; // 0..5 (stars)
  wins: number;
  losses: number;
  streak: number;
  specialties: { category: string; count: number }[]; // category_specialty, count-desc
  imageBlobId: string;
  mintedAtMs: number;
}

// The user's ProfileNFT is an owned object (transfer to minter), so listOwnedObjects
// by type works. Returns null when the user has never minted one.
export async function fetchProfile(client: SuiGrpcClient, owner: string): Promise<Profile | null> {
  const { objects } = await client.listOwnedObjects({
    owner,
    type: PROFILE_TYPE,
    include: { json: true },
  });
  const obj = objects?.[0];
  if (!obj) return null;
  const j = obj.json as Record<string, any> | null;
  if (!j) return null;

  const specialties = (j.category_specialty?.contents ?? [])
    .map((e: any) => ({ category: String(e?.key ?? e?.[0]), count: Number(e?.value ?? e?.[1] ?? 0) }))
    .sort((a: any, b: any) => b.count - a.count);

  return {
    id: obj.objectId,
    class: Number(j.class ?? 0),
    tier: Number(j.tier ?? 0),
    wins: Number(j.wins ?? 0),
    losses: Number(j.losses ?? 0),
    streak: Number(j.streak ?? 0),
    specialties,
    imageBlobId: String(j.image_blob_id ?? ''),
    mintedAtMs: Number(j.minted_at_ms ?? 0),
  };
}
