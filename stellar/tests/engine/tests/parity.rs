//! Compare every step and the final state against `golden/*.baseline.txt`.
//! Two scenarios exceed Stellar work bounds. Check the specified rejection and
//! compare the remaining steps with the baseline that omits the rejected action.

use eros_engine_tests::*;
use eros_shell::convert::key_of;
use eros_shell::types::{LiquidationReport, PlaceArgs, Progress};
use serde_json::Value;
use soroban_sdk::{Address, Bytes, BytesN, Vec};
use std::collections::BTreeMap;
use std::path::PathBuf;

struct Run {
    w: World,
    m: BytesN<32>,
    actors: BTreeMap<u64, Address>,
    ids: std::vec::Vec<u32>,
    lines: std::vec::Vec<String>,
}

fn u(v: &Value, f: &str) -> u64 {
    v.get(f).and_then(Value::as_u64).unwrap_or(0)
}
fn small(v: &Value, f: &str) -> u32 {
    u32::try_from(u(v, f)).unwrap()
}
fn atoms(v: &Value) -> i128 {
    i128::from(u(v, "atoms"))
}

fn place_args(s: &Value) -> PlaceArgs {
    PlaceArgs {
        kind: small(s, "kind"),
        is_buy: u(s, "buy") == 1,
        reduce_only: u(s, "reduce") == 1,
        tick: small(s, "tick"),
        size: u(s, "size"),
        max_fills: small(s, "max_fills"),
        expiry_ledger: small(s, "expiry"),
    }
}

fn unit(_: ()) -> String {
    "0".into()
}
fn flag(b: bool) -> String {
    u8::from(b).to_string()
}
fn progress(p: Progress) -> String {
    format!("{},{}", p.cursor, u8::from(p.done))
}

impl Run {
    fn actor(&mut self, n: u64) -> Address {
        let w = &self.w;
        self.actors.entry(n).or_insert_with(|| w.wallet(0)).clone()
    }

    fn id_at(&self, k: u64) -> u32 {
        match self.ids.len() {
            0 => 0,
            n => self.ids[usize::try_from(k).unwrap() % n],
        }
    }

    fn record(&mut self, i: usize, r: Call<String>) {
        if r.is_ok() {
            for e in self.w.events() {
                if e["event"] == "OrderPlaced" {
                    self.ids.push(small(&e, "id"));
                }
            }
        }
        self.lines.push(match r {
            Ok(v) => format!("R|{i}|ok|{v}"),
            Err(e) => format!("R|{i}|revert|{e}"),
        });
    }

