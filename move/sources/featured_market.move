/// CAL — Featured Market (curation-only registry)
///
/// A pure editorial layer over existing DeepBook Predict markets. Each
/// `FeaturedMarket` points at an existing `(OracleSVI, strike, side)` triple and
/// attaches CAL narrative context. CAL holds **no user funds**, runs **no
/// settlement code**, and never sits in the bet hot path: users call
/// `predict::mint` directly. This module only decides what to surface in the CAL
/// UI and emits an attribution event when a bet originates from a featured card.
///
/// Strict variant (see arch spec §4.2/§8, decision 2026-05-30): curator writes
/// are gated by an id-comparison against `FeaturedRegistry.curator_cap_id`
/// (rotatable, mirroring `attention_index`'s keeper model), and `feature` reads
/// the real `OracleSVI` to validate the curator-supplied `underlying_asset` so a
/// card cannot mislabel the market it points at.
///
/// See `docs/specs/2026-05-28-cal-architecture-spec.md` §4.2.
module cal::featured_market;

use cal::attention_index::{Self, AttentionIndex};
use deepbook_predict::oracle::OracleSVI;
use std::string::{Self, String};
use sui::clock::Clock;
use sui::event;

// === Errors ===

/// Provided `CuratorCap` is not the one currently authorized by the registry.
const EWrongCuratorCap: u64 = 100;
/// Curator-supplied `underlying_asset` does not match the oracle's own asset.
const EOracleMismatch: u64 = 101;
/// Lifecycle guard: the card / underlying is already past expiry.
const EAlreadyExpired: u64 = 102;
/// `mark_expired` called before the card's `expiry_ms` has passed.
const ENotYetExpired: u64 = 103;
/// `side` must be 0 (UP / above) or 1 (DOWN / below). (Deviation: defensive.)
const EInvalidSide: u64 = 104;
/// Category is not one of the supported heatmap groups. (Deviation: defensive.)
const EInvalidCategory: u64 = 105;
/// Refused to rotate the curator cap to the zero address. (Deviation: mirrors
/// `attention_index`'s S1 rotate guard.)
const EZeroCuratorAddress: u64 = 106;

// === Structs ===

/// Shared singleton tracking which `CuratorCap` may curate. Rotating swaps the
/// stored id, instantly retiring any previously-held curator cap.
public struct FeaturedRegistry has key {
    id: UID,
    curator_cap_id: ID,
}

/// A single CAL editorial card over an existing Predict market. Shared so that
/// `mark_expired` is permissionless and the frontend / attribution can read it.
public struct FeaturedMarket has key {
    id: UID,
    // What we're labeling (mirrored from the authoritative `OracleSVI`).
    oracle_id: ID,
    underlying_asset: String,
    strike: u64,
    side: u8, // 0 = UP / above, 1 = DOWN / below
    expiry_ms: u64,
    // CAL editorial layer.
    category: String, // "defi" | "meme" | "nft_gaming" — drives heatmap grouping
    narrative_label: String,
    // Provenance: point-in-time copy of the attention index at featuring time.
    attention_snapshot: u64,
    attention_version: u64,
    // Lifecycle.
    featured_at_ms: u64,
    expired: bool,
}

/// Governs curator rotation. Intended for a 2/3 multisig.
public struct AdminCap has key, store { id: UID }

/// Authorizes curation (`feature` / `unfeature`). Intended for a 2/3 multisig.
public struct CuratorCap has key, store { id: UID }

// === Events ===

/// Emitted when a new card is created.
public struct Featured has copy, drop {
    featured_market_id: ID,
    oracle_id: ID,
    underlying_asset: String,
    category: String,
    strike: u64,
    side: u8,
    expiry_ms: u64,
    attention_snapshot: u64,
    attention_version: u64,
    featured_at_ms: u64,
}

/// Emitted when a curator deletes a card.
public struct Unfeatured has copy, drop {
    featured_market_id: ID,
}

/// Emitted when a card is flipped to expired (permissionless, post-expiry).
public struct MarkedExpired has copy, drop {
    featured_market_id: ID,
    expiry_ms: u64,
}

