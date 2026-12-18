//! Market registry, resolution state machine, bond treasury and signed reports.
//! All money is in six-decimal atoms. Only token calls use the token's decimals.
#![no_std]

extern crate alloc;

mod assertions;
mod cre;
pub use cre::CRE_TESTNET;
mod lifecycle;
#[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
mod prices;
#[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
pub use prices::{PriceAsset, PriceCapture, PriceComparator, PriceEvent, PriceProvider};
mod proposals;
mod registry;
mod state;
mod treasury;
mod trust;
pub use state::*;

use soroban_sdk::{contract, contracterror};

#[contract]
pub struct Oracle;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    BadArgument = 1,
    BadDecimals = 2,
    Overflow = 3,
    Unauthorized = 4,
    UnknownMarket = 5,
    DuplicateMarket = 6,
    NoFactory = 7,
    NoActiveTrustSet = 8,
    BadGlobals = 9,
    GroupMismatch = 10,
    BadTimes = 11,
    BadFeed = 12,
    BadAllowList = 13,
    BadAiConfig = 14,
    BadVenueConfig = 15,
    BadTrustSet = 16,
    NotCommitteeMember = 17,
    NotEnoughSignatures = 18,
    SignersNotSorted = 19,
    SignatureExpired = 20,
    BadPayload = 21,
    GateClosed = 22,
    OutcomeNotAllowed = 23,
    GroupYesTaken = 24,
    WrongState = 25,
    TooEarly = 26,
    EngineCallFailed = 27,
    NoFeed = 28,
    MaxAttempts = 29,
    ExpiryAfterVoidDeadline = 30,
    TreasuryShort = 31,
    PerMarketCapExceeded = 32,
    NoLiveAssertion = 33,
    TooManyOpenDisputes = 34,
    InsufficientLedger = 35,
    BelowCommitments = 36,
    SimModeOff = 37,
    ProductionSetRequired = 38,
    BadReport = 39,
    WrongWorkflow = 40,
    NotReporter = 41,
    BadSignature = 42,
    InexactTransfer = 43,
    VenueMismatch = 44,
    UnknownGroup = 45,
    AboveFaucetCap = 46,
    AlreadySubmitted = 47,
    BadPriceProvider = 48,
    BadPriceEvent = 49,
    WrongNetwork = 50,
}
