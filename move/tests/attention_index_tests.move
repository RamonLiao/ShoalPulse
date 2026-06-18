#[test_only]
module cal::attention_index_tests;

use cal::attention_index::{
    Self as ai,
    AttentionIndex,
    AdminCap,
    KeeperCap,
};
use std::string::{Self, String};
use sui::clock::{Self, Clock};
use sui::test_scenario::{Self as ts, Scenario};

const ADMIN: address = @0xAD;
const HOTWALLET: address = @0xBEEF;

const MAX_U64: u64 = 18446744073709551615;

// Error code mirror (consts are module-private; expected_failure uses literals).
// EWrongKeeperCap = 1, EInvalidCategory = 2, EStaleUpdate = 3.

fun defi(): String { string::utf8(b"defi") }
fun meme(): String { string::utf8(b"meme") }
fun nft_gaming(): String { string::utf8(b"nft_gaming") }

/// Init the module and leave the scenario at a fresh tx by ADMIN.
fun setup(): Scenario {
    let mut scenario = ts::begin(ADMIN);
    ai::init_for_testing(ts::ctx(&mut scenario));
    ts::next_tx(&mut scenario, ADMIN);
    scenario
}

fun new_clock(scenario: &mut Scenario, ts_ms: u64): Clock {
    let mut c = clock::create_for_testing(ts::ctx(scenario));
    clock::set_for_testing(&mut c, ts_ms);
    c
}

// === 1. init ===

#[test]
fun test_init_creates_index_and_caps() {
    let scenario = setup();
    // Caps landed with the deployer.
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let idx = ts::take_shared<AttentionIndex>(&scenario);

    assert!(ai::version(&idx) == 0, 100);
    assert!(ai::tvl_updated_at_ms(&idx) == 0, 101);
    // methodology sentinel == @0x0.
    assert!(ai::methodology_blob_id(&idx) == object::id_from_address(@0x0), 102);
    // never-written category reads as 0.
    assert!(ai::composite_score_of(&idx, &defi()) == 0, 103);

    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

// === 2. update_scores happy path ===

#[test]
fun test_update_scores_happy_path() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1_700_000_000_000);

    ai::update_scores(&mut idx, &keeper, defi(), 1800, 900, 1100, 1400, 0, &clock);

    assert!(ai::version(&idx) == 1, 200);
    assert!(ai::tvl_updated_at_ms(&idx) == 1_700_000_000_000, 201);
    assert!(ai::composite_score_of(&idx, &defi()) == 1400, 202);
    assert!(*ai::tvl_scores(&idx).get(&defi()) == 1800, 203);
    assert!(*ai::social_scores(&idx).get(&defi()) == 900, 204);
    assert!(*ai::market_scores(&idx).get(&defi()) == 1100, 205);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

#[test]
fun test_update_scores_emits_event() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 42);

    ai::update_scores(&mut idx, &keeper, meme(), 1, 2, 3, 4, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    // Exactly one IndexUpdated event in this tx.
    let effects = ts::next_tx(&mut scenario, ADMIN);
    assert!(ts::num_user_events(&effects) == 1, 210);
    ts::end(scenario);
}

// === 6. all three categories accepted ===

#[test]
fun test_all_valid_categories_accepted() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, defi(), 10, 0, 0, 11, 0, &clock);
    ai::update_scores(&mut idx, &keeper, meme(), 20, 0, 0, 22, 1, &clock);
    ai::update_scores(&mut idx, &keeper, nft_gaming(), 30, 0, 0, 33, 2, &clock);

    assert!(ai::version(&idx) == 3, 600);
    assert!(ai::composite_score_of(&idx, &defi()) == 11, 601);
    assert!(ai::composite_score_of(&idx, &meme()) == 22, 602);
    assert!(ai::composite_score_of(&idx, &nft_gaming()) == 33, 603);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

// === 3 & 7. wrong/rotated keeper cap ===