    fn step(&mut self, i: usize, s: &Value, seq: &mut u64) {
        let op = s["op"].as_str().unwrap();
        let who = s.get("who").and_then(Value::as_u64).map(|n| self.actor(n));
        let keeper = self.actor(200);
        let w = &self.w;
        let m = &self.m;
        let who = who.as_ref();
        let r = match op {
            "warp" => {
                w.at(T0 + u(s, "t"), small(s, "slot"));
                self.lines.push(format!("R|{i}|ok|0"));
                return;
            }
            "feed" => {
                *seq += 1;
                let depth = if u(s, "thin") == 1 { 100 } else { 500 };
                let o = w.observation(*seq, u128::from(u(s, "price")) * Q / 1000, depth);
                w.observe(m, &o, &w.signer).map(unit)
            }
            "sample" => w.call(&w.account, "sample_perp", (m,)).map(flag),
            "place" => w
                .place(who.unwrap(), m, place_args(s))
                .map(|x| x.to_string()),
            "batch" => {
                let mut cancels = Vec::<u32>::new(&w.env);
                for n in s["cancels"].as_array().into_iter().flatten() {
                    cancels.push_back(self.id_at(n.as_u64().unwrap()));
                }
                let mut places = Vec::<PlaceArgs>::new(&w.env);
                for p in s["places"].as_array().unwrap() {
                    places.push_back(place_args(p));
                }
                w.call::<Vec<u32>>(&w.trade, "batch", (who.unwrap(), m, cancels, places))
                    .map(|v| {
                        let v: std::vec::Vec<String> = v.iter().map(|x| x.to_string()).collect();
                        v.join(",")
                    })
            }
            "cancel" => {
                let id = self.id_at(u(s, "order"));
                w.call(&w.trade, "cancel", (who.unwrap(), m, id)).map(unit)
            }
            "cancel_all" => w.call(&w.trade, "cancel_all", (who.unwrap(), m)).map(unit),
            "deposit" => {
                w.mint(who.unwrap(), atoms(s));
                w.call(&w.vault, "deposit", (who.unwrap(), atoms(s)))
                    .map(unit)
            }
            "allocate" => {
                let f = if u(s, "reserve") == 1 {
                    "allocate_reserve"
                } else {
                    "allocate"
                };
                w.call(&w.account, f, (who.unwrap(), m, atoms(s))).map(unit)
            }
            "withdraw" => w
                .call(&w.vault, "withdraw", (who.unwrap(), atoms(s)))
                .map(unit),
            "release" => w
                .call(&w.account, "release", (who.unwrap(), m, atoms(s)))
                .map(unit),
            "begin_roll" => w.call(&w.engine, "begin_rollover", (m,)).map(unit),
            "roll_page" => w
                .call(&w.engine, "roll_page", (m, small(s, "max")))
                .map(flag),
            "finish_roll" => w.call(&w.engine, "finish_rollover", (m,)).map(unit),
            "activate_pricing" => w.call(&w.engine, "activate_pricing", (m,)).map(unit),
            "activate_market" => w.call(&w.engine, "activate_market", (m,)).map(unit),
            "stage_profile" => {
                let mut p = calibrated_5x();
                if u(s, "h0_secs") != 0 {
                    p.h0_secs.set(u(s, "h0_secs").into());
                }
                let b = Bytes::from_slice(&w.env, bytemuck::bytes_of(&p));
                w.call(&w.engine, "stage_risk_params", (m, b)).map(unit)
            }
            "liquidate" => w
                .call::<LiquidationReport>(
                    &w.keeper,
                    "liquidate",
                    (
                        &keeper,
                        m,
                        small(s, "trader"),
                        u(s, "max_lots"),
                        small(s, "max_exam"),
                        small(s, "partner"),
                    ),
                )
                .map(|r| format!("{},{},{}", r.result, r.paired_lots, r.book_lots)),
            "floor_sweep" => w
                .call::<u32>(&w.engine, "floor_sweep", (m, u(s, "max")))
                .map(|x| x.to_string()),
            "request_reduce_only" => w.call(&w.engine, op, (&w.monitor, m, w.id(7))).map(unit),
            "clear_reduce_only" => w.call(&w.engine, op, (&w.monitor, m, w.id(8))).map(unit),
            "raise_hazards" => {
                let h = |f| w.u(u128::from(u(s, f)) * 100_000_000_000);
                w.call(&w.engine, op, (&w.monitor, m, h("h0"), h("h1")))
                    .map(unit)
            }
            "oracle_halt" => w
                .call::<eros_interfaces::HaltInfo>(&w.engine, "halt", (m,))
                .map(|_| "0".into()),
            "sched_halt" => w
                .call(&w.engine, "materialize_scheduled_halt", (m,))
                .map(unit),
            "settle" => w.call(&w.engine, op, (m, small(s, "y"))).map(flag),
            "settle_invalid" => w.call(&w.engine, op, (m,)).map(flag),
            "capture_invalid" => w
                .call::<(u32, bool)>(&w.engine, "capture_invalid_price", (m,))
                .map(|(r, c)| format!("{r},{}", u8::from(c))),
            "snap" => w
                .call(&w.engine, "prepare_snapshot_chunk", (m, u(s, "max")))
                .map(progress),
            "pay" => w
                .call(&w.engine, "prepare_payout_chunk", (m, u(s, "max")))
                .map(progress),
            "finish_prep" => w.call(&w.engine, "finish_preparation", (m,)).map(flag),
            "claim" | "claim_trader" => w
                .call::<i128>(&w.account, op, (m, who.unwrap()))
                .map(|x| x.to_string()),
            "notice" => w
                .call(&w.account, "reserve_notice", (who.unwrap(), m))
                .map(unit),
            "redeem" => w
                .call::<i128>(&w.account, "redeem_reserve", (m, who.unwrap()))
                .map(|x| x.to_string()),
            "withdraw_treasury" => w.call::<i128>(&w.account, op, (m,)).map(|x| x.to_string()),
            "withdraw_keeper" => w
                .call::<i128>(&w.account, op, (&keeper, m))
                .map(|x| x.to_string()),
            other => panic!("unknown scenario op {other}"),
        };
        self.record(i, r);
    }

