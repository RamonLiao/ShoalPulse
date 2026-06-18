/// CAL — Crypto Attention Index
///
/// An on-chain, public-read attention primitive. A keeper writes per-category
/// scores (DeFi / Meme / NFT-Gaming); anyone — UIs, institutional APIs, other
/// dApps — reads them for free. CAL holds no user funds and runs no settlement
/// code; this module is purely a published signal. Its value is proven by being
/// *read widely*, not by being referenced in any write/settle path.
///
/// See `docs/specs/2026-05-28-cal-architecture-spec.md` §4.1.
module cal::attention_index;

use std::string::{Self, String};
use sui::clock::Clock;
use sui::event;
use sui::vec_map::{Self, VecMap};

// === Errors ===

/// Provided `KeeperCap` is not the one currently authorized by this index.
const EWrongKeeperCap: u64 = 1;
/// Category is not one of the supported set (`defi` / `meme` / `nft_gaming`).
const EInvalidCategory: u64 = 2;
/// `expected_version` does not match the index's current version (stale write).
const EStaleUpdate: u64 = 3;
/// Refused to rotate the keeper cap to the zero address (would strand it).
const EZeroKeeperAddress: u64 = 4;

// === Structs ===

/// Shared, public-read attention index. Keeper-written, monotonic-versioned.
public struct AttentionIndex has key {
    id: UID,
    // Settlement-grade lane (TVL-derived). Carries its own freshness stamp.
    tvl_score: VecMap<String, u64>,
    tvl_updated_at_ms: u64,
    // Discovery-grade lanes (UI only — never reference these in a settle path).
    social_score: VecMap<String, u64>,
    market_score: VecMap<String, u64>,
    composite_score: VecMap<String, u64>,
    // Provenance: Walrus blob holding the index methodology (weights, sources).
    methodology_blob_id: ID,
    // Monotonic counter; bumped on every successful `update_scores`.
    version: u64,
    // Only the `KeeperCap` with this exact id may write. Rotating swaps the id,
    // which instantly retires any previously-held keeper cap.
    keeper_cap_id: ID,
}

/// Governs cap rotation and methodology provenance. Intended for a 2/3 multisig.
public struct AdminCap has key, store { id: UID }

/// Authorizes score writes. Intended for a gas-only hot wallet.
public struct KeeperCap has key, store { id: UID }

// === Events ===

/// Emitted on every successful score write. `version` is the post-bump value.
public struct IndexUpdated has copy, drop {
    version: u64,
    category: String,
    tvl_bps: u64,
    social_bps: u64,
    market_bps: u64,
    composite_bps: u64,
    ts: u64,
}

/// Emitted when the methodology Walrus blob pointer changes.
public struct MethodologyUpdated has copy, drop {
    old_blob: ID,
    new_blob: ID,
}

/// Emitted when the authorized keeper cap is rotated (a security-relevant state
/// change — indexers should surface it).
public struct KeeperRotated has copy, drop {
    old_keeper_cap_id: ID,
    new_keeper_cap_id: ID,
    new_keeper: address,
}

// === Init ===

