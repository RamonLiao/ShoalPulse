#[test_only]
module cal::featured_market_tests;

use cal::featured_market::{
    Self,
    FeaturedRegistry,
    FeaturedMarket,
    AdminCap,
    CuratorCap,
};
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};

const DEPLOYER: address = @0xCA1;
const NEW_CURATOR: address = @0xC2;

// A deterministic fake oracle id for cards built via `new_for_testing`.
const FAKE_ORACLE: address = @0x0DAC1E;
const EXPIRY_MS: u64 = 1_000_000;

// --- helpers ---

/// Runs module init in a fresh scenario positioned at DEPLOYER.
fun setup(): Scenario {
    let mut s = ts::begin(DEPLOYER);
    {
        featured_market::init_for_testing(ts::ctx(&mut s));
    };
    s
}

/// Builds a default BTC/defi card and shares it. Returns its id.
fun make_card(s: &mut Scenario): ID {
    featured_market::new_for_testing(
        object::id_from_address(FAKE_ORACLE),
        b"BTC".to_string(),
        73_000,
        0,
        EXPIRY_MS,
        b"defi".to_string(),
        b"DeFi rotation hot".to_string(),
        1800,
        7,
        0,
        ts::ctx(s),
    )
}

// --- init ---

#[test]
fun test_init_emits_no_events() {
    let mut s = setup();
    // init is a pure setup tx — no events expected.
    let effects = ts::next_tx(&mut s, DEPLOYER);
    assert!(ts::num_user_events(&effects) == 0, 0);
    // The registry is shared and uniquely takeable (proves init shared exactly one).
    let registry = ts::take_shared<FeaturedRegistry>(&s);
    ts::return_shared(registry);
    ts::end(s);
}

#[test]
fun test_deployer_holds_caps() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<FeaturedRegistry>(&s);
        let curator = ts::take_from_sender<CuratorCap>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        // Registry points at the deployer's curator cap.
        assert!(featured_market::curator_cap_id(&registry) == object::id(&curator), 0);
        ts::return_shared(registry);
        ts::return_to_sender(&s, curator);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}

// --- card construction + accessors ---

#[test]
fun test_card_accessors() {
    let mut s = setup();
    let card_id = make_card(&mut s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let market = ts::take_shared<FeaturedMarket>(&s);
        assert!(featured_market::oracle_id(&market) == object::id_from_address(FAKE_ORACLE), 0);
        assert!(featured_market::underlying_asset(&market) == b"BTC".to_string(), 1);
        assert!(featured_market::strike(&market) == 73_000, 2);
        assert!(featured_market::side(&market) == 0, 3);
        assert!(featured_market::expiry_ms(&market) == EXPIRY_MS, 4);
        assert!(featured_market::category(&market) == b"defi".to_string(), 5);
        assert!(featured_market::attention_snapshot(&market) == 1800, 6);
        assert!(featured_market::attention_version(&market) == 7, 7);
        assert!(!featured_market::is_expired(&market), 8);
        assert!(object::id(&market) == card_id, 9);
        ts::return_shared(market);
    };
    ts::end(s);
}

// --- mark_expired (permissionless lifecycle) ---

#[test]
fun test_mark_expired_after_expiry() {
    let mut s = setup();
    make_card(&mut s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut market = ts::take_shared<FeaturedMarket>(&s);
        let mut clk = clock::create_for_testing(ts::ctx(&mut s));
        clk.set_for_testing(EXPIRY_MS); // exactly at expiry — allowed (>=)
        featured_market::mark_expired(&mut market, &clk);
        assert!(featured_market::is_expired(&market), 0);

        let effects = ts::next_tx(&mut s, DEPLOYER);
        assert!(ts::num_user_events(&effects) == 1, 1);

        clock::destroy_for_testing(clk);
        ts::return_shared(market);
    };
    ts::end(s);
}

// --- record_bet_via (event-only attribution) ---

#[test]
fun test_record_bet_via_emits_event() {
    let mut s = setup();
    make_card(&mut s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let market = ts::take_shared<FeaturedMarket>(&s);
        featured_market::record_bet_via(&market, ts::ctx(&mut s));
        let effects = ts::next_tx(&mut s, DEPLOYER);
        assert!(ts::num_user_events(&effects) == 1, 0);
        ts::return_shared(market);
    };
    ts::end(s);
}

// --- unfeature (curator-gated delete) ---

#[test]
fun test_unfeature_deletes_card() {
    let mut s = setup();
    make_card(&mut s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<FeaturedRegistry>(&s);
        let curator = ts::take_from_sender<CuratorCap>(&s);
        let market = ts::take_shared<FeaturedMarket>(&s);
        featured_market::unfeature(&registry, &curator, market);

        let effects = ts::next_tx(&mut s, DEPLOYER);
        // Card object deleted; one Unfeatured event.
        assert!(ts::num_user_events(&effects) == 1, 0);

        ts::return_shared(registry);
        ts::return_to_sender(&s, curator);
    };
    ts::end(s);
}

// --- rotate_curator (admin) ---

#[test]
fun test_rotate_curator_new_cap_works() {
    let mut s = setup();
    make_card(&mut s);
    // Admin rotates the curator to NEW_CURATOR.
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, NEW_CURATOR, ts::ctx(&mut s));
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    // New curator can unfeature with the freshly-minted cap.
    ts::next_tx(&mut s, NEW_CURATOR);
    {
        let registry = ts::take_shared<FeaturedRegistry>(&s);
        let curator = ts::take_from_sender<CuratorCap>(&s);
        assert!(featured_market::curator_cap_id(&registry) == object::id(&curator), 0);
        let market = ts::take_shared<FeaturedMarket>(&s);
        featured_market::unfeature(&registry, &curator, market);
        ts::return_shared(registry);
        ts::return_to_sender(&s, curator);
    };
    ts::end(s);
}

#[test]
fun test_rotate_curator_emits_event() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, NEW_CURATOR, ts::ctx(&mut s));
        let effects = ts::next_tx(&mut s, DEPLOYER);
        assert!(ts::num_user_events(&effects) == 1, 0);
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}