    /// The final state in the recorded format, read from the vault's stored entries.
    fn final_state(&mut self) {
        let w = &self.w;
        let s = w.state(&self.m);
        let mut out: std::vec::Vec<String> = vec!["S|START".into()];
        let n = usize::try_from(s.m.acct.participant_count).unwrap();
        for k in 0..n {
            let x = &s.rows[k].acct;
            out.push(format!(
                "S|Acct|{}|{}|{}|{}|{}|{}|{}",
                k + 1,
                x.value.lots.get(),
                x.value.cash_q.get(),
                x.order_epoch,
                x.position_version,
                x.deficit0.get(),
                x.deficit1.get()
            ));
        }
        let a = &s.m.acct;
        out.push(format!(
            "S|Mkt|{}|{}|{}|{}|{}|{}|{}",
            a.reserve.lots.get(),
            a.reserve.cash_q.get(),
            a.allocation_q.get(),
            a.protocol_fee_q.get(),
            a.keeper_payable_q.get(),
            a.oi_all_lots.get(),
            a.market_order_epoch
        ));
        let v = w.totals();
        let c = &s.m.custody;
        out.push(format!(
            "S|Vault|{}|{}|{}|{}|{}",
            c.market_atoms.get(),
            c.market_debit_q.get(),
            v.recognized_atoms.get(),
            v.total_fee_escrow_q.get(),
            c.keeper_pool_q.get()
        ));
        let risk: eros_shell::generated::MarketRiskView = w.ok(&w.lens, "market_risk", (&self.m,));
        out.push(format!("S|Stage|{}", risk.stage));
        out.push(format!("S|Reserve|{}", s.rv.total_shares.get()));
        let b = eros_shell::state::BookState::load(&w.remote(), &self.m);
        for id in &self.ids {
            let slot = usize::try_from(id & eros_book::SLOT_MASK).unwrap();
            let o = &b.orders[slot];
            let live = u32::from(o.gen) == id >> eros_book::SLOT_BITS;
            if !live || o.flags & eros_book::FLAG_LIVE == 0 {
                continue;
            }
            out.push(format!(
                "S|Order|{id}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
                o.owner,
                o.tick,
                o.size,
                o.flags,
                o.reduce_version,
                o.market_epoch,
                o.account_epoch,
                o.expiry_slot,
                o.fee_cap()
            ));
        }
        let t = w.funds(&w.treasury);
        out.push(format!(
            "S|Treasury|{}|{}|{}",
            s.m.settle.treasury_claim_atoms.get(),
            t.free_atoms.get(),
            t.fee_escrow_q.get()
        ));
        let zero = eros_math::U256::ZERO;
        for (who, addr) in &self.actors {
            let key = key_of(addr).unwrap();
            let row = (0..n).map(|k| s.rows[k]).find(|r| r.acct.owner == key);
            let row = row.unwrap_or_default();
            let held = usize::try_from(s.rv.holder_count).unwrap();
            let h = (0..held).map(|k| s.holders[k]).find(|h| h.owner == key);
            let h = h.unwrap_or_default();
            let f = w.funds(addr);
            out.push(format!(
                "S|Owner|{who}|{}|{}|{}|{}|{}|{}",
                row.settle.raw_claim_q.get(),
                row.settle.trader_atoms.get(),
                row.settle.claim_atoms.get() + h.claim_atoms.get(),
                row.settle.trader_claimed,
                f.free_atoms.get(),
                f.fee_escrow_q.get()
            ));
            out.push(format!(
                "S|Holder|{who}|{}|{}|{}|{}|{}",
                h.shares.get(),
                h.noticed_shares.get(),
                h.notice_at,
                h.prepared_atoms.get(),
                h.redeemed
            ));
            let r = w.remote();
            let k = eros_shell::vault::Key::Keeper(self.m.clone(), r.b32(&key));
            let q = r
                .get_pod::<eros_risk::pod::U256s>(k)
                .map_or(zero, |q| q.get());
            out.push(format!("S|Keeper|{who}|{q}"));
        }
        self.lines.extend(out);
    }
}