/// Creates the shared `AttentionIndex` and transfers `AdminCap` + `KeeperCap`
/// to the deployer. `methodology_blob_id` starts at the `@0x0` sentinel; the
/// admin sets the real Walrus blob via `update_methodology` once it is uploaded.
fun init(ctx: &mut TxContext) {
    let keeper = KeeperCap { id: object::new(ctx) };
    let keeper_cap_id = object::id(&keeper);

    let idx = AttentionIndex {
        id: object::new(ctx),
        tvl_score: vec_map::empty(),
        tvl_updated_at_ms: 0,
        social_score: vec_map::empty(),
        market_score: vec_map::empty(),
        composite_score: vec_map::empty(),
        methodology_blob_id: unset_blob(),
        version: 0,
        keeper_cap_id,
    };

    transfer::share_object(idx);
    transfer::public_transfer(keeper, ctx.sender());
    transfer::public_transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

// === Keeper entry ===

/// Writes the four score lanes for a single `category`.
///
/// Authorization: `cap` must be the index's current keeper cap.
/// Concurrency: `expected_version` must equal the current `version`; on success
/// the version is bumped, so a stale concurrent write aborts with `EStaleUpdate`
/// instead of silently clobbering a newer value.
public fun update_scores(
    idx: &mut AttentionIndex,
    cap: &KeeperCap,
    category: String,
    tvl_bps: u64,
    social_bps: u64,
    market_bps: u64,
    composite_bps: u64,
    expected_version: u64,
    clock: &Clock,
) {
    assert!(object::id(cap) == idx.keeper_cap_id, EWrongKeeperCap);
    assert!(is_valid_category(&category), EInvalidCategory);
    assert!(idx.version == expected_version, EStaleUpdate);

    upsert(&mut idx.tvl_score, clone_str(&category), tvl_bps);
    upsert(&mut idx.social_score, clone_str(&category), social_bps);
    upsert(&mut idx.market_score, clone_str(&category), market_bps);
    upsert(&mut idx.composite_score, clone_str(&category), composite_bps);

    idx.tvl_updated_at_ms = clock.timestamp_ms();
    idx.version = idx.version + 1;

    event::emit(IndexUpdated {
        version: idx.version,
        category,
        tvl_bps,
        social_bps,
        market_bps,
        composite_bps,
        ts: idx.tvl_updated_at_ms,
    });
}

// === Admin entries ===

/// Mints a fresh `KeeperCap`, points the index at it (retiring the old one), and
/// transfers it to `new_keeper`. Emits `KeeperRotated`.
public fun rotate_keeper(
    idx: &mut AttentionIndex,
    _admin: &AdminCap,
    new_keeper: address,
    ctx: &mut TxContext,
) {
    assert!(new_keeper != @0x0, EZeroKeeperAddress);
    let keeper = KeeperCap { id: object::new(ctx) };
    let new_keeper_cap_id = object::id(&keeper);
    let old_keeper_cap_id = idx.keeper_cap_id;

    idx.keeper_cap_id = new_keeper_cap_id;
    transfer::public_transfer(keeper, new_keeper);

    event::emit(KeeperRotated { old_keeper_cap_id, new_keeper_cap_id, new_keeper });
}

/// Updates the Walrus methodology blob pointer. Emits `MethodologyUpdated`.
public fun update_methodology(idx: &mut AttentionIndex, _admin: &AdminCap, new_blob_id: ID) {
    let old_blob = idx.methodology_blob_id;
    idx.methodology_blob_id = new_blob_id;
    event::emit(MethodologyUpdated { old_blob, new_blob: new_blob_id });
}

// === Read accessors (the point of the primitive) ===

/// Current monotonic version. Read this to pass `expected_version` to a write.
public fun version(idx: &AttentionIndex): u64 { idx.version }

/// Wall-clock timestamp (ms) of the most recent score write.
public fun tvl_updated_at_ms(idx: &AttentionIndex): u64 { idx.tvl_updated_at_ms }

/// Walrus blob id of the published methodology document.
public fun methodology_blob_id(idx: &AttentionIndex): ID { idx.methodology_blob_id }

/// Whether a real methodology blob has been published (i.e. not the `@0x0`
/// sentinel). Lets external readers gate on provenance being live.
public fun is_methodology_set(idx: &AttentionIndex): bool {
    idx.methodology_blob_id != unset_blob()
}

/// Borrow the full TVL-score map (`category -> bps`).
public fun tvl_scores(idx: &AttentionIndex): &VecMap<String, u64> { &idx.tvl_score }

/// Borrow the full social-score map (`category -> bps`).
public fun social_scores(idx: &AttentionIndex): &VecMap<String, u64> { &idx.social_score }

/// Borrow the full market-score map (`category -> bps`).
public fun market_scores(idx: &AttentionIndex): &VecMap<String, u64> { &idx.market_score }

/// Borrow the full composite-score map (`category -> bps`).
public fun composite_scores(idx: &AttentionIndex): &VecMap<String, u64> { &idx.composite_score }

/// Composite score for a category, or `0` if it has never been written.
public fun composite_score_of(idx: &AttentionIndex, category: &String): u64 {
    if (idx.composite_score.contains(category)) *idx.composite_score.get(category) else 0
}

// === Internal helpers ===

/// Insert-or-overwrite for a category key (`VecMap` has no native upsert).
fun upsert(m: &mut VecMap<String, u64>, k: String, v: u64) {
    if (m.contains(&k)) {
        *m.get_mut(&k) = v;
    } else {
        m.insert(k, v);
    }
}

/// Clone a `String` (it lacks `copy`) by copying its underlying bytes.
fun clone_str(s: &String): String { string::utf8(*s.as_bytes()) }

/// The sentinel `ID` meaning "no methodology blob published yet".
fun unset_blob(): ID { object::id_from_address(@0x0) }

/// Whitelist of supported categories. Keeps the maps bounded at 3 entries.
fun is_valid_category(c: &String): bool {
    let b = *c.as_bytes();
    b == b"defi" || b == b"meme" || b == b"nft_gaming"
}

// === Test-only ===

#[test_only]
/// Runs `init` from a test scenario.
public fun init_for_testing(ctx: &mut TxContext) { init(ctx); }
