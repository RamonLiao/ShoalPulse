/// CAL — Profile NFT (dynamic SocialFi identity)
///
/// A tradeable, dynamic reputation NFT. Anyone may `mint` a fresh Newbie (class
/// 0, tier 0) for free. Win/lose history and class/tier evolution are written
/// **only** by CAL's keeper, gated by a rotatable `LevelUpCap`. The keeper
/// derives outcomes from Predict `OracleSettled` events (the authoritative
/// source) — never from user claims — so a holder cannot forge wins.
///
/// On-chain state is intentionally minimal: it stores only the *result*
/// (wins/losses/streak/class/tier) plus a Walrus `image_blob_id` pointer. All
/// class/tier *rules* live off-chain in the keeper, which recomputes them and
/// writes back via `evolve`. This keeps the level curve upgradeable without a
/// `package_upgrade`.
///
/// Design decisions (2026-05-31):
/// - **No `owner` field.** Sui object ownership is the source of truth; an
///   on-chain `address` copy would go stale the moment the NFT is traded.
///   Minter provenance is captured in the `Minted` event instead.
/// - **Rotatable `LevelUpCap`** (Registry + `AdminCap` id-comparison), mirroring
///   `attention_index` / `featured_market` so a leaked keeper cap can be retired.
/// - **Fixed `category_specialty` keys** (`defi` / `meme` / `nft_gaming`), kept
///   in sync with `attention_index`, so the keeper cannot pollute the map with
///   typo'd categories and the `VecMap` stays bounded.
///
/// See `docs/specs/2026-05-28-cal-architecture-spec.md` §4.3.
module cal::profile_nft;

use std::string::String;
use sui::clock::Clock;
use sui::event;
use sui::vec_map::{Self, VecMap};

// === Errors ===

/// Provided `LevelUpCap` is not the one currently authorized by the registry.
const EWrongLevelUpCap: u64 = 100;
/// Category is not one of the supported heatmap groups.
const EInvalidCategory: u64 = 101;
/// Refused to rotate the level-up cap to the zero address (would strand it).
const EZeroKeeperAddress: u64 = 102;
/// `class` is outside the supported range (0..=4). (Deviation: defensive.)
const EInvalidClass: u64 = 103;
/// `tier` is outside the supported range (0..=5). (Deviation: defensive.)
const EInvalidTier: u64 = 104;

// === Constants ===

/// Starter class assigned on `mint`: Newbie.
const CLASS_NEWBIE: u8 = 0;
/// Highest class index (0=Newbie .. 4=DeFi_Sage). See spec §4.3.
const MAX_CLASS: u8 = 4;
/// Highest tier index (0 .. 5=Mythic).
const MAX_TIER: u8 = 5;

// === Structs ===

/// Dynamic reputation NFT. `store` makes it tradeable on Sui's NFT layer.
public struct ProfileNFT has key, store {
    id: UID,
    // 0=Newbie, 1=L1 Hunter, 2=Meme Hunter, 3=RWA Guardian, 4=DeFi Sage.
    class: u8,
    // 0 .. 5 (Mythic). Keeper-recomputed.
    tier: u8,
    wins: u64,
    losses: u64,
    // Consecutive wins; reset to 0 on any loss.
    streak: u64,
    // category (`defi`/`meme`/`nft_gaming`) → win count. Bounded by the
    // whitelist; the keeper cannot insert arbitrary keys.
    category_specialty: VecMap<String, u64>,
    // Walrus blob holding the current SVG art (content hash — tamper-evident).
    image_blob_id: ID,
    minted_at_ms: u64,
}

/// Shared registry pinning the single authorized `LevelUpCap` by id. Rotating
/// the cap swaps this id, instantly retiring any previously-held cap.
public struct ProfileRegistry has key {
    id: UID,
    level_up_cap_id: ID,
}

/// Governs cap rotation. Intended for a 2/3 multisig.
public struct AdminCap has key, store { id: UID }

/// Authorizes `record_outcome` / `evolve` writes. Held by the keeper hot wallet.
public struct LevelUpCap has key, store { id: UID }

// === Events ===

/// Emitted on `mint`. `minter` is the provenance trail (replaces the dropped
/// on-chain `owner` field — immutable, never stale on resale).
public struct Minted has copy, drop {
    profile_id: ID,
    minter: address,
    minted_at_ms: u64,
}

/// Emitted on every `record_outcome`. Values are post-update.
public struct OutcomeRecorded has copy, drop {
    profile_id: ID,
    category: String,
    won: bool,
    wins: u64,
    losses: u64,
    streak: u64,
}

/// Emitted on every `evolve`.
public struct Evolved has copy, drop {
    profile_id: ID,
    new_class: u8,
    new_tier: u8,
    new_image_blob_id: ID,
}

/// Emitted when the authorized level-up cap is rotated.
public struct LevelUpCapRotated has copy, drop {
    old_level_up_cap_id: ID,
    new_level_up_cap_id: ID,
    new_keeper: address,
}

// === Init ===

/// Creates the shared `ProfileRegistry` and transfers `AdminCap` + `LevelUpCap`
/// to the publisher.
fun init(ctx: &mut TxContext) {
    let cap = LevelUpCap { id: object::new(ctx) };
    let level_up_cap_id = object::id(&cap);

    transfer::share_object(ProfileRegistry { id: object::new(ctx), level_up_cap_id });
    transfer::public_transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
    transfer::public_transfer(cap, ctx.sender());
}

// === Public entries ===