fn run(sc: &Value) -> std::vec::Vec<String> {
    let w = World::new(1);
    let horizon = sc["listing"]["scheduled_t_secs"].as_u64().unwrap();
    let m = w.new_market(1, |l| {
        l.listed_at = T0;
        l.scheduled_t = T0 + horizon;
    });
    let mut r = Run {
        w,
        m,
        actors: BTreeMap::new(),
        ids: vec![],
        lines: vec![],
    };
    let mut seq = 0;
    for (i, s) in sc["steps"].as_array().unwrap().iter().enumerate() {
        r.step(i, s, &mut seq);
    }
    r.final_state();
    r.w.print_costs();
    r.lines
}

fn check(name: &str) {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let read = |p: String| std::fs::read_to_string(dir.join(p)).unwrap();
    let sc: Value = serde_json::from_str(&read(format!("scenarios/{name}.json"))).unwrap();
    let got = run(&sc);
    let lines = |f: String| -> std::vec::Vec<String> { read(f).lines().map(Into::into).collect() };
    let diverge = sc.get("diverge").and_then(Value::as_array);
    let mut want = match diverge {
        None => lines(format!("golden/{name}.baseline.txt")),
        Some(_) => lines(format!("golden/{name}~minus.baseline.txt")),
    };
    for d in diverge.into_iter().flatten() {
        let i = d["step"].as_u64().unwrap();
        let at = want
            .iter()
            .position(|l| l.starts_with(&format!("R|{i}|")))
            .unwrap();
        want[at] = format!("R|{i}|{}", d["stellar"].as_str().unwrap());
    }
    for (n, (g, e)) in got.iter().zip(&want).enumerate() {
        assert_eq!(g, e, "{name}: line {n}");
    }
    assert_eq!(got.len(), want.len(), "{name}: line count");
    // The scenario's own checkpoints are hand arithmetic or spec values.
    for e in sc["expect"].as_array().into_iter().flatten() {
        if let Some(i) = e.get("step") {
            let want = match e.get("revert").and_then(Value::as_str) {
                Some(x) => format!("R|{i}|revert|{x}"),
                None => format!("R|{i}|ok|{}", e["ret"].as_str().unwrap()),
            };
            assert!(got.contains(&want), "{name}: checkpoint {want}");
        } else {
            let head = format!(
                "S|Acct|{}|{}|{}|",
                e["acct"],
                e["lots"].as_str().unwrap(),
                e["cash_q"].as_str().unwrap()
            );
            assert!(got.iter().any(|l| l.starts_with(&head)), "{name}: {head}");
        }
    }
}

macro_rules! scenarios {
    ($($n:ident),* $(,)?) => {
        $(#[test] fn $n() { check(stringify!($n)); })*

        #[test]
        fn every_scenario_file_has_a_test() {
            let mut files: std::vec::Vec<String> =
                std::fs::read_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("scenarios"))
                    .unwrap()
                    .map(|e| e.unwrap().path().file_stem().unwrap().to_str().unwrap().into())
                    .collect();
            files.sort();
            let mut tests = vec![$(stringify!($n)),*];
            tests.sort_unstable();
            assert_eq!(files, tests);
        }
    };
}

scenarios!(
    direct_5x_entry,
    fast_startup,
    fee_escrow_and_keeper_fees,
    halt_payout_chunks_claim_once,
    index_rise_close_profit,
    invalid_outcome_settlement,
    known_divergence_liquidation_examinations,
    known_divergence_taker_bounds,
    liquidation_cascade_thin_book,
    maker_remainder_and_cancel_all,
    raised_work_bounds,
    wind_down_schedule,
);
