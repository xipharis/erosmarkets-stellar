//! Integer foundation: checked 256-bit arithmetic, explicit directed rounding and typed errors.
//!
//! Narrowing and signedness conversions are checked even when the caller's domain
//! excludes out-of-range inputs. Silent truncation could turn an invalid amount into
//! a valid one. These helpers return [`MathError::Overflow`] on a failed conversion.

use ethnum::{I256, U256};

/// Arithmetic and domain failures, including overflow and division by zero in full-precision division.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MathError {
    Overflow,
    DivisionByZero,
    Domain,
    Bounds,
    BadUnits,
    PriceNotInterior,
    Unsorted,
    ReservationUnderflow,
    ZeroWorkBudget,
    BadOutcome,
    ConflictingFinalOutcome,
    InvalidBinaryOutcome,
    OutcomeNotFinal,
}

pub type Res<T> = Result<T, MathError>;

/// `QMath.Q`: one USDC atom = 1e18 Q.
pub const Q: U256 = U256::new(1_000_000_000_000_000_000);
/// 1e18 fixed point.
pub const WAD: U256 = U256::new(1_000_000_000_000_000_000);
/// 2^40 lots: inclusive position bound (`QMath.position`).
pub const MAX_POSITION_LOTS: U256 = U256::new(1 << 40);
/// 2^180 Q: exclusive cash bound (`QMath.cash`).
pub const CASH_Q_BOUND: U256 = U256::from_words(1 << 52, 0);

/// Checked arithmetic that maps overflow and division by zero to typed errors.
pub trait Ck: Sized {
    fn ck_add(self, rhs: Self) -> Res<Self>;
    fn ck_sub(self, rhs: Self) -> Res<Self>;
    fn ck_mul(self, rhs: Self) -> Res<Self>;
    /// Truncating division, erroring on zero and on `MIN / -1`.
    fn ck_div(self, rhs: Self) -> Res<Self>;
    fn ck_rem(self, rhs: Self) -> Res<Self>;
}

macro_rules! impl_ck {
    ($($t:ty),*) => {$(
        impl Ck for $t {
            #[inline]
            fn ck_add(self, rhs: Self) -> Res<Self> { self.checked_add(rhs).ok_or(MathError::Overflow) }
            #[inline]
            fn ck_sub(self, rhs: Self) -> Res<Self> { self.checked_sub(rhs).ok_or(MathError::Overflow) }
            #[inline]
            fn ck_mul(self, rhs: Self) -> Res<Self> { self.checked_mul(rhs).ok_or(MathError::Overflow) }
            #[inline]
            fn ck_div(self, rhs: Self) -> Res<Self> {
                if rhs == <$t>::from(0u8) { return Err(MathError::DivisionByZero); }
                self.checked_div(rhs).ok_or(MathError::Overflow)
            }
            #[inline]
            fn ck_rem(self, rhs: Self) -> Res<Self> {
                if rhs == <$t>::from(0u8) { return Err(MathError::DivisionByZero); }
                self.checked_rem(rhs).ok_or(MathError::Overflow)
            }
        }
    )*};
}
impl_ck!(u128, i128, u64, i64, u32, u16);

// Multiplication and division work on 32-bit digits, least significant first. One schoolbook
// product and one long division (Knuth, TAOCP 4.3.1 Algorithm D) serve every width up to 512 by
// 256 bits, which keeps the contract code small; operands that fit 64 bits use native division.
// Results are exact, and are tested against ethnum and ruint in `tests/fast_paths.rs`.

const D: usize = 8;
const W: usize = 16;

#[allow(clippy::cast_possible_truncation)] // splitting words into digits
fn digits(x: &U256) -> [u32; D] {
    let (hi, lo) = x.into_words();
    core::array::from_fn(|i| {
        let w = if i < 4 { lo } else { hi };
        (w >> ((i & 3) << 5)) as u32
    })
}

fn joined(d: &[u32]) -> U256 {
    let half = |h: &[u32]| {
        h.iter()
            .rev()
            .fold(0u128, |w, x| (w << 32) | u128::from(*x))
    };
    U256::from_words(half(&d[4..8]), half(&d[..4]))
}

