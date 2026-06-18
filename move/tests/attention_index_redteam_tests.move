#[test_only]
/// Adversarial tests for cal::attention_index.
///
/// Only covers attack surface NOT already exercised by `attention_index_tests`
/// (which covers: wrong/rotated cap, stale+replay version, unknown+empty
/// category, max_u64, 200-write overwrite-not-grow, rotated-new-cap-works).
module cal::attention_index_redteam_tests;

use cal::attention_index::{Self as ai, AttentionIndex, AdminCap, KeeperCap};
use std::string;
use sui::clock::{Self, Clock};
use sui::test_scenario::{Self as ts, Scenario};

const ADMIN: address = @0xAD;
const HOTWALLET: address = @0xBEEF;
const C0DE: address = @0xC0DE;

// Error code mirror: EWrongKeeperCap=1, EInvalidCategory=2, EStaleUpdate=3,
// EZeroKeeperAddress=4.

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

// === Attack: freeze the keeper by rotating into the zero address ===
// Defense added during review: `assert!(new_keeper != @0x0, EZeroKeeperAddress)`.

#[test]
#[expected_failure(abort_code = 4, location = cal::attention_index)]
fun attack_rotate_keeper_to_zero_aborts() {
    let mut scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);

    ai::rotate_keeper(&mut idx, &admin, @0x0, ts::ctx(&mut scenario));

    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::end(scenario);
}

// === Attack: accumulate live caps across a rotation chain ===
// After two rotations, the *middle* cap (valid for one window) must be dead too,
// proving only the single latest cap authorizes — not any historical one.

#[test]
#[expected_failure(abort_code = 1, location = cal::attention_index)] // EWrongKeeperCap
fun attack_chain_rotation_middle_cap_is_dead() {
    let mut scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let orig_keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);

    // Rotate #1: mint cap A → HOTWALLET (keeper_cap_id = A).
    ai::rotate_keeper(&mut idx, &admin, HOTWALLET, ts::ctx(&mut scenario));
    // Rotate #2: mint cap B → C0DE (keeper_cap_id = B; cap A is now stale).
    ai::rotate_keeper(&mut idx, &admin, C0DE, ts::ctx(&mut scenario));

    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::return_to_sender(&scenario, orig_keeper);

    // Pick up the middle cap A and try to write — must abort EWrongKeeperCap.
    ts::next_tx(&mut scenario, HOTWALLET);
    let mut idx2 = ts::take_shared<AttentionIndex>(&scenario);
    let cap_a = ts::take_from_sender<KeeperCap>(&scenario);
    let clock = new_clock(&mut scenario, 1);
    let v = ai::version(&idx2);

    ai::update_scores(&mut idx2, &cap_a, string::utf8(b"defi"), 1, 1, 1, 1, v, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx2);
    ts::return_to_sender(&scenario, cap_a);
    ts::end(scenario);
}

// === Attack: near-miss category injection (bypass the whitelist) ===
// Whitelist is exact-byte-match, so case/whitespace variants must be rejected —
// otherwise an attacker could inflate the VecMap with look-alike keys.

#[test]
#[expected_failure(abort_code = 2, location = cal::attention_index)] // EInvalidCategory
fun attack_category_case_variant_rejected() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, string::utf8(b"DeFi"), 1, 1, 1, 1, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

#[test]
#[expected_failure(abort_code = 2, location = cal::attention_index)] // EInvalidCategory
fun attack_category_trailing_space_rejected() {
    let mut scenario = setup();
    let keeper = ts::take_from_sender<KeeperCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);
    let clock = new_clock(&mut scenario, 1);

    ai::update_scores(&mut idx, &keeper, string::utf8(b"defi "), 1, 1, 1, 1, 0, &clock);

    clock::destroy_for_testing(clock);
    ts::return_shared(idx);
    ts::return_to_sender(&scenario, keeper);
    ts::end(scenario);
}

// === Provenance flag round-trip ===
// is_methodology_set must be false at init, true after a real blob, and admin
// can knowingly unset it back to the sentinel.

#[test]
fun methodology_flag_roundtrip() {
    let scenario = setup();
    let admin = ts::take_from_sender<AdminCap>(&scenario);
    let mut idx = ts::take_shared<AttentionIndex>(&scenario);

    assert!(!ai::is_methodology_set(&idx), 0);
    ai::update_methodology(&mut idx, &admin, object::id_from_address(@0xCAFE));
    assert!(ai::is_methodology_set(&idx), 1);
    ai::update_methodology(&mut idx, &admin, object::id_from_address(@0x0));
    assert!(!ai::is_methodology_set(&idx), 2);

    ts::return_shared(idx);
    ts::return_to_sender(&scenario, admin);
    ts::end(scenario);
}
