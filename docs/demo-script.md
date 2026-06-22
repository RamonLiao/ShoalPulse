# CAL — Crypto Attention Layer · Demo Script

**Total: 5 minutes** — 1 min pitch slide · 3 min live demo · 1 min future vision.
British English. Spoken cues in plain text; *(stage directions in italics)*.

---

## Part 1 — Pitch Slide (1 minute, single slide)

**Title:** CAL — the Crypto Attention Layer
**One-liner:** Swipe to predict. Every bet writes crypto's attention on-chain.

**The problem (≈20s)**
- Crypto attention — which narratives are heating up — lives off-chain, in feeds and group chats. It's noisy, unverifiable, and nothing can build on it.
- On-chain prediction markets capture conviction perfectly, but they're clunky: seed phrases, gas, capital, ten clicks per trade.

**Our solution (≈25s)**
- CAL turns DeepBook Predict into a Tinder-style deck: swipe right for UP, left for DOWN on whether BTC holds a strike at expiry.
- Sign in with Google — zkLogin, no seed phrase. Gas is sponsored, so the first bet is frictionless.
- Crucially, every bet is attributed on-chain through an **Attention Index** — a composite, per-narrative attention score that any other dApp can read.

**Why Sui + DeepBook (≈15s)**
- DeepBook Predict gives us a real, liquid BTC prediction venue. Sui's object model lets us emit a clean, readable attention primitive — and zkLogin + sponsored transactions make the onboarding genuinely mainstream.

*(Closing line)* — "We're not just another betting app. We're turning betting flow into a public attention signal the whole ecosystem can compose on."

---

## Part 2 — Live Demo (3 minutes)

> Pre-flight checklist *(do before you present, off-camera)*: dev server on `localhost:3000`; reserve wallet funded (DUSDC + gas + CuratorCap); a fresh Google account ready; at least one live BTC oracle on DeepBook Predict.

### Beat 1 — Frictionless onboarding (≈30s)
*(Start logged out.)*
- "No wallet, no seed phrase. I just sign in with Google."
- *(Click Connect → Sign in with Google → complete zkLogin.)*
- "That derived a Sui address for me through zkLogin, and the app has already topped me up with test DUSDC. I never saw a gas prompt — every transaction here is sponsored."

### Beat 2 — The swipe deck (≈45s)
- "These are live BTC markets from DeepBook Predict, grouped by narrative — DeFi, Meme, NFT & Gaming."
- "Each card asks one question: does BTC hold above the strike at expiry?"
- *(Swipe right on a DeFi card.)* "Swipe right — I'm betting UP."
- *(Swipe left on another.)* "Swipe left — I think this one fades."
- "I set my conviction with the slider — that's my stake."

### Beat 3 — One atomic, sponsored bet (≈45s)
- *(Open the cart, show staged predictions.)* "Both predictions go into a single basket."
- *(Press Submit.)* "Watch the status: it prepares my Predict account, prices each market live, features them, then fires one atomic transaction."
- "Behind the scenes that's a single programmable transaction block: deposit, then a real `predict::mint` for each position, plus a `record_bet_via` call that attributes the bet on-chain — all or nothing."

### Beat 4 — Proof it's real, on-chain (≈30s)
*(Open the browser console or a block explorer for the digest.)*
- "Here's the transaction. Two `PositionMinted` events from DeepBook Predict — these are genuine on-chain positions, not a mock."
- "And alongside them, our `BetPlacedVia` events, each carrying an `attention_snapshot` — the live attention score for that narrative, captured at bet time."

### Beat 5 — Portfolio, settlement and the Attention Radar (≈30s)
- *(Open Portfolio.)* "My positions are reconstructed straight from chain events — open ones here, settled ones ready to redeem there. Redeem is a single sponsored click."
- *(Open the Attention Radar.)* "And this is the payoff: the Attention Index. Every bet across every user feeds a composite, per-narrative score, readable by anyone on-chain. This radar is just our view of a primitive that belongs to the whole ecosystem."

---

## Part 3 — Future Vision (1 minute)

- **The Attention Index as a public good.** Today it powers our radar; tomorrow it's an on-chain attention oracle. Structured products, vaults and other prediction venues can read it without trusting us — its value grows with how widely it's *read*, not with what we write.
- **Deeper markets.** Beyond BTC: every DeepBook Predict oracle, partial redemptions, and permissionless keeper-driven settlement so positions resolve without us in the loop.
- **Mainstream onboarding at scale.** zkLogin plus sponsored gas already removes the seed phrase and the gas barrier. Next: mobile, and a social layer on the trader Profile NFT — tiers, streaks and narrative specialisms — turning attention into reputation.
- **The thesis.** Prediction flow is the purest signal of what crypto is paying attention to. CAL captures it at the point of conviction and writes it on-chain, once, for everyone to build on.

*(Closing line)* — "Swipe to predict. We'll write crypto's attention on-chain — and hand it to the ecosystem."

---

### Timing crib
| Segment | Target | Running |
|---|---|---|
| Pitch slide | 1:00 | 1:00 |
| Demo · onboarding | 0:30 | 1:30 |
| Demo · swipe deck | 0:45 | 2:15 |
| Demo · atomic bet | 0:45 | 3:00 |
| Demo · on-chain proof | 0:30 | 3:30 |
| Demo · portfolio + radar | 0:30 | 4:00 |
| Future vision | 1:00 | 5:00 |