/// `x` as a `u64` when it fits.
fn small_u(x: &U256) -> Option<u64> {
    let (hi, lo) = x.into_words();
    if hi == 0 {
        u64::try_from(lo).ok()
    } else {
        None
    }
}

/// The 512-bit product.
#[inline(never)]
#[allow(clippy::cast_possible_truncation, clippy::arithmetic_side_effects)]
fn wide(x: &U256, y: &U256) -> [u32; W] {
    let (a, b) = (digits(x), digits(y));
    let mut out = [0u32; W];
    for (i, m) in a.iter().enumerate() {
        let mut carry = 0u64;
        for (j, n) in b.iter().enumerate() {
            // At most (2^32 - 1)^2 + 2 (2^32 - 1) = 2^64 - 1.
            let t = u64::from(*m) * u64::from(*n) + u64::from(out[i + j]) + carry;
            out[i + j] = t as u32;
            carry = t >> 32;
        }
        out[i + D] = carry as u32;
    }
    out
}

/// Quotient and remainder of `n / d`; `d != 0`.
#[inline(never)]
#[allow(clippy::cast_possible_truncation, clippy::arithmetic_side_effects)]
fn long_div(n: &[u32; W], d: &U256) -> ([u32; W], U256) {
    let d = digits(d);
    let k = D - d.iter().rev().take_while(|x| **x == 0).count();
    let shift = d[k - 1].leading_zeros();
    // The digit of a left shift by `shift` (0..=31) that takes `hi` and the bits below it.
    let shl = |hi: u32, lo: u32| (((u64::from(hi) << 32 | u64::from(lo)) << shift) >> 32) as u32;
    let mut v = [0u32; D];
    let mut u = [0u32; W + 1];
    for i in 0..D {
        v[i] = shl(d[i], if i == 0 { 0 } else { d[i - 1] });
    }
    for i in 0..=W {
        u[i] = shl(
            if i == W { 0 } else { n[i] },
            if i == 0 { 0 } else { n[i - 1] },
        );
    }
    let top = u64::from(v[k - 1]);
    let mut q = [0u32; W];
    for j in (0..=W - k).rev() {
        let head = u64::from(u[j + k]) << 32 | u64::from(u[j + k - 1]);
        let (mut est, mut rem) = (head / top, head % top);
        // The estimate is at most two too large; this corrects all but one rare step of it.
        while rem >> 32 == 0
            && (est >> 32 != 0
                || (k > 1 && est * u64::from(v[k - 2]) > (rem << 32 | u64::from(u[j + k - 2]))))
        {
            est -= 1;
            rem += top;
        }
        // u[j..=j+k] -= est * v
        let (mut carry, mut borrow) = (0u64, 0u64);
        for i in 0..=k {
            let p = if i < k { est * u64::from(v[i]) } else { 0 } + carry;
            carry = p >> 32;
            let t = u64::from(u[j + i])
                .wrapping_sub(p & 0xffff_ffff)
                .wrapping_sub(borrow);
            u[j + i] = t as u32;
            borrow = t >> 63;
        }
        if borrow != 0 {
            est -= 1;
            let mut c = 0u64;
            for i in 0..=k {
                let t = u64::from(u[j + i]) + if i < k { u64::from(v[i]) } else { 0 } + c;
                u[j + i] = t as u32;
                c = t >> 32;
            }
        }
        q[j] = est as u32;
    }
    let mut r = [0u32; D];
    for (i, x) in r.iter_mut().enumerate().take(k) {
        *x = ((u64::from(u[i + 1]) << 32 | u64::from(u[i])) >> shift) as u32;
    }
    (q, joined(&r))
}

/// The low 256 bits of `v`, or `Overflow` when they do not hold it.
fn narrow(v: &[u32; W]) -> Res<U256> {
    if v[D..].iter().any(|x| *x != 0) {
        return Err(MathError::Overflow);
    }
    Ok(joined(v))
}

