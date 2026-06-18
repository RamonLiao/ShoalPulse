#[test_only]
/// Happy-path + accessor + lifecycle unit tests for `profile_nft`. Covers mint
/// defaults, keeper-gated `record_outcome` (win/loss/streak/category bookkeeping),
/// `evolve` write-back, and cap rotation. Adversarial paths live in
/// `profile_nft_redteam_tests`.
module cal::profile_nft_tests;

use cal::profile_nft::{
    Self,
    ProfileNFT,
    ProfileRegistry,
    AdminCap,
    LevelUpCap,
};
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};

const DEPLOYER: address = @0xCA1;
const USER: address = @0x5E2;
const NEW_KEEPER: address = @0xC2;

const BLOB_A: address = @0xB10BA;
const BLOB_B: address = @0xB10BB;
const MINT_MS: u64 = 1_700_000;

// --- helpers ---

fun setup(): Scenario {
    let mut s = ts::begin(DEPLOYER);
    {
        profile_nft::init_for_testing(ts::ctx(&mut s));
    };
    s
}

/// USER mints a Newbie with BLOB_A art at MINT_MS.
fun user_mints(s: &mut Scenario) {
    ts::next_tx(s, USER);
    {
        let mut clk = clock::create_for_testing(ts::ctx(s));
        clk.set_for_testing(MINT_MS);
        profile_nft::mint(object::id_from_address(BLOB_A), &clk, ts::ctx(s));
        clock::destroy_for_testing(clk);
    };
}

// --- init ---

#[test]
fun test_deployer_holds_caps() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        assert!(profile_nft::level_up_cap_id(&registry) == object::id(&cap), 0);
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}

// --- mint ---

#[test]
fun test_mint_defaults_and_event() {
    let mut s = setup();
    user_mints(&mut s);
    let effects = ts::next_tx(&mut s, USER);
    assert!(ts::num_user_events(&effects) == 1, 0); // Minted

    {
        let nft = ts::take_from_sender<ProfileNFT>(&s);
        assert!(profile_nft::class(&nft) == 0, 1);
        assert!(profile_nft::tier(&nft) == 0, 2);
        assert!(profile_nft::wins(&nft) == 0, 3);
        assert!(profile_nft::losses(&nft) == 0, 4);
        assert!(profile_nft::streak(&nft) == 0, 5);
        assert!(profile_nft::category_specialty(&nft).is_empty(), 6);
        assert!(profile_nft::image_blob_id(&nft) == object::id_from_address(BLOB_A), 7);
        assert!(profile_nft::minted_at_ms(&nft) == MINT_MS, 8);
        ts::return_to_sender(&s, nft);
    };
    ts::end(s);
}

// --- record_outcome ---

#[test]
fun test_record_win_bumps_streak_and_category() {
    let mut s = setup();
    user_mints(&mut s);
    // Keeper (DEPLOYER) records two defi wins.
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"defi".to_string(), true);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"defi".to_string(), true);

        assert!(profile_nft::wins(&nft) == 2, 0);
        assert!(profile_nft::losses(&nft) == 0, 1);
        assert!(profile_nft::streak(&nft) == 2, 2);
        assert!(*profile_nft::category_specialty(&nft).get(&b"defi".to_string()) == 2, 3);

        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    // One OutcomeRecorded event per call → two from the block above.
    let effects = ts::next_tx(&mut s, DEPLOYER);
    assert!(ts::num_user_events(&effects) == 2, 4);
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

#[test]
fun test_loss_resets_streak_only() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"meme".to_string(), true);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"meme".to_string(), false);

        assert!(profile_nft::wins(&nft) == 1, 0);
        assert!(profile_nft::losses(&nft) == 1, 1);
        assert!(profile_nft::streak(&nft) == 0, 2); // reset
        // A loss does NOT touch category_specialty.
        assert!(*profile_nft::category_specialty(&nft).get(&b"meme".to_string()) == 1, 3);

        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

#[test]
fun test_record_outcome_emits_event_per_call() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"nft_gaming".to_string(), true);
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    let effects = ts::next_tx(&mut s, DEPLOYER);
    assert!(ts::num_user_events(&effects) == 1, 0);
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- evolve ---

#[test]
fun test_evolve_writes_class_tier_blob() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::evolve(&registry, &cap, &mut nft, 4, 5, object::id_from_address(BLOB_B));

        assert!(profile_nft::class(&nft) == 4, 0);
        assert!(profile_nft::tier(&nft) == 5, 1);
        assert!(profile_nft::image_blob_id(&nft) == object::id_from_address(BLOB_B), 2);

        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    let effects = ts::next_tx(&mut s, DEPLOYER);
    assert!(ts::num_user_events(&effects) == 1, 3); // Evolved
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

// --- rotate_level_up_cap ---

#[test]
fun test_rotate_new_keeper_can_record() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    // Admin rotates the level-up cap to NEW_KEEPER.
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<ProfileRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        profile_nft::rotate_level_up_cap(&mut registry, &admin, NEW_KEEPER, ts::ctx(&mut s));
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    // NEW_KEEPER records with the fresh cap.
    ts::next_tx(&mut s, NEW_KEEPER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        assert!(profile_nft::level_up_cap_id(&registry) == object::id(&cap), 0);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"defi".to_string(), true);
        assert!(profile_nft::wins(&nft) == 1, 1);
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    transfer::public_transfer(nft, USER);
    ts::end(s);
}

#[test]
fun test_rotate_emits_event() {
    let mut s = setup();
    ts::next_tx(&mut s, DEPLOYER);
    {
        let mut registry = ts::take_shared<ProfileRegistry>(&s);
        let admin = ts::take_from_sender<AdminCap>(&s);
        profile_nft::rotate_level_up_cap(&mut registry, &admin, NEW_KEEPER, ts::ctx(&mut s));
        let effects = ts::next_tx(&mut s, DEPLOYER);
        assert!(ts::num_user_events(&effects) == 1, 0);
        ts::return_shared(registry);
        ts::return_to_sender(&s, admin);
    };
    ts::end(s);
}

// --- tradeability: NFT survives transfer with state intact ---

#[test]
fun test_nft_is_tradeable_state_persists() {
    let mut s = setup();
    user_mints(&mut s);
    ts::next_tx(&mut s, USER);
    let mut nft = ts::take_from_sender<ProfileNFT>(&s);
    ts::next_tx(&mut s, DEPLOYER);
    {
        let registry = ts::take_shared<ProfileRegistry>(&s);
        let cap = ts::take_from_sender<LevelUpCap>(&s);
        profile_nft::record_outcome(&registry, &cap, &mut nft, b"defi".to_string(), true);
        ts::return_shared(registry);
        ts::return_to_sender(&s, cap);
    };
    // USER sells to NEW_KEEPER; reputation (wins) rides along.
    transfer::public_transfer(nft, NEW_KEEPER);
    ts::next_tx(&mut s, NEW_KEEPER);
    {
        let nft = ts::take_from_sender<ProfileNFT>(&s);
        assert!(profile_nft::wins(&nft) == 1, 0);
        ts::return_to_sender(&s, nft);
    };
    ts::end(s);
}