#[test]
#[expected_failure(abort_code = 1, location = cal::attention_index)] // EWrongKeeperCap
fun test_update_with_rotated_old_cap_fails() {
    let mut scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let old_keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    // Rotate to a brand-new cap held by HOTWALLET; old_keeper is now retired.
    ai::rotate_keeper(&mut idx, &admin, HOTWALLET, ts::ctx(&mut scenario));

    // Old cap must no longer write.
    ai::update_scores(&mut idx, &old_keeper, defi(), 1, 1, 1, 1, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::return_to_sender(&scenario, old_keeper);
    ts::end(scenario);
}

#[test]
fun test_rotated_new_cap_works() {
    let mut scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let old_keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);

    ai::rotate_keeper(&mut idx, &admin, HOTWALLET, ts::ctx(&mut scenario));
    ts::return_to_sender(&scenario, admin);
    ts::return_to_sender(&scenario, old_keeper);

    // New cap was transferred to HOTWALLET.
    ts::next_tx(&mut scenario, HOTWALLET);
    let new_keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let clock = new_clock(&mut scenario, 7);

    ai::update_scores(&mut idx, &new_keeper, defi(), 5, 5, 5, 5, 0, &clock);
    assert!(ai::version(&idx) == 1, 700);
    assert!(ai::composite_score_of(&idx, &defi()) == 5, 701);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, new_keeper);
    ts::end(scenario);
}

// === 4. stale version ===

#[test]
#[expected_failure(abort_code = 3, location = cal::attention_index)] // EStaleUpdate
fun test_update_stale_expected_version_fails() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    // version is 0; passing 5 is stale.
    ai::update_scores(&mut idx, &keeper, defi(), 1, 1, 1, 1, 5, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

#[test]
#[expected_failure(abort_code = 3, location = cal::attention_index)] // EStaleUpdate
fun test_version_replay_fails() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    // First write at version 0 → bumps to 1.
    ai::update_scores(&mut idx, &keeper, defi(), 1, 1, 1, 1, 0, &clock);
    // Replaying expected_version 0 must fail (current is 1).
    ai::update_scores(&mut idx, &keeper, defi(), 2, 2, 2, 2, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

// === 5. invalid category ===

#[test]
#[expected_failure(abort_code = 2, location = cal::attention_index)] // EInvalidCategory
fun test_unknown_category_fails() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, string::utf8(b"shitcoin"), 1, 1, 1, 1, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

#[test]
#[expected_failure(abort_code = 2, location = cal::attention_index)] // EInvalidCategory
fun test_empty_category_fails() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, string::utf8(b""), 1, 1, 1, 1, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

// === 8. update_methodology ===

#[test]
fun test_update_methodology() {
    let scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);

    let new_blob = object::id_from_address(@0xCAFE);
    ai::update_methodology(&mut idx, &admin, new_blob);
    assert!(ai::methodology_blob_id(&idx) == new_blob, 800);

    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::end(scenario);
}

// === Monkey / extreme ===

#[test]
fun test_max_u64_scores() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, defi(), MAX_U64, MAX_U64, MAX_U64, MAX_U64, 0, &clock);
    assert!(ai::composite_score_of(&idx, &defi()) == MAX_U64, 900);
    assert!(*ai::tvl_scores(&idx).get(&defi()) == MAX_U64, 901);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

#[test]
fun test_many_sequential_updates_overwrite_not_grow() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    let mut i = 0u64;
    while (i < 200) {
        ai::update_scores(&mut idx, &keeper, defi(), i, i, i, i, i, &clock);
        i = i + 1;
    };

    // version tracked every write; map stayed a single entry (overwrite, not append).
    assert!(ai::version(&idx) == 200, 910);
    assert!(ai::composite_score_of(&idx, &defi()) == 199, 911);
    assert!(ai::tvl_scores(&idx).length() == 1, 912);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}
