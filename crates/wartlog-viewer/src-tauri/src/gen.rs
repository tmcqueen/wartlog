//! `--gen DIR N`: writes a synthetic store of N log records (a private `.wartlogx` store), so the
//! viewer can be measured without real data. Records spread over the last 6 hours, with templated
//! messages, mixed levels and some trace ids.

use std::path::Path;

const SERVICES: &[&str] = &["orders", "payments", "inventory", "gateway", "auth", "search", "mailer"];
const LEVELS: &[(&str, u32)] = &[("debug", 30), ("info", 50), ("warn", 12), ("error", 6), ("fatal", 2)];

fn templates(i: u64, rng: &mut u64) -> String {
    let mut r = || {
        *rng ^= *rng << 13;
        *rng ^= *rng >> 7;
        *rng ^= *rng << 17;
        *rng
    };
    match r() % 9 {
        0 => format!("GET /api/orders/{} returned {} in {} ms", r() % 100000, [200, 200, 200, 404, 500][(r() % 5) as usize], r() % 900),
        1 => format!("user {} signed in from 10.0.{}.{}", r() % 5000, r() % 255, r() % 255),
        2 => format!("payment {} authorized for {}.{:02} EUR", r() % 1_000_000, r() % 900, r() % 100),
        3 => format!("cache miss for key product:{} (ratio {}%)", r() % 20000, r() % 100),
        4 => format!("connection to db-{} timed out after {} ms, retry {} of 5", r() % 4, 1000 + r() % 4000, r() % 5 + 1),
        5 => format!("reindexed {} documents in {} s", r() % 100000, r() % 60),
        6 => format!("queue depth {} exceeds threshold {}", r() % 10000, 5000),
        7 => format!("sent mail {} to customer {} using template welcome-{}", i, r() % 90000, r() % 3),
        _ => format!("worker {} finished job {} with status {}", r() % 32, i, ["ok", "ok", "ok", "retry", "failed"][(r() % 5) as usize]),
    }
}

pub fn generate(dir: &Path, n: u64) -> anyhow::Result<()> {
    let mut w = wartlog::Writer::open(dir, wartlog::WriterOptions::new(wartlog::WriteMode::Private)).map_err(|e| anyhow::anyhow!("{e}"))?;
    let now = wartlog::now_ns() as f64 / 1e9;
    let span = 6.0 * 3600.0;
    let mut rng: u64 = 0x2545F4914F6CDD1D;
    let total_w: u32 = LEVELS.iter().map(|l| l.1).sum();
    let mut batch = Vec::with_capacity(2000);
    for i in 0..n {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        let svc = SERVICES[(rng % SERVICES.len() as u64) as usize];
        let mut pick = ((rng >> 20) % total_w as u64) as u32;
        let mut level = "info";
        for (l, wgt) in LEVELS {
            if pick < *wgt {
                level = l;
                break;
            }
            pick -= wgt;
        }
        let ts = now - span + span * (i as f64 / n.max(1) as f64);
        let msg = templates(i, &mut rng);
        let trace = if rng % 4 == 0 { format!(r#","trace_id":"{:032x}""#, (rng as u128) << 64 | (i as u128)) } else { String::new() };
        let line = format!(r#"{{"ts":{ts:.6},"level":"{level}","msg":{},"service":"{svc}","thread.id":{}{trace}}}"#, serde_json::to_string(&msg)?, rng % 16);
        batch.push(wartlog::record_from_json(&line, svc));
        if batch.len() == 2000 {
            w.push_batch(std::mem::take(&mut batch)).map_err(|e| anyhow::anyhow!("{e}"))?;
        }
        if i > 0 && i % 100_000 == 0 {
            eprintln!("{i} records");
        }
    }
    if !batch.is_empty() {
        w.push_batch(batch).map_err(|e| anyhow::anyhow!("{e}"))?;
    }
    w.close().map_err(|e| anyhow::anyhow!("{e}"))?;
    eprintln!("wrote {n} records to {}", dir.display());
    Ok(())
}