/// Emitted when a bet is attributed to a featured card. Carries no Predict
/// objects and gates nothing — frontend appends this as a sibling call in the
/// same PTB as `predict::mint`, so it is atomic with the real bet yet can never
/// abort or brick it. `amount` is deliberately omitted (frontend-supplied sizes
/// would be spoofable); precise size is correlated off-chain from Predict's own
/// `mint` event by sender + tx digest.
public struct BetPlacedVia has copy, drop {
    featured_market_id: ID,
    user: address,
    oracle_id: ID,
    attention_snapshot: u64,
    attention_version: u64,
}

/// Emitted when the authorized curator cap is rotated.
public struct CuratorRotated has copy, drop {
    old_curator_cap_id: ID,
    new_curator_cap_id: ID,
    new_curator: address,
}

// === Init ===

/// Creates the shared `FeaturedRegistry` and transfers `AdminCap` + `CuratorCap`
/// to the deployer.
fun init(ctx: &mut TxContext) {
    let curator = CuratorCap { id: object::new(ctx) };
    let curator_cap_id = object::id(&curator);

    transfer::share_object(FeaturedRegistry { id: object::new(ctx), curator_cap_id });
    transfer::public_transfer(curator, ctx.sender());
    transfer::public_transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

// === Curator entries ===

/// Creates a featured card over an existing Predict `oracle` at `strike`/`side`.
///
/// Authorization: `curator` must be the registry's current curator cap.
/// Integrity: `underlying_asset` must equal the oracle's own asset, `side` must
/// be 0/1, `category` must be a supported group, and the oracle must not yet be
/// past expiry. `oracle_id` and `expiry_ms` are read from the authoritative
/// oracle, not trusted from the caller. `attention_snapshot` / `attention_version`
/// are a provenance copy of the index — never a control-flow input.
public fun feature(
    registry: &FeaturedRegistry,
    curator: &CuratorCap,
    oracle: &OracleSVI,
    underlying_asset: String,
    strike: u64,
    side: u8,
    category: String,
    narrative_label: String,
    idx: &AttentionIndex,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    assert_curator(registry, curator);
    assert!(side < 2, EInvalidSide);
    assert!(is_valid_category(&category), EInvalidCategory);
    assert!(oracle.underlying_asset() == underlying_asset, EOracleMismatch);

    let now = clock.timestamp_ms();
    let expiry_ms = oracle.expiry();
    assert!(now < expiry_ms, EAlreadyExpired);

    let oracle_id = oracle.id();
    let attention_snapshot = attention_index::composite_score_of(idx, &category);
    let attention_version = attention_index::version(idx);

    let market = FeaturedMarket {
        id: object::new(ctx),
        oracle_id,
        underlying_asset,
        strike,
        side,
        expiry_ms,
        category,
        narrative_label,
        attention_snapshot,
        attention_version,
        featured_at_ms: now,
        expired: false,
    };

    event::emit(Featured {
        featured_market_id: object::id(&market),
        oracle_id,
        underlying_asset: clone_str(&market.underlying_asset),
        category: clone_str(&market.category),
        strike,
        side,
        expiry_ms,
        attention_snapshot,
        attention_version,
        featured_at_ms: now,
    });

    transfer::share_object(market);
}

/// Deletes a card (curator yanked a stale / bad entry).
public fun unfeature(registry: &FeaturedRegistry, curator: &CuratorCap, market: FeaturedMarket) {
    assert_curator(registry, curator);
    let featured_market_id = object::id(&market);
    let FeaturedMarket { id, .. } = market;
    id.delete();
    event::emit(Unfeatured { featured_market_id });
}

// === Permissionless lifecycle ===

/// Flips a card to expired once its `expiry_ms` has passed. Permissionless: it
/// only toggles a display flag so the frontend can filter the card out; it
/// touches no funds and cannot affect any payout.
public fun mark_expired(market: &mut FeaturedMarket, clock: &Clock) {
    assert!(!market.expired, EAlreadyExpired);
    assert!(clock.timestamp_ms() >= market.expiry_ms, ENotYetExpired);
    market.expired = true;
    event::emit(MarkedExpired {
        featured_market_id: object::id(market),
        expiry_ms: market.expiry_ms,
    });
}

/// Event-only bet attribution. Takes no Predict objects and calls nothing in
/// Predict; see `BetPlacedVia`. Optional — skipping it loses attribution but the
/// bet still works.
public fun record_bet_via(market: &FeaturedMarket, ctx: &TxContext) {
    event::emit(BetPlacedVia {
        featured_market_id: object::id(market),
        user: ctx.sender(),
        oracle_id: market.oracle_id,
        attention_snapshot: market.attention_snapshot,
        attention_version: market.attention_version,
    });
}

// === Admin entries ===

/// Mints a fresh `CuratorCap`, points the registry at it (retiring the old one),
/// and transfers it to `new_curator`. Emits `CuratorRotated`.
public fun rotate_curator(
    registry: &mut FeaturedRegistry,
    _admin: &AdminCap,
    new_curator: address,
    ctx: &mut TxContext,
) {
    assert!(new_curator != @0x0, EZeroCuratorAddress);
    let curator = CuratorCap { id: object::new(ctx) };
    let new_curator_cap_id = object::id(&curator);
    let old_curator_cap_id = registry.curator_cap_id;

    registry.curator_cap_id = new_curator_cap_id;
    transfer::public_transfer(curator, new_curator);

    event::emit(CuratorRotated { old_curator_cap_id, new_curator_cap_id, new_curator });
}

// === Read accessors (for frontend / indexers) ===

/// The Predict oracle this card points at.
public fun oracle_id(market: &FeaturedMarket): ID { market.oracle_id }

/// Underlying asset symbol (mirrored from the oracle).
public fun underlying_asset(market: &FeaturedMarket): String { clone_str(&market.underlying_asset) }

/// Strike this card highlights.
public fun strike(market: &FeaturedMarket): u64 { market.strike }

/// Side: 0 = UP / above, 1 = DOWN / below.
public fun side(market: &FeaturedMarket): u8 { market.side }

/// Oracle expiry timestamp (ms).
public fun expiry_ms(market: &FeaturedMarket): u64 { market.expiry_ms }

/// CAL heatmap category.
public fun category(market: &FeaturedMarket): String { clone_str(&market.category) }

/// CAL narrative label.
public fun narrative_label(market: &FeaturedMarket): String { clone_str(&market.narrative_label) }

/// Composite attention score copied at featuring time (provenance).
public fun attention_snapshot(market: &FeaturedMarket): u64 { market.attention_snapshot }

/// `AttentionIndex.version` copied at featuring time (provenance).
public fun attention_version(market: &FeaturedMarket): u64 { market.attention_version }

/// Wall-clock time (ms) the card was created.
public fun featured_at_ms(market: &FeaturedMarket): u64 { market.featured_at_ms }

/// Whether the card has been flipped to expired.
public fun is_expired(market: &FeaturedMarket): bool { market.expired }

/// The currently-authorized curator cap id.
public fun curator_cap_id(registry: &FeaturedRegistry): ID { registry.curator_cap_id }

// === Internal helpers ===

/// Aborts unless `curator` is the registry's current curator cap.
fun assert_curator(registry: &FeaturedRegistry, curator: &CuratorCap) {
    assert!(object::id(curator) == registry.curator_cap_id, EWrongCuratorCap);
}

/// Clone a `String` (it lacks `copy` semantics for re-use across moves) by
/// copying its underlying bytes.
fun clone_str(s: &String): String { string::utf8(*s.as_bytes()) }

/// Whitelist of supported heatmap categories (kept in sync with
/// `attention_index`).
fun is_valid_category(c: &String): bool {
    let b = *c.as_bytes();
    b == b"defi" || b == b"meme" || b == b"nft_gaming"
}

// === Test-only ===

#[test_only]
/// Runs `init` from a test scenario.
public fun init_for_testing(ctx: &mut TxContext) { init(ctx); }

#[test_only]
/// Builds and shares a `FeaturedMarket` directly, bypassing `feature`'s
/// `OracleSVI` validation. Needed because Predict's oracle constructor is
/// `public(package)` — cal tests cannot mint a real `OracleSVI`, so the oracle
/// validation branch of `feature` is covered by integration tests, not units.
public fun new_for_testing(
    oracle_id: ID,
    underlying_asset: String,
    strike: u64,
    side: u8,
    expiry_ms: u64,
    category: String,
    narrative_label: String,
    attention_snapshot: u64,
    attention_version: u64,
    featured_at_ms: u64,
    ctx: &mut TxContext,
): ID {
    let market = FeaturedMarket {
        id: object::new(ctx),
        oracle_id,
        underlying_asset,
        strike,
        side,
        expiry_ms,
        category,
        narrative_label,
        attention_snapshot,
        attention_version,
        featured_at_ms,
        expired: false,
    };
    let id = object::id(&market);
    transfer::share_object(market);
    id
}
