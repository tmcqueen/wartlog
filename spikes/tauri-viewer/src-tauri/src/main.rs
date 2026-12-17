// no console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--gen") {
        let dir = args.get(2).expect("usage: wartlog-tauri-spike --gen DIR N");
        let n: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(200_000);
        if let Err(e) = wartlog_tauri_spike_lib::gen::generate(std::path::Path::new(dir), n) {
            eprintln!("error: {e:#}");
            std::process::exit(1);
        }
        return;
    }
    wartlog_tauri_spike_lib::run()
}