/// Quotient and remainder of `x / d`, exact.
#[inline(never)]
fn div_rem_u(x: &U256, d: &U256) -> Res<(U256, U256)> {
    if *d == U256::ZERO {
        return Err(MathError::DivisionByZero);
    }
    if let (Some(a), Some(b)) = (small_u(x), small_u(d)) {
        let q = a.checked_div(b).ok_or(MathError::Overflow)?;
        let r = a.checked_rem(b).ok_or(MathError::Overflow)?;
        return Ok((U256::from(q), U256::from(r)));
    }
    let mut n = [0u32; W];
    n[..D].copy_from_slice(&digits(x));
    let (q, r) = long_div(&n, d);
    Ok((joined(&q), r))
}

/// `magnitude` with a sign, or `Overflow` outside the `I256` range.
fn with_sign(magnitude: U256, negative: bool) -> Res<I256> {
    let v = magnitude.as_i256();
    let v = if negative { v.wrapping_neg() } else { v };
    if v != I256::ZERO && (v < I256::ZERO) != negative {
        return Err(MathError::Overflow);
    }
    Ok(v)
}

// How a 256-bit operation reports failure (ST-09). Everywhere but in a Soroban contract it is a
// typed error. In a contract it traps: no caller recovers from a 256-bit arithmetic error, so
// both end in a failed transaction with nothing written, and without the error plumbing at
// hundreds of call sites the engine fits the network's contract size limit.

#[cfg(all(target_arch = "wasm32", target_os = "none"))]
mod outcome {
    use super::Res;
    pub type Ret<T> = T;
    #[inline(always)]
    pub fn ret<T>(r: Res<T>) -> Ret<T> {
        match r {
            Ok(v) => v,
            Err(_) => panic!(),
        }
    }
    #[inline(always)]
    pub fn res<T>(r: Ret<T>) -> Res<T> {
        Ok(r)
    }
}

#[cfg(not(all(target_arch = "wasm32", target_os = "none")))]
mod outcome {
    use super::Res;
    pub type Ret<T> = Res<T>;
    #[inline(always)]
    pub fn ret<T>(r: Res<T>) -> Ret<T> {
        r
    }
    #[inline(always)]
    pub fn res<T>(r: Ret<T>) -> Res<T> {
        r
    }
}

use outcome::{res, ret, Ret};

fn i_mul(a: &I256, b: &I256) -> Res<I256> {
    let m = a.unsigned_abs().ck_mul(b.unsigned_abs())?;
    with_sign(m, (*a < I256::ZERO) != (*b < I256::ZERO))
}

fn i_div(a: &I256, b: &I256) -> Res<I256> {
    let q = a.unsigned_abs().ck_div(b.unsigned_abs())?;
    with_sign(q, (*a < I256::ZERO) != (*b < I256::ZERO))
}

fn i_rem(a: &I256, b: &I256) -> Res<I256> {
    // `MIN % -1` is an overflow, as in ethnum and Rust.
    if *a == I256::MIN && *b == I256::MINUS_ONE {
        return Err(MathError::Overflow);
    }
    with_sign(a.unsigned_abs().ck_rem(b.unsigned_abs())?, *a < I256::ZERO)
}

#[inline(never)]
fn u256_add(a: &U256, b: &U256) -> Ret<U256> {
    ret(a.checked_add(*b).ok_or(MathError::Overflow))
}

#[inline(never)]
fn u256_sub(a: &U256, b: &U256) -> Ret<U256> {
    ret(a.checked_sub(*b).ok_or(MathError::Overflow))
}

#[inline(never)]
fn u256_mul(a: &U256, b: &U256) -> Ret<U256> {
    ret(narrow(&wide(a, b)))
}

#[inline(never)]
fn u256_div(a: &U256, b: &U256) -> Ret<U256> {
    ret(div_rem_u(a, b).map(|x| x.0))
}

#[inline(never)]
fn u256_rem(a: &U256, b: &U256) -> Ret<U256> {
    ret(div_rem_u(a, b).map(|x| x.1))
}