/// Mints a fresh Newbie (class 0, tier 0) profile to the caller. Free, no cap.
/// `image_blob_id` is the Walrus SVG for the starter art.
#[allow(lint(self_transfer))] // mint deliberately hands the NFT to its caller.
public fun mint(image_blob_id: ID, clock: &Clock, ctx: &mut TxContext) {
    let minted_at_ms = clock.timestamp_ms();
    let nft = ProfileNFT {
        id: object::new(ctx),
        class: CLASS_NEWBIE,
        tier: 0,
        wins: 0,
        losses: 0,
        streak: 0,
        category_specialty: vec_map::empty(),
        image_blob_id,
        minted_at_ms,
    };
    let profile_id = object::id(&nft);

    event::emit(Minted { profile_id, minter: ctx.sender(), minted_at_ms });
    transfer::public_transfer(nft, ctx.sender());
}

/// Records one settled Predict outcome against a profile. Keeper-only: gated by
/// the registry-authorized `LevelUpCap`. A win bumps `wins`, `streak`, and the
/// `category_specialty` counter; a loss bumps `losses` and resets `streak`.
public fun record_outcome(
    registry: &ProfileRegistry,
    cap: &LevelUpCap,
    nft: &mut ProfileNFT,
    category: String,
    won: bool,
) {
    assert_cap(registry, cap);
    assert!(is_valid_category(&category), EInvalidCategory);

    if (won) {
        nft.wins = nft.wins + 1;
        nft.streak = nft.streak + 1;
        if (nft.category_specialty.contains(&category)) {
            let count = nft.category_specialty.get_mut(&category);
            *count = *count + 1;
        } else {
            nft.category_specialty.insert(category, 1);
        };
    } else {
        nft.losses = nft.losses + 1;
        nft.streak = 0;
    };

    event::emit(OutcomeRecorded {
        profile_id: object::id(nft),
        category,
        won,
        wins: nft.wins,
        losses: nft.losses,
        streak: nft.streak,
    });
}

/// Writes back a keeper-recomputed class/tier/art. Keeper-only. Class/tier rules
/// live off-chain; this only persists the result + new Walrus pointer.
public fun evolve(
    registry: &ProfileRegistry,
    cap: &LevelUpCap,
    nft: &mut ProfileNFT,
    new_class: u8,
    new_tier: u8,
    new_image_blob_id: ID,
) {
    assert_cap(registry, cap);
    assert!(new_class <= MAX_CLASS, EInvalidClass);
    assert!(new_tier <= MAX_TIER, EInvalidTier);

    nft.class = new_class;
    nft.tier = new_tier;
    nft.image_blob_id = new_image_blob_id;

    event::emit(Evolved {
        profile_id: object::id(nft),
        new_class,
        new_tier,
        new_image_blob_id,
    });
}

// === Admin entries ===

/// Mints a fresh `LevelUpCap`, points the registry at it (retiring the old one),
/// and transfers it to `new_keeper`. Emits `LevelUpCapRotated`.
public fun rotate_level_up_cap(
    registry: &mut ProfileRegistry,
    _admin: &AdminCap,
    new_keeper: address,
    ctx: &mut TxContext,
) {
    assert!(new_keeper != @0x0, EZeroKeeperAddress);
    let cap = LevelUpCap { id: object::new(ctx) };
    let new_level_up_cap_id = object::id(&cap);
    let old_level_up_cap_id = registry.level_up_cap_id;

    registry.level_up_cap_id = new_level_up_cap_id;
    transfer::public_transfer(cap, new_keeper);

    event::emit(LevelUpCapRotated {
        old_level_up_cap_id,
        new_level_up_cap_id,
        new_keeper,
    });
}

// === Read accessors (for frontend / indexers) ===

/// Class index (0=Newbie .. 4=DeFi Sage).
public fun class(nft: &ProfileNFT): u8 { nft.class }

/// Tier index (0 .. 5=Mythic).
public fun tier(nft: &ProfileNFT): u8 { nft.tier }

/// Total wins.
public fun wins(nft: &ProfileNFT): u64 { nft.wins }

/// Total losses.
public fun losses(nft: &ProfileNFT): u64 { nft.losses }

/// Current consecutive-win streak.
public fun streak(nft: &ProfileNFT): u64 { nft.streak }

/// Per-category win counts (bounded to the heatmap whitelist).
public fun category_specialty(nft: &ProfileNFT): &VecMap<String, u64> { &nft.category_specialty }

/// Current Walrus SVG blob id.
public fun image_blob_id(nft: &ProfileNFT): ID { nft.image_blob_id }

/// Mint timestamp (ms).
public fun minted_at_ms(nft: &ProfileNFT): u64 { nft.minted_at_ms }

/// The currently-authorized level-up cap id.
public fun level_up_cap_id(registry: &ProfileRegistry): ID { registry.level_up_cap_id }

// === Internal helpers ===

/// Aborts unless `cap` is the registry's current level-up cap.
fun assert_cap(registry: &ProfileRegistry, cap: &LevelUpCap) {
    assert!(object::id(cap) == registry.level_up_cap_id, EWrongLevelUpCap);
}

/// Whitelist of supported heatmap categories (kept in sync with
/// `attention_index` / `featured_market`).
fun is_valid_category(c: &String): bool {
    let b = *c.as_bytes();
    b == b"defi" || b == b"meme" || b == b"nft_gaming"
}

// === Test-only ===

#[test_only]
/// Runs `init` from a test scenario.
public fun init_for_testing(ctx: &mut TxContext) { init(ctx); }
