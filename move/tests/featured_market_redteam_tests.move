#[test_only]
/// Adversarial tests for `featured_market`. Coverage focus: curator-cap auth
/// (id-comparison, not type-possession), rotation revocation, and the
/// permissionless lifecycle guards. The `feature` oracle-validation branch
/// (`EOracleMismatch` / `EAlreadyExpired` on a past-expiry oracle / side /
/// category) needs a real `OracleSVI`, whose constructor is `public(package)` to
/// `deepbook_predict` — those paths are covered by integration tests on
/// localnet/devnet, not by these units. See move-notes.md.
module cal::featured_market_redteam_tests;

use cal::featured_market::{
    Self,
    FeaturedRegistry,
    FeaturedMarket,
    AdminCap,
    CuratorCap,
    EWrongCuratorCap,
    ENotYetExpired,
    EAlreadyExpired,
    EZeroCuratorAddress,
};
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};

const DEPLOYER: address = @0xCA1;
const ATTACKER: address = @0xBAD;
const NEW_CURATOR: address = @0xC2;
const FAKE_ORACLE: address = @0x0DAC1E;
const EXPIRY_MS: u64 = 1_000_000;

fun setup(): Scenario {
    let mut s = ts::begin(DEPLOYER);
    {
        featured_market::init_for_testing(ts::ctx(&mut s));
    };
    s
}

fun make_card(s: &mut Scenario) {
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
    );
}

// --- auth: a forged/rotated cap cannot curate ---

#[test]
#[expected_failure(abort_code = EWrongCuratorCap)]
fun attack_unfeature_with_rotated_old_cap_fails() {
    let mut s = setup();
    make_card(&mut s);
    // Admin rotates to a new curator, retiring the deployer's old cap.
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, NEW_CURATOR, ts::ctx(&mut s));
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    // Deployer still physically holds the OLD curator cap and tries to use it.
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<FeaturedRegistry>(&s);
        let old_cap = ts::take_from_sender<CuratorCap>(&s);
        let market = ts::take_shared<FeaturedMarket>(&s);
        featured_market::unfeature(&registry, &old_cap, market); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, old_cap);
    };
    ts::end(s);
}

// --- rotation refuses to strand the cap ---

#[test]
#[expected_failure(abort_code = EZeroCuratorAddress)]
fun attack_rotate_curator_to_zero_aborts() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, @0x0, ts::ctx(&mut s)); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}

// --- double rotation: the intermediate cap is dead too ---

#[test]
#[expected_failure(abort_code = EWrongCuratorCap)]
fun attack_chain_rotation_middle_cap_is_dead() {
    let mut s = setup();
    make_card(&mut s);
    // Rotate DEPLOYER -> NEW_CURATOR ...
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, NEW_CURATOR, ts::ctx(&mut s));
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    // ... then NEW_CURATOR -> ATTACKER (NEW_CURATOR's cap is now the "middle").
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<FeaturedRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        featured_market::rotate_curator(&mut registry, &admin, ATTACKER, ts::ctx(&mut s));
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    // The middle holder (NEW_CURATOR) tries to use its now-retired cap.
    ts::next_tx(&mut s, NEW_CURATOR);
    {
        let registry = ts::take_shared<FeaturedRegistry>(&s);
        let middle_cap = ts::take_from_sender<CuratorCap>(&s);
        let market = ts::take_shared<FeaturedMarket>(&s);
        featured_market::unfeature(&registry, &middle_cap, market); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, middle_cap);
    };
    ts::end(s);
}

// --- lifecycle guard: cannot mark expired before expiry ---

#[test]
#[expected_failure(abort_code = ENotYetExpired)]
fun attack_mark_expired_before_expiry_fails() {
    let mut s = setup();
    make_card(&mut s);
    ts::next_tx(&mut s, ATTACKER);
    {
        let mut market = ts::take_shared<FeaturedMarket>(&s);
        let mut clk = clock::create_for_testing(ts::ctx(&mut s));
        clk.set_for_testing(EXPIRY_MS - 1); // one ms before expiry
        featured_market::mark_expired(&mut market, &clk); // aborts
        clock::destroy_for_testing(clk);
        ts::return_shared(market);
    };
    ts::end(s);
}

// --- lifecycle guard: cannot double-mark ---

#[test]
#[expected_failure(abort_code = EAlreadyExpired)]
fun attack_double_mark_expired_fails() {
    let mut s = setup();
    make_card(&mut s);
    ts::next_tx(&mut s, ATTACKER);
    {
        let mut market = ts::take_shared<FeaturedMarket>(&s);
        let mut clk = clock::create_for_testing(ts::ctx(&mut s));
        clk.set_for_testing(EXPIRY_MS + 1);
        featured_market::mark_expired(&mut market, &clk); // ok
        featured_market::mark_expired(&mut market, &clk); // aborts
        clock::destroy_for_testing(clk);
        ts::return_shared(market);
    };
    ts::end(s);
}