impl Ck for U256 {
    #[inline(always)]
    fn ck_add(self, rhs: Self) -> Res<Self> {
        res(u256_add(&self, &rhs))
    }
    #[inline(always)]
    fn ck_sub(self, rhs: Self) -> Res<Self> {
        res(u256_sub(&self, &rhs))
    }
    #[inline(always)]
    fn ck_mul(self, rhs: Self) -> Res<Self> {
        res(u256_mul(&self, &rhs))
    }
    #[inline(always)]
    fn ck_div(self, rhs: Self) -> Res<Self> {
        res(u256_div(&self, &rhs))
    }
    #[inline(always)]
    fn ck_rem(self, rhs: Self) -> Res<Self> {
        res(u256_rem(&self, &rhs))
    }
}

#[inline(never)]
fn i256_add(a: &I256, b: &I256) -> Ret<I256> {
    ret(a.checked_add(*b).ok_or(MathError::Overflow))
}

#[inline(never)]
fn i256_sub(a: &I256, b: &I256) -> Ret<I256> {
    ret(a.checked_sub(*b).ok_or(MathError::Overflow))
}

#[inline(never)]
fn i256_mul(a: &I256, b: &I256) -> Ret<I256> {
    ret(i_mul(a, b))
}

#[inline(never)]
fn i256_div(a: &I256, b: &I256) -> Ret<I256> {
    ret(i_div(a, b))
}

#[inline(never)]
fn i256_rem(a: &I256, b: &I256) -> Ret<I256> {
    ret(i_rem(a, b))
}

impl Ck for I256 {
    #[inline(always)]
    fn ck_add(self, rhs: Self) -> Res<Self> {
        res(i256_add(&self, &rhs))
    }
    #[inline(always)]
    fn ck_sub(self, rhs: Self) -> Res<Self> {
        res(i256_sub(&self, &rhs))
    }
    #[inline(always)]
    fn ck_mul(self, rhs: Self) -> Res<Self> {
        res(i256_mul(&self, &rhs))
    }
    #[inline(always)]
    fn ck_div(self, rhs: Self) -> Res<Self> {
        res(i256_div(&self, &rhs))
    }
    #[inline(always)]
    fn ck_rem(self, rhs: Self) -> Res<Self> {
        res(i256_rem(&self, &rhs))
    }
}

/// `U256` from any unsigned primitive.
#[inline]
pub fn u(v: u128) -> U256 {
    U256::new(v)
}

/// `I256` from any signed primitive.
#[inline]
pub fn i(v: i128) -> I256 {
    I256::new(v)
}

/// `QMath.signed`: reverts `Bounds` above `int256.max`.
#[inline(always)]
pub fn signed(x: U256) -> Res<I256> {
    res(signed_checked(&x))
}

#[inline(never)]
fn signed_checked(x: &U256) -> Ret<I256> {
    if *x > I256::MAX.as_u256() {
        return ret(Err(MathError::Bounds));
    }
    ret(Ok(x.as_i256()))
}

/// Checked `I256 -> U256` for values known non-negative.
#[inline(always)]
pub fn unsigned(x: I256) -> Res<U256> {
    res(unsigned_checked(&x))
}

#[inline(never)]
fn unsigned_checked(x: &I256) -> Ret<U256> {
    if *x < I256::ZERO {
        return ret(Err(MathError::Overflow));
    }
    ret(Ok(x.as_u256()))
}

/// `QMath.abs`: |x| without overflow, including `int256.min`.
#[inline]
pub fn abs(x: I256) -> U256 {
    x.unsigned_abs()
}

/// `QMath.position`: |x| <= 2^40 lots, returned as the storage width `int128`.
pub fn position(x: I256) -> Res<i128> {
    if abs(x) > MAX_POSITION_LOTS {
        return Err(MathError::Bounds);
    }
    i128::try_from(x).map_err(|_| MathError::Bounds)
}

/// `QMath.cash`: |x| < 2^180 Q.
#[inline(always)]
pub fn cash(x: I256) -> Res<I256> {
    res(cash_checked(&x))
}

#[inline(never)]
fn cash_checked(x: &I256) -> Ret<I256> {
    if abs(*x) >= CASH_Q_BOUND {
        return ret(Err(MathError::Bounds));
    }
    ret(Ok(*x))
}

/// `QMath.positive`: max(x, 0) as unsigned.
#[inline]
pub fn positive(x: I256) -> U256 {
    if x > I256::ZERO {
        x.as_u256()
    } else {
        U256::ZERO
    }
}

