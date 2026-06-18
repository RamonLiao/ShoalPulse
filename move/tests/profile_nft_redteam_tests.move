#[test_only]
/// Adversarial tests for `profile_nft`. Coverage focus: keeper-cap auth via
/// id-comparison (a retired cap is dead even if still physically held),
/// rotation strand-guard, and the defensive bounds on `evolve` / category keys.
/// `mint` self-inflation is structurally impossible (mint hardcodes Newbie
/// tier 0 and takes no class/tier args), so it is asserted in the unit suite,
/// not here.
module cal::profile_nft_redteam_tests;

use cal::profile_nft::{
    Self,
    ProfileNFT,
    ProfileRegistry,
    AdminCap,
    LevelUpCap,
    EWrongLevelUpCap,
    EInvalidCategory,
    EZeroKeeperAddress,
    EInvalidClass,
    EInvalidTier,
};
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};

const DEPLOYER: address = @0xCA1;
const USER: address = @0x5E2;
const ATTACKER: address = @0xBAD;
const NEW_KEEPER: address = @0xC2;
const BLOB_A: address = @0xB10BA;
const MINT_MS: u64 = 1_700_000;

fun setup(): Scenario {
    let mut s = ts::begin(DEPLOYER);
    {
        profile_nft::init_for_testing(ts::ctx(&mut s));
    };
    s
}

fun user_mints(s: &mut Scenario) {
    ts::next_tx(s, USER);
    {
        let mut clk = clock::create_for_testing(ts::ctx(s));
        clk.set_for_testing(MINT_MS);
        profile_nft::mint(object::id_from_address(BLOB_A), &clk, ts::ctx(s));
        clock::destroy_for_testing(clk);
    };
}

/// Rotates the level-up cap away from DEPLOYER to NEW_KEEPER, retiring the old.
fun rotate_away(s: &mut Scenario) {
    ts::next_tx(s, DEPLOYER);
    {
        let mut registry = ts::take_shared<ProfileRegistry>(s);
        let admin = ts::take_from_sender<AdminCap>(s);
        profile_nft::rotate_level_up_cap(&mut registry, &admin, NEW_KEEPER, ts::ctx(s));
        ts::return_shared(registry);
        ts::return_to_sender(s, admin);
    };
}

// --- auth: a retired cap cannot record outcomes ---

#[test]
#[expected_failure(abort_code = EWrongLevelUpCap)]
fun attack_record_outcome_with_retired_cap_fails() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    rotate_away(&mut s);
    // DEPLOYER still physically holds the OLD cap and tries to forge a win.
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let old_cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &old_cap, &mut nft, b"defi".to_string(), true); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, old_cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- auth: a retired cap cannot evolve ---

#[test]
#[expected_failure(abort_code = EWrongLevelUpCap)]
fun attack_evolve_with_retired_cap_fails() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    rotate_away(&mut s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let old_cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::evolve(&registry, &old_cap, &mut nft, 4, 5, object::id_from_address(BLOB_A)); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, old_cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- rotation refuses to strand the cap ---

#[test]
#[expected_failure(abort_code = EZeroKeeperAddress)]
fun attack_rotate_to_zero_aborts() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<ProfileRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        profile_nft::rotate_level_up_cap(&mut registry, &admin, @0x0, ts::ctx(&mut s)); // aborts
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}

// --- defensive bound: class out of range ---

#[test]
#[expected_failure(abort_code = EInvalidClass)]
fun attack_evolve_class_out_of_range_aborts() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::evolve(&registry, &cap, &mut nft, 5, 0, object::id_from_address(BLOB_A)); // class 5 > MAX 4
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- defensive bound: tier out of range ---

#[test]
#[expected_failure(abort_code = EInvalidTier)]
fun attack_evolve_tier_out_of_range_aborts() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::evolve(&registry, &cap, &mut nft, 0, 6, object::id_from_address(BLOB_A)); // tier 6 > MAX 5
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- bounded map: keeper cannot insert a typo'd category ---

#[test]
#[expected_failure(abort_code = EInvalidCategory)]
fun attack_record_outcome_bad_category_aborts() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"defII".to_string(), true); // typo
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}