/// `QMath.floorDiv`: quotient rounded toward negative infinity.
pub fn floor_div(a: I256, b: I256) -> Res<I256> {
    let q = a.ck_div(b)?;
    let r = a.ck_rem(b)?;
    if r != I256::ZERO && ((a < I256::ZERO) != (b < I256::ZERO)) {
        return q.ck_sub(I256::ONE);
    }
    Ok(q)
}

/// `QMath.ceilDiv`: quotient rounded toward positive infinity.
pub fn ceil_div(a: I256, b: I256) -> Res<I256> {
    let q = a.ck_div(b)?;
    let r = a.ck_rem(b)?;
    if r != I256::ZERO && ((a < I256::ZERO) == (b < I256::ZERO)) {
        return q.ck_add(I256::ONE);
    }
    Ok(q)
}

/// Quotient and remainder of `x * y / d` with a 512-bit product.
fn mul_div_rem(x: &U256, y: &U256, d: &U256) -> Res<([u32; W], U256)> {
    if *d == U256::ZERO {
        return Err(MathError::DivisionByZero);
    }
    Ok(long_div(&wide(x, y), d))
}

/// Return floor(x * y / d) with a 512-bit intermediate.
/// Errors on `d == 0` and on a result above `U256::MAX`.
#[inline(always)]
pub fn mul_div(x: U256, y: U256, d: U256) -> Res<U256> {
    res(mul_div_down(&x, &y, &d))
}

#[inline(never)]
fn mul_div_down(x: &U256, y: &U256, d: &U256) -> Ret<U256> {
    ret(mul_div_rem(x, y, d).and_then(|(q, _)| narrow(&q)))
}

/// Return ceil(x * y / d); errors like [`mul_div`] and when
/// rounding up overflows.
#[inline(always)]
pub fn mul_div_up(x: U256, y: U256, d: U256) -> Res<U256> {
    res(mul_div_ceil(&x, &y, &d))
}

#[inline(never)]
fn mul_div_ceil(x: &U256, y: &U256, d: &U256) -> Ret<U256> {
    ret(mul_div_rem(x, y, d).and_then(|(q, r)| {
        let q = narrow(&q)?;
        if r == U256::ZERO {
            Ok(q)
        } else {
            q.ck_add(U256::ONE)
        }
    }))
}

/// `mulmod(x, y, m)`: (x * y) mod m at full precision; panics (here: errors) on m == 0.
pub fn mul_mod(x: U256, y: U256, m: U256) -> Res<U256> {
    Ok(mul_div_rem(&x, &y, &m)?.1)
}

/// Return floor(sqrt(x)). Never errors in practice: the start value
/// is 2^ceil(bits/2) <= 2^128, so `x / r + r` stays below 2^129.
pub fn sqrt(x: U256) -> Res<U256> {
    if x < U256::new(2) {
        return Ok(x);
    }
    // Start above the root: 2^ceil(bits/2) >= sqrt(x). Newton's iteration decreases monotonically
    // to floor(sqrt(x)) from any start at or above it.
    let bits = 256u32.saturating_sub(x.leading_zeros());
    let mut r = U256::ONE
        .checked_shl(bits.div_ceil(2))
        .ok_or(MathError::Overflow)?;
    loop {
        let next = x
            .ck_div(r)?
            .ck_add(r)?
            .checked_shr(1)
            .ok_or(MathError::Overflow)?;
        if next >= r {
            return Ok(r);
        }
        r = next;
    }
}

/// `QMath.sqrtUp`: ceil(sqrt(x)).
pub fn sqrt_up(x: U256) -> Res<U256> {
    let r = sqrt(x)?;
    if r.ck_mul(r)? < x {
        r.ck_add(U256::ONE)
    } else {
        Ok(r)
    }
}

#[inline]
pub fn min_u(a: U256, b: U256) -> U256 {
    if a < b {
        a
    } else {
        b
    }
}

#[inline]
pub fn max_u(a: U256, b: U256) -> U256 {
    if a > b {
        a
    } else {
        b
    }
}
